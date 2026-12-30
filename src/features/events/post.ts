import { ButtonBuilder, ButtonStyle } from 'discord.js';
import type { ActionRowBuilder, MessageActionRowComponentBuilder } from 'discord.js';
import { colors } from '../../core/colors.js';
import { row } from '../../core/components.js';
import { countHeading } from '../../core/embed.js';
import { divider, fitLists, framedPost, gap, listText, smallLine, text, titleLine } from '../../core/frame.js';
import type { FramedPost, Section } from '../../core/frame.js';
import { realmKey } from '../characters/characters.js';
import { findSpec, gameName, signupRoleOf, signupRoles, signupRolesOf } from '../../wow/games.js';
import { iconSpecId, roleHeadings } from '../../wow/emoji.js';
import type { Mark, MarkIcon } from '../../wow/emoji.js';
import type { RaidEvent, Signup, SignupStatus } from './store.js';

// IDs are event:<event ID>:<action>
export const eventPrefix = 'event:';

const listedStatuses: (Mark & { status: SignupStatus; label: string })[] = [
	{ status: 'tentative', icon: 'tentative', emoji: '❔', label: 'Tentative' },
	{ status: 'absence', icon: 'absent', emoji: '🚫', label: 'Absent' },
];

const attending: Mark = { icon: 'ready', emoji: '✅' };

export interface PostContext {
	// The spec's icon as a Discord emoji, or '' while it isn't uploaded
	specEmoji: (classId: string, specId: string) => string;
	// A role icon or ready check mark as a Discord emoji, or undefined while it isn't uploaded
	markIcon: (icon: MarkIcon) => string | undefined;
}

function mark(context: PostContext, { icon, emoji }: Mark): string {
	return context.markIcon(icon) ?? emoji;
}

function specIcon(context: PostContext, character: NonNullable<Signup['character']>): string {
	return context.specEmoji(character.classId, iconSpecId(character.classId, character.specId, character.role));
}

function byNumber(a: Signup, b: Signup): number {
	return a.number - b.number;
}

// The number shown on the post: each answer's place in answering order, counting only the answers
// on the post now, so someone who withdrew doesn't leave a gap
function positions(event: RaidEvent): (signup: Signup) => number {
	const order = new Map([...event.signups].sort(byNumber).map((s, i) => [s.userId, i + 1]));
	return signup => order.get(signup.userId) ?? 0;
}

// The number in a monospace code span, padded with non-breaking spaces (Discord drops a plain
// leading space) to the widest number on the post, so the names after it line up
function numberTag(position: number, width: number): string {
	return `\`${String(position).padStart(width, ' ')}\``;
}

// The words, without case or accents, split at anything that isn't a letter: "Mossbeard | Tim",
// "Mossbeard|Tim" and "Krimdar 😈" give mossbeard, tim and krimdar. NFKC first turns styled
// letters (𝓡𝓮𝓭) into plain ones
function words(name: string): string[] {
	return name.normalize('NFKC').split(/[^\p{L}\p{M}]+/u).map(realmKey).filter(Boolean);
}

// Whether some run of words, joined, is exactly the character: redfox in "Fox | RedFox",
// "Fox • Red Fox" or "Fox-RedFox", whatever the separator
function containsName(list: string[], character: string): boolean {
	return list.some((_, start) => {
		let joined = '';
		for (const word of list.slice(start)) {
			joined += word;
			if (joined === character) {
				return true;
			}
			if (joined.length >= character.length) {
				return false;
			}
		}
		return false;
	});
}

// The member's name only adds something when it isn't the character's name again: its first word
// is the character, or one is short for the other at 4 letters or more (Thor for Thorvaldric, but a
// 3-letter nickname like Art still shows on an alt called Arthas), or some run of its words is
// exactly the character ("Fox | RedFox" on Redfox). Words after the first only hide on an exact
// match, so tags there ("Ida | Shadow priest" on Shadowstep) and a real name an alt starts like
// ("Zorvex | Emil" on Emilie) still show
function memberAddsToName(characterName: string, displayName: string): boolean {
	const character = words(characterName)[0];
	if (!character) {
		return true;
	}
	const member = words(displayName);
	const [a, b] = [character, member[0] ?? ''].sort((x, y) => x.length - y.length);
	const firstWordRepeats = a === b || (a.length >= 4 && b.startsWith(a));
	return !firstWordRepeats && !containsName(member, character);
}

function rosterLine(event: RaidEvent, signup: Signup, number: string, context: PostContext, withMember: boolean): string {
	const character = signup.character!;
	const offSpec = character.offSpecId ? findSpec(event.game, character.classId, character.offSpecId) : undefined;
	// Spec icon, then number, on every line, as below the roster (2026-11-18). No realm and no spec
	// name: the spec icon and the role heading say enough, and My sign-up has the rest
	const parts = [specIcon(context, character), number, `**${character.name}**`];
	// Only the roles the off-spec adds: a Balance druid with Feral off-spec shows the tank shield
	const extra = offSpec ? signupRolesOf(offSpec).filter(role => role !== signupRoleOf(character.role)) : [];
	if (extra.length > 0) {
		parts.push(`(${extra.map(role => mark(context, roleHeadings[role])).join('')})`);
	}
	if (signup.status === 'late') {
		parts.push('(late)');
	}
	if (withMember && memberAddsToName(character.name, signup.displayName)) {
		parts.push(signup.displayName);
	}
	return parts.filter(Boolean).join(' ');
}

// Under the roster: number and character, or number and member when there's no character. Tentative
// starts with the spec icon, since they may still come. Absent has none: they aren't bringing a spec
function listedName(signup: Signup, number: string, context: PostContext, withIcon: boolean): string {
	return signup.character
		? [withIcon ? specIcon(context, signup.character) : '', number, signup.character.name].filter(Boolean).join(' ')
		: `${number} ${signup.displayName}`;
}

function sections(event: RaidEvent, context: PostContext, withMember: boolean): Section[] {
	const inRoster = event.signups.filter(s => s.status === 'signed' || s.status === 'late').sort(byNumber);
	const position = positions(event);
	const width = String(event.signups.length).length;
	// Padded only where the lines stack: the comma lists below have no column to line up with
	const number = (signup: Signup) => numberTag(position(signup), width);
	const plainNumber = (signup: Signup) => numberTag(position(signup), 0);
	const result: Section[] = [];
	if (event.kind === 'raid') {
		for (const role of signupRoles) {
			const members = inRoster.filter(s => s.character && signupRoleOf(s.character.role) === role);
			const heading = roleHeadings[role];
			result.push({
				heading: countHeading(`${mark(context, heading)} ${heading.label}`, members.length),
				lines: members.map(s => rosterLine(event, s, number(s), context, withMember)),
				separator: '\n',
			});
		}
	} else {
		result.push({ heading: countHeading(`${mark(context, attending)} Attending`, inRoster.length), lines: inRoster.map(s => `${number(s)} ${s.displayName}`), separator: '\n' });
	}
	for (const listed of listedStatuses) {
		const members = event.signups.filter(s => s.status === listed.status).sort(byNumber);
		if (members.length > 0) {
			result.push({ heading: countHeading(`${mark(context, listed)} ${listed.label}`, members.length), lines: members.map(s => listedName(s, plainNumber(s), context, listed.status !== 'absence')), separator: ', ' });
		}
	}
	return result;
}

export function button(id: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
	return new ButtonBuilder().setCustomId(eventPrefix + id).setLabel(label).setStyle(style);
}

// A cancelled event keeps its post but loses its buttons. A closed one keeps only Manage. My sign-up
// is a raid's private view for switching character, spec or role
export function buildPostButtons(event: RaidEvent): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
	if (event.cancelled) {
		return [];
	}
	const answers = event.kind === 'raid'
		? [
			button(`${event.id}:signed`, 'Sign up', ButtonStyle.Success),
			button(`${event.id}:late`, 'Late'),
			button(`${event.id}:tentative`, 'Tentative'),
			button(`${event.id}:absence`, 'Absent'),
		]
		: [
			button(`${event.id}:signed`, 'Attending', ButtonStyle.Success),
			button(`${event.id}:tentative`, 'Tentative'),
			button(`${event.id}:absence`, 'Absent'),
		];
	const second = [button(`${event.id}:withdraw`, 'Withdraw')];
	if (event.kind === 'raid') {
		second.push(button(`${event.id}:mine`, 'My sign-up'));
	}
	for (const b of [...answers, ...second]) {
		b.setDisabled(event.closed);
	}
	second.push(button(`${event.id}:manage`, 'Manage').setEmoji('⚙️'));
	return [
		row(...answers),
		row(...second),
	];
}

export function buildPost(event: RaidEvent, context: PostContext): FramedPost {
	const start = Math.floor(event.start / 1000);
	const inRoster = event.signups.filter(s => s.status === 'signed' || s.status === 'late').length;
	// Once Botty finds that night's log, the name links to it, like the Warcraft Logs post's title
	const header = [titleLine(event.title, event.logUrl)];
	if (event.description) {
		header.push(event.description, '');
	}
	if (event.cancelled) {
		header.push('**Cancelled**', '');
	} else if (event.closed) {
		header.push('**Sign-ups closed**', '');
	}
	// The leader is in the footer, so the top is only what everyone checks
	header.push(`<t:${start}:F> (<t:${start}:R>)`);
	// An event's Attending list already gives the count
	if (event.kind === 'raid') {
		header.push(`${inRoster} signed up`);
	}
	const head = header.join('\n');
	const footer = smallLine(`${gameName(event.game)} ${event.kind} led by ${event.leaderName}`);

	// The member names go first if a full raid runs out of room, then lines from the end of each list
	const lists = fitLists([sections(event, context, true), sections(event, context, false)], head.length + footer.length);
	return framedPost(event.cancelled ? colors.red : event.closed ? colors.grey : colors[event.game], [
		text(head),
		divider(),
		...lists.flatMap((list, i) => [...(i > 0 ? [gap()] : []), text(list.heading), ...(list.lines.length > 0 ? [text(listText(list))] : [])]),
		divider(),
		...buildPostButtons(event),
		text(footer),
	]);
}
