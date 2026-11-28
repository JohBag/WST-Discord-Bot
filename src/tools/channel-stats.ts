// Counts the messages in every channel over the last year, for deciding which channels to merge or remove.
// Reads only, and saves numbers, never messages. Needs the production bot's token to read the guild, so it
// runs on the VM and the report is copied back into the git-ignored reports/ folder: npm run vm -- channel-stats
//
// node --env-file=.env dist/tools/channel-stats.js
import fs from 'fs';
import { ChannelType, DiscordAPIError, REST, Routes } from 'discord.js';
import type { APIGuild, APIMessage } from 'discord.js';
import { config, secrets } from '../core/config.js';
import { countable, day, renderPage, snowflakeTime, tally, visibility } from './channel-stats-report.js';
import type { ChannelKind, ChannelRow, CountedMessage, Overwrite, Report } from './channel-stats-report.js';

const reportsDir = 'reports';

// The fields used here, shared by channels and threads
interface Channel {
	id: string;
	type: ChannelType;
	name: string;
	parent_id?: string | null;
	position?: number;
	last_message_id?: string | null;
	permission_overwrites?: Overwrite[];
	thread_metadata?: { archive_timestamp: string };
}

const kinds: Partial<Record<ChannelType, ChannelKind>> = {
	[ChannelType.GuildText]: 'text',
	[ChannelType.GuildAnnouncement]: 'announcement',
	[ChannelType.GuildForum]: 'forum',
	[ChannelType.GuildMedia]: 'media',
	[ChannelType.GuildVoice]: 'voice',
	[ChannelType.GuildStageVoice]: 'stage',
};
const hasThreads = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia];
// Forums and media channels hold only posts, which are threads
const hasMessages = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildStageVoice];

const rest = new REST().setToken(secrets.discord.botToken!);
const now = Date.now();
const cutoff = now - 365 * day;

// Missing Access or Missing Permissions: the bot can see the channel's name but not its messages
const isNoAccess = (error: unknown) => error instanceof DiscordAPIError && error.status === 403;

// Every counted message since the cutoff. Newest is the newest counted message, which may be older than that,
// so the page's last message and its counts agree on what a message is.
async function getMessages(channel: Channel): Promise<{ messages: CountedMessage[]; newest?: number }> {
	const messages: CountedMessage[] = [];
	let newest: number | undefined;
	let before: string | undefined;
	for (;;) {
		const query = new URLSearchParams({ limit: '100' });
		if (before) {
			query.set('before', before);
		}
		const page = await rest.get(Routes.channelMessages(channel.id), { query }) as APIMessage[];
		for (const message of page) {
			const counted = countable(message);
			if (counted) {
				newest ??= counted.time;
			}
			if (Date.parse(message.timestamp) < cutoff) {
				return { messages, newest };
			}
			if (counted) {
				messages.push(counted);
			}
		}
		if (page.length < 100) {
			return { messages, newest };
		}
		before = page.at(-1)!.id;
	}
}

// Threads archived since the cutoff; they are listed newest archived first
async function getArchivedThreads(channelId: string, status: 'public' | 'private'): Promise<Channel[]> {
	const threads: Channel[] = [];
	let before: string | undefined;
	for (;;) {
		const query = new URLSearchParams({ limit: '100' });
		if (before) {
			query.set('before', before);
		}
		const page = await rest.get(Routes.channelThreads(channelId, status), { query }) as { threads: Channel[]; has_more: boolean };
		for (const thread of page.threads) {
			if (Date.parse(thread.thread_metadata!.archive_timestamp) < cutoff) {
				return threads;
			}
			threads.push(thread);
		}
		if (!page.has_more || page.threads.length === 0) {
			return threads;
		}
		before = page.threads.at(-1)!.thread_metadata!.archive_timestamp;
	}
}

// Runs the jobs a few at a time. Discord limits each channel separately, so reading several at once is faster.
async function inParallel<T>(items: T[], limit: number, job: (item: T) => Promise<void>): Promise<void> {
	let next = 0;
	await Promise.all(Array.from({ length: limit }, async () => {
		while (next < items.length) {
			await job(items[next++]);
		}
	}));
}

const toDate = (time: number | undefined) => time ? new Date(time).toISOString() : undefined;

const guild = await rest.get(Routes.guild(config.guildId)) as APIGuild;
const all = await rest.get(Routes.guildChannels(config.guildId)) as Channel[];
const categories = new Map(all.filter(channel => channel.type === ChannelType.GuildCategory).map(category => [category.id, category]));
const channels = all.filter(channel => channel.type in kinds);
const roles = guild.roles.map(role => ({ id: role.id, name: role.name, permissions: role.permissions, position: role.position, managed: role.managed }));

const active = (await rest.get(Routes.guildActiveThreads(config.guildId)) as { threads: Channel[] }).threads;
console.log(`${active.length} active threads in the server`);

const rows: ChannelRow[] = [];
let threadsSeen = 0;
// Listing archived private threads needs Manage Threads, which the bot may not have
let privateThreadsListed = true;
await inParallel(channels, 6, async channel => {
	const category = channel.parent_id ? categories.get(channel.parent_id) : undefined;
	const row: ChannelRow = {
		id: channel.id,
		name: channel.name,
		kind: kinds[channel.type]!,
		category: category?.name ?? 'No category',
		order: [category ? category.position ?? 0 : -1, channel.position ?? 0],
		created: new Date(snowflakeTime(channel.id)).toISOString(),
		readable: true,
		messages30: 0,
		messages90: 0,
		messages365: 0,
		posters90: 0,
		threads365: 0,
		visibility: visibility(channel.permission_overwrites ?? [], roles, config.guildId),
	};
	rows.push(row);

	try {
		const sources: Channel[] = hasMessages.includes(channel.type) ? [channel] : [];
		if (hasThreads.includes(channel.type)) {
			sources.push(...active.filter(thread => thread.parent_id === channel.id), ...await getArchivedThreads(channel.id, 'public'));
			// Only text channels have private threads
			if (channel.type === ChannelType.GuildText) {
				sources.push(...await getArchivedThreads(channel.id, 'private').catch(error => {
					if (!isNoAccess(error)) {
						throw error;
					}
					privateThreadsListed = false;
					return [];
				}));
			}
		}
		const threads = sources.filter(source => source !== channel);
		threadsSeen += threads.length;

		const messages: CountedMessage[] = [];
		let last: number | undefined;
		for (const source of sources) {
			if (!source.last_message_id) {
				continue;
			}
			if (snowflakeTime(source.last_message_id) < cutoff) {
				// Nothing to count; the ID still tells when the last message was
				last = Math.max(last ?? 0, snowflakeTime(source.last_message_id));
				continue;
			}
			let found;
			try {
				found = await getMessages(source);
			} catch (error) {
				// A thread the bot can't read leaves the rest of the channel's numbers standing
				if (source === channel || !isNoAccess(error)) {
					throw error;
				}
				row.unreadableThreads = (row.unreadableThreads ?? 0) + 1;
				continue;
			}
			messages.push(...found.messages);
			last = Math.max(last ?? 0, found.newest ?? 0) || last;
			if (source !== channel && found.messages.length) {
				row.threads365++;
			}
		}
		Object.assign(row, tally(messages, now));
		row.lastMessage = toDate(last);
		console.log(`#${channel.name}: ${row.messages365} messages this year, ${threads.length} threads looked at`);
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		if (isNoAccess(error)) {
			row.readable = false;
			row.lastMessage = toDate(channel.last_message_id ? snowflakeTime(channel.last_message_id) : undefined);
			console.log(`#${channel.name}: no access (${reason})`);
		} else {
			row.error = reason;
			console.log(`#${channel.name}: failed (${reason})`);
		}
	}
});

if (!privateThreadsListed) {
	console.log('Archived private threads not counted: the bot lacks Manage Threads');
}
rows.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
const report: Report = { guild: guild.name, generatedAt: new Date(now).toISOString(), threadsSeen, privateThreadsListed, channels: rows };
fs.mkdirSync(reportsDir, { recursive: true });
fs.writeFileSync(`${reportsDir}/channel-stats.json`, JSON.stringify(report, null, '\t'));
fs.writeFileSync(`${reportsDir}/channel-stats.html`, renderPage(report));
console.log(`Saved ${rows.length} channels to ${reportsDir}/channel-stats.html`);
