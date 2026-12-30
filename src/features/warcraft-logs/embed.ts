import { EmbedBuilder } from 'discord.js';
import type { APIEmbedField } from 'discord.js';
import { config } from '../../core/config.js';
import { colors } from '../../core/colors.js';
import { blank, countHeading, maxField } from '../../core/embed.js';
import { getMarkIcon, getSpecEmoji, roleHeadings } from '../../wow/emoji.js';
import type { MarkIcon } from '../../wow/emoji.js';
import { findClass, signupRoles } from '../../wow/games.js';
import type { SignupRole } from '../../wow/games.js';
import { sendQuery } from './api.js';
import { isRaid } from './raids.js';
import type { Fight, Report } from './raids.js';

// The post for a log, in the look of the sign-up posts: docs/warcraft-logs.md

interface PlayerEntry {
	name: string;
	// The class, such as DeathKnight
	type: string;
	// How many fights they played as each spec
	specs: { spec: string; count: number }[];
}

// Someone who switched role is under both
export type PlayerDetails = Partial<Record<'dps' | 'healers' | 'tanks', PlayerEntry[]>>;

export interface Raider {
	name: string;
	role: SignupRole;
	classId: string;
	specId?: string;
}

const difficultyNames: Record<string, string> = {
	'1': 'Raid Finder',
	'3': 'Normal',
	'4': 'Heroic',
	'5': 'Mythic',
	'10': 'Mythic+',
};

const roleOf: Record<keyof PlayerDetails, SignupRole> = { dps: 'DPS', healers: 'Healer', tanks: 'Tank' };

// The longest list first, so the columns look balanced (2026-12-30). The sign-up posts stack theirs
// and start with the tanks
const roleOrder: SignupRole[] = [...signupRoles].reverse();

// How long a report must go without new data before it counts as finished
export const liveWindowMs = 30 * 60 * 1000;

export function isLive(report: Report, now: number = Date.now()): boolean {
	return now - report.endTime < liveWindowMs;
}

// Best result per boss and difficulty: 0 for a kill, otherwise the lowest boss health reached
export function getBestPulls(fights: Fight[]): Record<string, Record<string, number>> {
	const logs: Record<string, Record<string, number>> = {};

	for (const fight of fights) {
		if (!logs[fight.difficulty]) {
			logs[fight.difficulty] = {};
		}

		if (fight.kill) {
			logs[fight.difficulty][fight.name] = 0;
			continue;
		}

		// Best percentage
		logs[fight.difficulty][fight.name] =
			Math.min(fight.fightPercentage, logs[fight.difficulty][fight.name] ?? 100);
	}
	return logs;
}

// The icon and the standard emoji to use while any of the icons aren't uploaded
export type IconOf = (icon: MarkIcon) => string | undefined;

export function bossFields(report: Report, iconOf: IconOf = getMarkIcon): APIEmbedField[] {
	const tick = iconOf('ready');
	const cross = iconOf('absent');
	const [killed, alive] = tick && cross ? [tick, cross] : ['✅', '❌'];
	return Object.entries(getBestPulls(report.fights)).map(([difficulty, bosses]) => ({
		name: difficultyNames[difficulty] ?? `Difficulty ${difficulty}`,
		value: Object.entries(bosses).map(([name, health]) => health > 0 ? `${alive} ${name} (${health}%)` : `${killed} ${name}`).join('\n').slice(0, maxField),
	}));
}

const plain = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

// Everyone once, in the role they played the most fights as, by name
export function raidersOf(details: PlayerDetails): Raider[] {
	const best = new Map<string, { raider: Raider; fights: number }>();
	for (const [group, role] of Object.entries(roleOf) as [keyof PlayerDetails, SignupRole][]) {
		for (const player of details[group] ?? []) {
			const specs = [...player.specs ?? []].sort((a, b) => b.count - a.count);
			const fights = specs.reduce((sum, s) => sum + s.count, 0);
			if (fights <= (best.get(player.name)?.fights ?? -1)) {
				continue;
			}
			const classId = player.type.toUpperCase();
			const spec = findClass('retail', classId)?.specs.find(s => plain(s.name) === plain(specs[0]?.spec ?? ''));
			best.set(player.name, { raider: { name: player.name, role, classId, specId: spec?.id }, fights });
		}
	}
	return [...best.values()].map(b => b.raider).sort((a, b) => a.name.localeCompare(b.name));
}

export function roleFields(raiders: Raider[], specEmoji = getSpecEmoji, iconOf: IconOf = getMarkIcon): APIEmbedField[] {
	// A field holds 1024 characters with its heading, and each icon takes about 28 of them. All columns
	// lose them together
	const withIcons = (players: Raider[]) => players.map(p => [p.specId && specEmoji(p.classId, p.specId), p.name].filter(Boolean).join(' ')).join('\n');
	const fits = signupRoles.every(role => withIcons(raiders.filter(r => r.role === role)).length <= maxField - 60);
	return roleOrder.map(role => {
		const players = raiders.filter(r => r.role === role);
		const { icon, emoji, label } = roleHeadings[role];
		const names = fits ? withIcons(players) : players.map(p => p.name).join('\n');
		const heading = countHeading(`${iconOf(icon) ?? emoji} ${label}`, players.length);
		return { name: blank, value: `${heading}\n${names}`.trim().slice(0, maxField), inline: true };
	});
}

export async function fetchRaiders(report: Report): Promise<Raider[]> {
	const query = `query($code: String!) {
        reportData {
            report(code: $code) {
                playerDetails(fightIDs: [${report.fights.map(fight => fight.id)}])
            }
        }
    }`;
	const data = await sendQuery(query, { code: report.code });
	return raidersOf(data.data.reportData.report.playerDetails.data.playerDetails);
}

export function reportEmbed(report: Report, raiders: Raider[], now: number = Date.now()): EmbedBuilder {
	const start = Math.floor(report.startTime / 1000);
	const raid = isRaid(report);
	const footer = [`${raid ? 'Retail raid logged' : 'Logged'} by ${report.owner.name}`];
	// Only raids are kept up to date, and only while automatic posts are on
	if (raid && config.warcraftLogs.autoPost && isLive(report, now)) {
		footer.push('🔴 Live: updates as the raid is logged');
	}
	return new EmbedBuilder()
		.setColor(colors.retail)
		.setTitle(report.zone?.name ?? 'Warcraft Logs report')
		.setURL(`https://www.warcraftlogs.com/reports/${report.code}/`)
		.setDescription(`<t:${start}:F> (<t:${start}:R>)`)
		.addFields(...bossFields(report), ...roleFields(raiders))
		.setFooter({ text: footer.join('\n') });
}

export async function embedReport(report: Report): Promise<EmbedBuilder> {
	return reportEmbed(report, await fetchRaiders(report));
}
