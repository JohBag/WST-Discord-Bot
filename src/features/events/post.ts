import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import type { APIEmbedField } from 'discord.js';
import { realmKey } from '../characters/characters.js';
import { findSpec, gameName, signupRoleOf, signupRoles, signupRolesOf } from '../../wow/games.js';
import type { SignupRole } from '../../wow/games.js';
import { iconSpecId } from '../../wow/emoji.js';
import type { MarkIcon } from '../../wow/emoji.js';
import type { RaidEvent, Signup, SignupStatus } from './store.js';

// IDs are event:<event ID>:<action>
export const eventPrefix = 'event:';

// The role icons and the ready check's marks where they're uploaded, the standard emoji while they
// aren't
interface Mark {
	icon: MarkIcon;
	emoji: string;
}

export const roleHeadings: Record<SignupRole, Mark & { label: string }> = {
	Tank: { icon: 'tank', emoji: '🛡️', label: 'Tanks' },
	Healer: { icon: 'healer', emoji: '💚', label: 'Healers' },
	DPS: { icon: 'dps', emoji: '⚔️', label: 'DPS' },
};

const listedStatuses: (Mark & { status: SignupStatus; label: string })[] = [
	{ status: 'tentative', icon: 'tentative', emoji: '❔', label: 'Tentative' },
	{ status: 'absence', icon: 'absent', emoji: '🚫', label: 'Absent' },
];

const attending: Mark = { icon: 'ready', emoji: '✅' };

const colors = { retail: 0xF1C40F, forever: 0x9B59B6, closed: 0x95A5A6, cancelled: 0x992D22 };

// Discord's embed limits: 6000 characters in all, 1024 per field, 25 fields
const maxTotal = 6000;
const maxField = 1024;
const maxFields = 25;
const blank = '​';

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

// The words, without case or accents, split at anything that isn't a letter: "Goatfan | Dave",
// "Goatfan|Dave" and "Zhartogar 😈" give goatfan, dave and zhartogar. NFKC first turns styled
// letters (𝓑𝓵𝓾𝓮) into plain ones
function words(name: string): string[] {
	return name.normalize('NFKC').split(/[^\p{L}\p{M}]+/u).map(realmKey).filter(Boolean);
}

// Whether some run of words, joined, is exactly the character: bluejay in "Jay | BlueJay",
// "Jay • Blue Jay" or "Jay-BlueJay", whatever the separator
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
// is the character, or one is short for the other at 4 letters or more (Lath for Laththuzad, but a
// 3-letter nickname like Art still shows on an alt called Arthas), or some run of its words is
// exactly the character ("Jay | BlueJay" on Bluejay). Words after the first only hide on an exact
// match, so tags there ("Ana | Shadow priest" on Shadowstep) and a real name an alt starts like
// ("Cronox | Daniel" on Danielle) still show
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

// Lines into as many fields as they need, the first under the heading, the rest untitled
function linesToFields(heading: string, lines: string[], separator = '\n'): APIEmbedField[] {
	const fields: APIEmbedField[] = [];
	let value = '';
	for (const line of lines) {
		if (value && value.length + separator.length + line.length > maxField) {
			fields.push({ name: fields.length === 0 ? heading : blank, value });
			value = '';
		}
		value = value ? value + separator + line : line;
	}
	fields.push({ name: fields.length === 0 ? heading : blank, value: value || blank });
	return fields;
}

interface Section {
	heading: string;
	lines: string[];
	separator: string;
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
				heading: `${mark(context, heading)} ${heading.label} ${members.length}`,
				lines: members.map(s => rosterLine(event, s, number(s), context, withMember)),
				separator: '\n',
			});
		}
	} else {
		result.push({ heading: `${mark(context, attending)} Attending ${inRoster.length}`, lines: inRoster.map(s => `${number(s)} ${s.displayName}`), separator: '\n' });
	}
	for (const listed of listedStatuses) {
		const members = event.signups.filter(s => s.status === listed.status).sort(byNumber);
		if (members.length > 0) {
			result.push({ heading: `${mark(context, listed)} ${listed.label} ${members.length}`, lines: members.map(s => listedName(s, plainNumber(s), context, listed.status !== 'absence')), separator: ', ' });
		}
	}
	return result;
}

function size(fields: APIEmbedField[]): number {
	return fields.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
}

// Keeps the first lines of each section that fit, and says how many more there are
function trimmed(list: Section[], room: number): APIEmbedField[] {
	const total = list.reduce((sum, s) => sum + s.lines.length, 0);
	for (let keep = Math.max(...list.map(s => s.lines.length)); keep >= 0; keep--) {
		const fields = list.flatMap(s => {
			const shown = s.lines.slice(0, keep);
			if (shown.length < s.lines.length) {
				shown.push(`+${s.lines.length - shown.length} more`);
			}
			return linesToFields(s.heading, shown, s.separator);
		});
		if (size(fields) <= room && fields.length <= maxFields) {
			return fields;
		}
	}
	return [{ name: blank, value: `${total} answers` }];
}

export function buildPostEmbed(event: RaidEvent, context: PostContext): EmbedBuilder {
	const start = Math.floor(event.start / 1000);
	const inRoster = event.signups.filter(s => s.status === 'signed' || s.status === 'late').length;
	const header: string[] = [];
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
	const description = header.join('\n');
	const footer = `${gameName(event.game)} ${event.kind} led by ${event.leaderName}`;
	const room = maxTotal - event.title.length - description.length - footer.length;

	// The member names go first if a full raid runs out of room, then lines from the end of each list
	let fields = sections(event, context, true).flatMap(s => linesToFields(s.heading, s.lines, s.separator));
	if (size(fields) > room || fields.length > maxFields) {
		fields = trimmed(sections(event, context, false), room);
	}

	// Once Botty finds that night's log, the name links to it, like the Warcraft Logs post's title
	return new EmbedBuilder()
		.setColor(event.cancelled ? colors.cancelled : event.closed ? colors.closed : colors[event.game])
		.setTitle(event.title)
		.setURL(event.logUrl ?? null)
		.setDescription(description)
		.addFields(fields)
		.setFooter({ text: footer });
}

function button(event: RaidEvent, action: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
	return new ButtonBuilder().setCustomId(`${eventPrefix}${event.id}:${action}`).setLabel(label).setStyle(style);
}

// A cancelled event keeps its post but loses its buttons. A closed one keeps only Manage. My sign-up
// is a raid's private view for switching character, spec or role
export function buildPostButtons(event: RaidEvent): ActionRowBuilder<ButtonBuilder>[] {
	if (event.cancelled) {
		return [];
	}
	const answers = event.kind === 'raid'
		? [
			button(event, 'signed', 'Sign up', ButtonStyle.Success),
			button(event, 'late', 'Late'),
			button(event, 'tentative', 'Tentative'),
			button(event, 'absence', 'Absent'),
		]
		: [
			button(event, 'signed', 'Attending', ButtonStyle.Success),
			button(event, 'tentative', 'Tentative'),
			button(event, 'absence', 'Absent'),
		];
	const second = [button(event, 'withdraw', 'Withdraw')];
	if (event.kind === 'raid') {
		second.push(button(event, 'mine', 'My sign-up'));
	}
	for (const b of [...answers, ...second]) {
		b.setDisabled(event.closed);
	}
	second.push(button(event, 'manage', 'Manage').setEmoji('⚙️'));
	return [
		new ActionRowBuilder<ButtonBuilder>().addComponents(...answers),
		new ActionRowBuilder<ButtonBuilder>().addComponents(...second),
	];
}

export function buildPost(event: RaidEvent, context: PostContext) {
	return { embeds: [buildPostEmbed(event, context)], components: buildPostButtons(event), allowedMentions: { parse: [] as [] } };
}
