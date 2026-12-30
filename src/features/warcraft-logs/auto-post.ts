import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import type { Client, SendableChannels } from 'discord.js';
import log from '../../core/log.js';
import { config } from '../../core/config.js';
import { channelToPostIn } from '../../core/posting.js';
import { exists, load, save } from '../../core/storage.js';
import UserError from '../../core/user-error.js';
import { embedReport, fetchRaiders, isLive, reportEmbed } from './embed.js';
import { fetchReport, findRaidNights, isRaid, pickFullest, pullsOf, sharesPull } from './raids.js';
import { linkLog } from '../events/logs.js';
import { updatePost } from '../events/post-updates.js';
import type { Pull, RaidNight, Report } from './raids.js';

// Posting raids to the log channel, found by themselves or with /log, and keeping them up to date

// A raid posted to the log channel, kept so later polls edit it instead of posting again
export interface PostedRaid {
	codes: string[];
	zoneId: number | undefined;
	startTime: number;
	endTime: number;
	messageId: string | null;
	signature: string;
	postedAt?: number;
	pulls?: Pull[];
	// The codes that came with /log. Polls may not find those logs, so they are fetched by their code
	given?: string[];
}

interface State {
	raids: PostedRaid[];
}

const stateFile = 'warcraft-logs-posts';
const hour = 60 * 60 * 1000;
// Reports uploaded after the raid can show up a day or two later
const lookbackMs = 3 * 24 * hour;
const keepMs = 14 * 24 * hour;
// How long after its last data a log given with /log is still checked for more, so a break in the raid
// doesn't end it
const checkGivenMs = 4 * hour;

// Polls and /log read and save the same file, so they take turns
let turn: Promise<unknown> = Promise.resolve();

function inTurn<T>(run: () => Promise<T>): Promise<T> {
	const result = turn.then(run);
	turn = result.catch(() => {});
	return result;
}

// Starts once the icons are ready, or after a minute, so posts aren't drawn without them
export function startAutoPost(client: Client, iconsReady: Promise<void>): void {
	const { channelId, pollMinutes } = config.warcraftLogs;
	if (!channelId) {
		log.warn('Warcraft Logs auto-posting is enabled but no channel is set');
		return;
	}

	log(`Checking Warcraft Logs for new raids every ${pollMinutes} minutes`);
	let polling = false;
	const run = async () => {
		if (polling) {
			return;
		}
		polling = true;
		await inTurn(() => poll(client)).catch(error => log.error(`Warcraft Logs auto-post failed: ${error}`));
		polling = false;
	};
	void Promise.race([iconsReady, new Promise(resolve => setTimeout(resolve, 60 * 1000))]).then(() => {
		setTimeout(run, 10 * 1000);
		setInterval(run, pollMinutes * 60 * 1000);
	});
}

// Changes whenever the post's content would change
export function getSignature(report: Report, now: number = Date.now()): string {
	return [report.code, report.endTime, report.fights.length, isLive(report, now)].join('|');
}

// The raid the night was posted as. Logs found by the polls are the guild's, so the same place at the
// same time is the same raid. One given with /log can be another group's, so it has to share a pull (raids
// posted before 2026-12-30 have none saved, and go by time)
export function findPostedRaid(raids: PostedRaid[], night: RaidNight, given = false): PostedRaid | undefined {
	const { report } = night;
	const pulls = pullsOf(report);
	return raids.find(raid => raid.codes.some(code => night.codes.includes(code)))
		?? raids.find(raid => raid.zoneId === report.zone?.id && raid.startTime < report.endTime && report.startTime < raid.endTime
			&& (!(given || raid.given) || !raid.pulls || sharesPull(raid.pulls, pulls)));
}

// The logs given with /log for a raid. One that can't be fetched now is left out until the next poll
async function fetchGiven(raid: PostedRaid): Promise<Report[]> {
	const reports = await Promise.all((raid.given ?? []).map(code => fetchReport(code).catch(error => {
		log.warn(`Couldn't fetch log ${code}: ${error}`);
		return null;
	})));
	return reports.filter(report => report !== null);
}

function remember(raid: PostedRaid, report: Report, codes: string[]): void {
	raid.codes = [...new Set([...raid.codes, ...codes])];
	raid.startTime = Math.min(raid.startTime, report.startTime);
	raid.endTime = Math.max(raid.endTime, report.endTime);
	// Every log's pulls, so a second log covering another part of the raid is still recognised
	const known = raid.pulls ?? [];
	raid.pulls = [...known, ...pullsOf(report).filter(pull => !sharesPull([pull], known))];
}

function newRaid(night: RaidNight, messageId: string | null, given = false): PostedRaid {
	const { report, codes } = night;
	return {
		codes,
		zoneId: report.zone?.id,
		startTime: report.startTime,
		endTime: report.endTime,
		messageId,
		signature: getSignature(report),
		postedAt: Date.now(),
		pulls: pullsOf(report),
		...(given && { given: codes }),
	};
}

// Redraws the raid's post if it would change
async function refresh(channel: SendableChannels, raid: PostedRaid, report: Report): Promise<void> {
	const signature = getSignature(report);
	if (raid.messageId && raid.signature !== signature) {
		await editPost(channel, raid, report);
		raid.signature = signature;
	}
}

async function poll(client: Client): Promise<void> {
	const firstRun = !exists(stateFile);
	const state: State = firstRun ? { raids: [] } : load<State>(stateFile);
	const nights = (await findRaidNights(Date.now() - lookbackMs)).reverse();
	const channel = await client.channels.fetch(config.warcraftLogs.channelId) as SendableChannels;
	const seen = new Set<PostedRaid>();

	for (const night of nights) {
		let { report } = night;
		let raid = findPostedRaid(state.raids, night);

		if (!raid) {
			// On the very first run, only raids still in progress are posted, so the channel
			// is not flooded with old raids
			const messageId = firstRun && !isLive(report)
				? null
				: (await channel.send({ embeds: [await embedReport(report)] })).id;
			raid = newRaid(night, messageId);
			state.raids.push(raid);
			if (messageId) {
				log(`Posted raid ${report.code}`);
			}
		} else {
			// Judged together with the logs given for it, so the polls and /log agree on which one to show
			report = pickFullest([report, ...await fetchGiven(raid)]);
			remember(raid, report, night.codes);
			await refresh(channel, raid, report);
		}
		seen.add(raid);

		// Save after every change so a failure later in the loop cannot cause a second post
		save(stateFile, state);

		// The raid's sign-up post links to the log
		await link(client, report);
	}

	// Logs given with /log that the search above doesn't find
	for (const raid of state.raids) {
		if (raid.given && !seen.has(raid) && Date.now() - raid.endTime < checkGivenMs) {
			const reports = await fetchGiven(raid);
			if (reports.length > 0) {
				const report = pickFullest(reports);
				remember(raid, report, []);
				await refresh(channel, raid, report);
				save(stateFile, state);
			}
		}
	}

	state.raids = state.raids.filter(raid => Date.now() - Math.max(raid.endTime, raid.postedAt ?? 0) < keepMs);
	save(stateFile, state);
}

async function link(client: Client, report: Report, names?: string[]): Promise<void> {
	await linkLog(client, { code: report.code, startTime: report.startTime, endTime: report.endTime, names }, updatePost)
		.catch(error => log.error(`Linking ${report.code} to its raid post failed: ${error}`));
}

// /log: posts a log Botty didn't find by himself, or updates the post its raid already has. here is the
// channel the command was used in, for when no log channel is set. Returns the private reply
export function postLog(client: Client<true>, code: string, here: string): Promise<string> {
	return inTurn(async () => {
		const given = await fetchReport(code);
		if (!given) {
			throw new UserError("I couldn't find that log. Check the link, and that the log isn't private.");
		}
		if (given.fights.length === 0) {
			throw new UserError("There are no boss pulls in that log yet.");
		}
		const logChannel = config.warcraftLogs.channelId;
		const channel = await channelToPostIn(client, logChannel || here, { embeds: true, ...(logChannel && { where: `<#${logChannel}>` }) });
		// Without a log channel and earlier polls there's nothing to keep up to date
		if (!isRaid(given) || !logChannel || !exists(stateFile)) {
			const sent = await channel.send({ embeds: [await embedReport(given)] });
			return `Posted: ${sent.url}`;
		}

		const state = load<State>(stateFile);
		const night: RaidNight = { report: given, codes: [given.code] };
		let raid = findPostedRaid(state.raids, night, true);
		let report = given;
		if (raid) {
			const others = await Promise.all(raid.codes.filter(c => c !== code).map(c => fetchReport(c).catch(() => null)));
			report = pickFullest([given, ...others.filter(other => other !== null)]);
			// One the polls find anyway needs no fetching by its code
			if (!raid.codes.includes(code)) {
				raid.given = [...raid.given ?? [], code];
			}
			remember(raid, report, [code]);
		} else {
			raid = newRaid(night, null, true);
			state.raids.push(raid);
		}

		const raiders = await fetchRaiders(report);
		const content = { embeds: [reportEmbed(report, raiders)] };
		const message = raid.messageId ? await channel.messages.edit(raid.messageId, content).catch(ignoreDeleted) : undefined;
		const sent = message ?? await channel.send(content);
		raid.messageId = sent.id;
		raid.signature = getSignature(report);
		raid.postedAt = Date.now();
		save(stateFile, state);
		log(`${message ? 'Updated' : 'Posted'} raid ${report.code} from /log`);
		await link(client, report, raiders.map(r => r.name));
		return message && report.code !== code ? `That raid is already posted, from a log with at least as many pulls: ${sent.url}`
			: `${message ? 'That raid was already posted. Updated' : 'Posted'}: ${sent.url}`;
	});
}

function isDeleted(error: unknown): boolean {
	return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;
}

function ignoreDeleted(error: unknown): undefined {
	if (!isDeleted(error)) {
		throw error;
	}
}

async function editPost(channel: SendableChannels, posted: PostedRaid, report: Report): Promise<void> {
	try {
		const message = await channel.messages.fetch(posted.messageId!);
		await message.edit({ embeds: [await embedReport(report)] });
		log(`Updated raid post for ${report.code}`);
	} catch (error) {
		if (isDeleted(error)) {
			// Someone deleted the post; leave it deleted
			log(`Raid post for ${report.code} was deleted, no longer updating it`);
			posted.messageId = null;
			return;
		}
		throw error;
	}
}
