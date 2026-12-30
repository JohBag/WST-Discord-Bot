import { config } from '../../core/config.js';
import { sendQuery } from './api.js';

export interface Fight {
	id: number;
	name: string;
	difficulty: number;
	kill: boolean;
	fightPercentage: number;
	// Milliseconds into the report
	startTime: number;
}

export interface Report {
	code: string;
	startTime: number;
	endTime: number;
	zone: { id: number; name: string } | null;
	owner: { id: number; name: string };
	guild: { id: number } | null;
	fights: Fight[];
}

// One raid, possibly logged in several reports (autologgers, personal and guild uploads)
export interface RaidNight {
	report: Report;
	codes: string[];
}

// Normal, Heroic and Mythic. LFR and Mythic+ are left out since they are not guild raids.
export const raidDifficulties = [3, 4, 5];

const reportFields = `
	code startTime endTime
	zone { id name }
	owner { id name }
	guild { id }
	fights(killType: Encounters) { id name difficulty kill fightPercentage startTime }
`;

export function isRaid(report: Report): boolean {
	return report.zone !== null && report.fights.some(fight => raidDifficulties.includes(fight.difficulty));
}

function overlaps(a: Report, b: Report): boolean {
	return a.zone?.id === b.zone?.id && a.startTime < b.endTime && b.startTime < a.endTime;
}

// Prefer reports assigned to the guild, then the most complete one
function pickReport(reports: Report[]): Report {
	return [...reports].sort((a, b) =>
		Number(b.guild !== null) - Number(a.guild !== null)
		|| b.fights.length - a.fights.length
		|| a.startTime - b.startTime
	)[0];
}

// Prefer the most complete one, then the guild's. For raids with a log given with /log: it's often given
// because the guild's own log is missing half the raid
export function pickFullest(reports: Report[]): Report {
	const most = Math.max(...reports.map(report => report.fights.length));
	return pickReport(reports.filter(report => report.fights.length === most));
}

// Groups reports of the same zone with overlapping times into one raid night, newest first
export function groupRaidNights(reports: Report[]): RaidNight[] {
	const unique = [...new Map(reports.filter(isRaid).map(report => [report.code, report])).values()];
	unique.sort((a, b) => a.startTime - b.startTime);

	const groups: Report[][] = [];
	for (const report of unique) {
		const group = groups.find(group => group.some(other => overlaps(report, other)));
		if (group) {
			group.push(report);
		} else {
			groups.push([report]);
		}
	}

	return groups
		.map(group => ({ report: pickReport(group), codes: group.map(report => report.code) }))
		.sort((a, b) => b.report.startTime - a.report.startTime);
}

async function fetchReports(filter: string, since: number): Promise<Report[]> {
	const data = await sendQuery(`{ reportData { reports(${filter}, startTime: ${since}, limit: 25) { data { ${reportFields} } } } }`);
	return data.data.reportData.reports.data;
}

// Guild reports plus personal reports from known uploaders who sometimes forget to pick the guild
export async function findRaidNights(since: number): Promise<RaidNight[]> {
	const { guildId, uploaderIds } = config.warcraftLogs;
	const queries = [
		fetchReports(`guildID: ${guildId}`, since),
		...uploaderIds.map(id => fetchReports(`userID: ${id}`, since)),
	];
	const reports = (await Promise.all(queries)).flat();
	return groupRaidNights(reports);
}

// A boss pull and when it began. The same pull shows up in everyone's log of the raid at the same time,
// give or take their clocks, so it tells two logs of one raid from two groups raiding the same evening
export interface Pull {
	boss: string;
	at: number;
}

const clockMargin = 30 * 1000;

export function pullsOf(report: Report): Pull[] {
	return report.fights.map(fight => ({ boss: fight.name, at: report.startTime + fight.startTime }));
}

export function sharesPull(a: Pull[], b: Pull[]): boolean {
	return a.some(pull => b.some(other => other.boss === pull.boss && Math.abs(other.at - pull.at) <= clockMargin));
}

// The report's code from what a member pastes: a link to any page of it, or the code itself
export function reportCode(text: string): string | undefined {
	return text.trim().match(/(?:reports\/|^)((?:a:)?[A-Za-z0-9]{16})(?=$|[/?#&])/)?.[1];
}

export async function fetchReport(code: string): Promise<Report | null> {
	const data = await sendQuery(`query($code: String!) { reportData { report(code: $code) { ${reportFields} } } }`, { code });
	return data.data.reportData.report;
}
