// Counting and the page for npm run vm -- channel-stats, kept apart from the Discord calls so it can be tested.
import { MessageType, PermissionFlagsBits } from 'discord.js';

export const day = 24 * 60 * 60 * 1000;

export type ChannelKind = 'text' | 'announcement' | 'forum' | 'media' | 'voice' | 'stage';

// Who can see a channel. With everyone, roles are the ones shut out; without, the ones let in.
export interface Visibility {
	everyone: boolean;
	roles: string[];
}

export interface ChannelRow {
	id: string;
	name: string;
	kind: ChannelKind;
	category: string;
	// Sidebar order: the category's position, then the channel's
	order: [number, number];
	created: string;
	// The newest message in the channel or its threads, which can be older than the counts reach
	lastMessage?: string;
	// False when the bot can't read the channel; its counts are then zero and mean nothing
	readable: boolean;
	// Set when reading failed for another reason, such as a timeout
	error?: string;
	messages30: number;
	messages90: number;
	messages365: number;
	// Distinct people (not bots or webhooks) who posted in the last 90 days
	posters90: number;
	// The busiest person's share of people's messages over the year
	topPosterShare?: number;
	// Bots' and webhooks' share of all messages over the year
	botShare?: number;
	// Threads or forum posts with a message in the last year
	threads365: number;
	// Threads with recent messages the bot couldn't read, left out of the counts
	unreadableThreads?: number;
	visibility: Visibility;
}

export interface Report {
	guild: string;
	generatedAt: string;
	// Threads and forum posts looked at, across all channels
	threadsSeen: number;
	// False when archived private threads couldn't be listed and are missing from the counts
	privateThreadsListed: boolean;
	channels: ChannelRow[];
}

export interface CountedMessage {
	time: number;
	authorId: string;
	bot: boolean;
}

// Messages people write. Joins, boosts, pins and thread notices are posted under a member's name but
// aren't something they wrote, so they aren't counted. Anything from a bot or webhook counts as a bot's.
const written = [MessageType.Default, MessageType.Reply];

export function countable(message: { type: number; timestamp: string; author: { id: string; bot?: boolean }; webhook_id?: string }): CountedMessage | undefined {
	const bot = Boolean(message.author.bot || message.webhook_id);
	if (!bot && !written.includes(message.type)) {
		return undefined;
	}
	return { time: Date.parse(message.timestamp), authorId: message.author.id, bot };
}

export type Tally = Pick<ChannelRow, 'messages30' | 'messages90' | 'messages365' | 'posters90' | 'topPosterShare' | 'botShare'>;

export function tally(messages: CountedMessage[], now: number): Tally {
	const year = messages.filter(message => message.time >= now - 365 * day);
	const people = year.filter(message => !message.bot);
	const perPerson = new Map<string, number>();
	for (const message of people) {
		perPerson.set(message.authorId, (perPerson.get(message.authorId) ?? 0) + 1);
	}
	const recent = people.filter(message => message.time >= now - 90 * day);
	return {
		messages30: year.filter(message => message.time >= now - 30 * day).length,
		messages90: year.filter(message => message.time >= now - 90 * day).length,
		messages365: year.length,
		posters90: new Set(recent.map(message => message.authorId)).size,
		topPosterShare: people.length ? Math.max(...perPerson.values()) / people.length : undefined,
		botShare: year.length ? (year.length - people.length) / year.length : undefined,
	};
}

export interface Overwrite {
	id: string;
	// 0 for a role, 1 for a member
	type: number;
	allow: string;
	deny: string;
}

export interface Role {
	id: string;
	name: string;
	permissions: string;
	position: number;
	// Roles that belong to a bot or an integration
	managed: boolean;
}

const view = PermissionFlagsBits.ViewChannel;
const admin = PermissionFlagsBits.Administrator;

// Resolved like Discord does for a member who has @everyone and one other role: server permissions,
// then the @everyone overwrite, then the role's. Bot and admin roles see everything and aren't listed.
export function visibility(overwrites: Overwrite[], roles: Role[], guildId: string): Visibility {
	const everyone = roles.find(role => role.id === guildId);
	const everyoneOverwrite = overwrites.find(overwrite => overwrite.id === guildId);

	const sees = (role: Role | undefined): boolean => {
		let permissions = BigInt(everyone?.permissions ?? 0) | BigInt(role?.permissions ?? 0);
		if (permissions & admin) {
			return true;
		}
		if (everyoneOverwrite) {
			permissions = (permissions & ~BigInt(everyoneOverwrite.deny)) | BigInt(everyoneOverwrite.allow);
		}
		const own = role && overwrites.find(overwrite => overwrite.type === 0 && overwrite.id === role.id);
		if (own) {
			permissions = (permissions & ~BigInt(own.deny)) | BigInt(own.allow);
		}
		return (permissions & view) !== 0n;
	};

	// Highest rank first, like Discord lists them
	const listed = roles
		.filter(role => role.id !== guildId && !role.managed && !(BigInt(role.permissions) & admin))
		.sort((a, b) => b.position - a.position);
	if (sees(undefined)) {
		return { everyone: true, roles: listed.filter(role => !sees(role)).map(role => role.name) };
	}
	const names = listed.filter(role => sees(role)).map(role => role.name);
	const members = overwrites.filter(overwrite => overwrite.type === 1 && BigInt(overwrite.allow) & view).length;
	if (members) {
		names.push(members === 1 ? '1 member' : `${members} members`);
	}
	return { everyone: false, roles: names };
}

// When a Discord ID was made, which for a message ID is when it was sent
export function snowflakeTime(id: string): number {
	return Number(BigInt(id) >> 22n) + 1420070400000;
}

export function renderPage(report: Report): string {
	// Stops a channel name containing "</script>" from ending the data block early
	const data = JSON.stringify(report).replace(/</g, '\\u003c');
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Channel Activity</title>
<style>${styles}</style>
</head>
<body>
<main>
	<h1>Channel activity</h1>
	<p class="intro" id="intro"></p>
	<div class="summary" id="summary"></div>
	<div class="controls">
		<label><input type="checkbox" id="grouped" checked> Group by category</label>
		<label><input type="checkbox" id="flagged"> Flagged only</label>
	</div>
	<div class="scroll"><table id="table"></table></div>
	<dl class="legend">
		<dt><span class="flag dead">Dead</span></dt><dd>No message in the last year</dd>
		<dt><span class="flag dormant">Dormant</span></dt><dd>No message in the last 90 days</dd>
		<dt><span class="flag quiet">Quiet</span></dt><dd>Fewer than 10 messages in the last 90 days. It measures volume, not use: a channel can be quiet by design</dd>
		<dt><span class="flag bots">Bots</span></dt><dd>At least 90% of the year's messages are from bots or webhooks</dd>
		<dt><span class="flag solo">One person</span></dt><dd>One person wrote at least 80% of the year's messages from people</dd>
		<dt><span class="flag new">New</span></dt><dd>Created in the last 90 days, too new to judge. Not shown under Flagged only</dd>
		<dt><span class="flag locked">No access</span></dt><dd>The bot can't read it, so it has no numbers</dd>
		<dt><span class="flag error">Error</span></dt><dd>Reading it failed, so it has no numbers</dd>
	</dl>
	<p class="note">Voice channels get no flags. Their numbers are only the text chat inside them, since Discord keeps no record of who was in voice.</p>
	<p class="note">Messages are what people and bots wrote. Join, boost and pin notices aren't counted. Shares are left blank under 5 messages.</p>
	<p class="note">Visible to is worked out for a member with that one role. Admin and bot roles see everything and aren't listed.</p>
	<p class="note" id="threads"></p>
</main>
<script id="data" type="application/json">${data}</script>
<script>${script}</script>
</body>
</html>
`;
}

const styles = `
:root {
	--bg: #f6f5f2; --card: #ffffff; --text: #1f2328; --muted: #656d76; --line: #d8dee4; --head: #eef0f2;
	--dead: #b42318; --dormant: #c4320a; --quiet: #8a6100; --bots: #5925dc; --solo: #026aa2; --new: #067647; --locked: #656d76;
	color-scheme: light;
}
@media (prefers-color-scheme: dark) {
	:root:not([data-theme="light"]) {
		--bg: #16181c; --card: #1e2126; --text: #e6e8eb; --muted: #9aa3ad; --line: #30363d; --head: #252a31;
		--dead: #f97066; --dormant: #fb6514; --quiet: #fdb022; --bots: #a48afb; --solo: #53b1fd; --new: #47cd89; --locked: #9aa3ad;
		color-scheme: dark;
	}
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1440px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; margin: 0 0 4px; }
.intro { color: var(--muted); margin: 0 0 16px; max-width: 900px; }
.note { color: var(--muted); margin: 0 0 6px; max-width: 900px; }
.summary { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.stat { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 8px 14px; }
.stat b { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
.stat span { color: var(--muted); font-size: 12px; }
.controls { display: flex; flex-wrap: wrap; gap: 8px 20px; margin-bottom: 10px; color: var(--muted); }
.scroll { background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
/* Only narrow screens scroll the table sideways; elsewhere the page scrolls, so the header can stick */
@media (max-width: 1100px) { .scroll { overflow-x: auto; } }
table { border-collapse: separate; border-spacing: 0; width: 100%; min-width: 1040px; }
th, td { padding: 6px 10px; text-align: left; border-bottom: 1px solid var(--line); white-space: nowrap; }
th { background: var(--head); font-weight: 600; font-size: 12px; cursor: pointer; user-select: none; position: sticky; top: 0; z-index: 1; }
th:first-child { border-top-left-radius: 8px; }
th:last-child { border-top-right-radius: 8px; }
th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
th[aria-sort="ascending"]::after { content: " \\25B2"; }
th[aria-sort="descending"]::after { content: " \\25BC"; }
tr.category td { background: var(--bg); font-weight: 600; text-transform: uppercase; font-size: 12px; letter-spacing: .04em; color: var(--muted); padding-top: 14px; }
td.muted, .muted { color: var(--muted); }
/* A long role list wraps rather than pushing the table out of its box */
td.visible { white-space: normal; min-width: 200px; max-width: 300px; }
.kind { color: var(--muted); font-size: 12px; margin-left: 4px; }
.flag { display: inline-block; font-size: 11px; font-weight: 600; border: 1px solid currentColor; border-radius: 4px; padding: 0 5px; margin-right: 4px; }
.flag.error { color: var(--dead); }
/* The surest removal candidate, filled so it stands apart from Dormant */
.flag.dead { color: var(--card); background: var(--dead); border-color: var(--dead); }
.flag.quiet { color: var(--quiet); }
.flag.dormant { color: var(--dormant); }
.flag.bots { color: var(--bots); }
.flag.solo { color: var(--solo); }
.flag.new { color: var(--new); }
.flag.locked { color: var(--locked); }
.unmeasured { color: var(--muted); font-size: 12px; }
.legend { display: grid; grid-template-columns: max-content 1fr; gap: 4px 10px; margin: 16px 0 12px; color: var(--muted); }
.legend dd { margin: 0; }
`;

const script = `
const report = JSON.parse(document.getElementById('data').textContent);
const now = Date.parse(report.generatedAt);
const dayMs = 86400000;
const kinds = { text: '', announcement: 'announcements', forum: 'forum', media: 'media', voice: 'voice', stage: 'stage' };
const voice = c => c.kind === 'voice' || c.kind === 'stage';
const daysAgo = iso => iso ? Math.floor((now - Date.parse(iso)) / dayMs) : Infinity;

const counted = c => c.readable && !c.error;
// A share of one or two messages says nothing
const people = c => c.messages365 - Math.round(c.messages365 * (c.botShare || 0));

function flags(c) {
	if (!c.readable) return ['locked'];
	if (c.error) return ['error'];
	if (voice(c)) return [];
	const out = [];
	if (daysAgo(c.created) < 90) out.push('new');
	else if (c.messages365 === 0) out.push('dead');
	else if (c.messages90 === 0) out.push('dormant');
	else if (c.messages90 < 10) out.push('quiet');
	if (c.messages365 >= 5 && c.botShare >= 0.9) out.push('bots');
	if (people(c) >= 10 && c.topPosterShare >= 0.8) out.push('solo');
	return out;
}
const flagNames = { dead: 'Dead', dormant: 'Dormant', quiet: 'Quiet', new: 'New', bots: 'Bots', solo: 'One person', locked: 'No access', error: 'Error' };
// New channels aren't candidates for removal
const flagged = c => flags(c).some(f => f !== 'new');

function access(c) {
	const v = c.visibility;
	if (v.everyone) return v.roles.length ? 'Everyone except ' + v.roles.join(', ') : 'Everyone';
	return v.roles.length ? v.roles.join(', ') : 'Admins only';
}
// What most channels are visible to is greyed out, so the channels that differ stand out
const tallies = {};
for (const c of report.channels) tallies[access(c)] = (tallies[access(c)] || 0) + 1;
const usual = Object.keys(tallies).sort((a, b) => tallies[b] - tallies[a])[0];
const unusual = c => access(c) !== usual;

const percent = share => share === undefined || share === null ? '' : Math.round(share * 100) + '%';
function ago(iso) {
	if (!iso) return 'never';
	const d = daysAgo(iso);
	if (d < 1) return 'today';
	if (d < 2) return 'yesterday';
	if (d < 60) return d + ' days ago';
	if (d < 730) return Math.round(d / 30.4) + ' months ago';
	return Math.round(d / 365) + ' years ago';
}

const allColumns = [
	{ key: 'name', label: 'Channel', value: c => c.name.toLowerCase(), cell: c => (voice(c) ? '' : '#') + esc(c.name) + (kinds[c.kind] ? '<span class="kind">' + kinds[c.kind] + '</span>' : '') },
	{ key: 'flags', label: 'Flags', value: c => flags(c).filter(f => f !== 'new').length, cell: c => flags(c).map(f => '<span class="flag ' + f + '">' + flagNames[f] + '</span>').join('') + (voice(c) && counted(c) ? '<span class="unmeasured">voice not measured</span>' : '')
		+ (c.unreadableThreads ? '<span class="unmeasured">' + c.unreadableThreads + ' unreadable threads</span>' : '') },
	{ key: 'last', label: 'Last message', value: c => -daysAgo(c.lastMessage), cell: c => '<span title="' + (c.lastMessage || '').slice(0, 10) + '">' + ago(c.lastMessage) + '</span>', cls: c => c.lastMessage ? '' : 'muted' },
	{ key: 'm30', label: '30 days', num: true, value: c => c.messages30, cell: c => counted(c) ? c.messages30 : '' },
	{ key: 'm90', label: '90 days', num: true, value: c => c.messages90, cell: c => counted(c) ? c.messages90 : '' },
	{ key: 'm365', label: 'Year', num: true, value: c => c.messages365, cell: c => counted(c) ? c.messages365 : '' },
	{ key: 'posters', label: 'Posters (90 days)', num: true, value: c => c.posters90, cell: c => counted(c) ? c.posters90 : '' },
	{ key: 'top', label: 'Top poster (year)', num: true, value: c => c.topPosterShare ?? -1, cell: c => people(c) >= 5 ? percent(c.topPosterShare) : '' },
	{ key: 'bots', label: 'Bots (year)', num: true, value: c => c.botShare ?? -1, cell: c => c.messages365 >= 5 ? percent(c.botShare) : '' },
	{ key: 'threads', label: 'Threads (year)', num: true, value: c => c.threads365, cell: c => c.threads365 || '' },
	{ key: 'visible', label: 'Visible to', value: c => (unusual(c) ? '0' : '1') + access(c).toLowerCase(), cell: c => esc(access(c)), cls: c => unusual(c) ? 'visible' : 'visible muted' },
	{ key: 'created', label: 'Created', value: c => c.created, cell: c => c.created.slice(0, 7) },
];
// A server without threads would only get an empty column
const columns = allColumns.filter(col => col.key !== 'threads' || report.channels.some(c => c.threads365));

let sort = null;
const grouped = document.getElementById('grouped');
const flaggedOnly = document.getElementById('flagged');

function esc(text) {
	return String(text).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
}

function row(c) {
	return '<tr>' + columns.map(col => '<td class="' + [col.num ? 'num' : '', col.cls ? col.cls(c) : ''].join(' ') + '">' + col.cell(c) + '</td>').join('') + '</tr>';
}

function sorted(list) {
	// Like Discord's sidebar, which lists a category's text channels above its voice channels
	if (!sort) return list.slice().sort((a, b) => a.order[0] - b.order[0] || voice(a) - voice(b) || a.order[1] - b.order[1]);
	const col = columns.find(col => col.key === sort.key);
	return list.slice().sort((a, b) => {
		const x = col.value(a), y = col.value(b);
		return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
	});
}

function render() {
	const list = report.channels.filter(c => !flaggedOnly.checked || flagged(c));
	const head = '<thead><tr>' + columns.map(col => '<th data-key="' + col.key + '" class="' + (col.num ? 'num' : '') + '"'
		+ (sort && sort.key === col.key ? ' aria-sort="' + (sort.dir > 0 ? 'ascending' : 'descending') + '"' : '') + '>' + col.label + '</th>').join('') + '</tr></thead>';
	let body = '';
	if (grouped.checked) {
		const categories = [];
		for (const c of sorted(list)) {
			let group = categories.find(g => g.name === c.category);
			if (!group) categories.push(group = { name: c.category, order: c.order[0], channels: [] });
			group.channels.push(c);
		}
		categories.sort((a, b) => a.order - b.order);
		for (const group of categories) {
			body += '<tr class="category"><td colspan="' + columns.length + '">' + esc(group.name) + ' <span class="muted">(' + group.channels.length + ')</span></td></tr>';
			body += group.channels.map(row).join('');
		}
	} else {
		body = sorted(list).map(row).join('');
	}
	const table = document.getElementById('table');
	table.innerHTML = head + '<tbody>' + body + '</tbody>';
	for (const th of table.querySelectorAll('th')) {
		th.addEventListener('click', () => {
			const key = th.dataset.key;
			const numeric = columns.find(col => col.key === key).num || key === 'last' || key === 'flags';
			sort = sort && sort.key === key ? (sort.dir === (numeric ? -1 : 1) ? { key, dir: -sort.dir } : null) : { key, dir: numeric ? -1 : 1 };
			render();
		});
	}
}

const counts = { dead: 0, dormant: 0, quiet: 0, bots: 0, solo: 0, locked: 0, error: 0 };
for (const c of report.channels) for (const f of flags(c)) if (f in counts) counts[f]++;
document.getElementById('intro').textContent = report.guild + ', counted ' + report.generatedAt.slice(0, 10)
	+ '. Visible to is greyed out where it is the usual ' + usual + '. Untick Group by category to sort across all channels.';
const activeThreads = report.channels.reduce((sum, c) => sum + c.threads365, 0);
document.getElementById('threads').textContent = (activeThreads
	? activeThreads + (activeThreads === 1 ? ' thread or forum post' : ' threads and forum posts') + ' from the last year count toward their channel.'
	: 'No threads or forum posts from the last year were found.')
	+ (report.privateThreadsListed ? '' : ' Archived private threads are not counted, since the bot lacks Manage Threads.');
document.getElementById('summary').innerHTML = [
	[report.channels.length, 'channels'], [counts.dead, 'dead'], [counts.dormant, 'dormant'], [counts.quiet, 'quiet'],
	[counts.bots, 'mostly bots'], [counts.solo, 'one person'], [report.channels.filter(unusual).length, 'different access'],
	[counts.locked, 'no access'], [counts.error, 'failed'],
].filter(([n], i) => i === 0 || n > 0).map(([n, label]) => '<div class="stat"><b>' + n + '</b><span>' + label + '</span></div>').join('');
grouped.addEventListener('change', render);
flaggedOnly.addEventListener('change', render);
render();
`;
