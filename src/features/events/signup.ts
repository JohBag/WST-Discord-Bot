import { ButtonBuilder, ButtonStyle, MessageFlags, StringSelectMenuBuilder } from 'discord.js';
import type { ActionRowBuilder, ButtonInteraction, MessageActionRowComponentBuilder } from 'discord.js';
import { row } from '../../core/components.js';
import { findClass, findSpec, gameName, signupRoleOf, signupRolesOf } from '../../wow/games.js';
import type { GameId, SignupRole } from '../../wow/games.js';
import { buildCharacterPanel, setSignupHook } from '../characters/character-panel.js';
import { characterName, charactersOf, homeRealm, loadCharacters } from '../characters/characters.js';
import type { Character } from '../characters/characters.js';
import { displayNameOf, show } from '../../core/interactions.js';
import type { ComponentInteraction } from '../../core/interactions.js';
import { button, eventPrefix } from './post.js';
import { updatePostByClick, updatePost } from './post-updates.js';
import { choiceValue, findChoice, lastRole, loadEvents, respond, saveEvents, signupChoices, withdraw } from './store.js';
import type { EventStore, RaidEvent, Signup, SignupChoice, SignupStatus } from './store.js';

// Members' answers: the buttons on the post, My sign-up and the questions a click can lead to

const answerStatuses: SignupStatus[] = ['signed', 'late', 'tentative', 'absence'];
// Answers that put a character on the post. Absent and plain events don't need one
const characterStatuses: SignupStatus[] = ['signed', 'late', 'tentative'];

// The same words as the buttons
const statusLabel: Record<SignupStatus, string> = {
	signed: 'Signed up',
	late: 'Late',
	tentative: 'Tentative',
	absence: 'Absent',
};

function describeCharacter(game: GameId, character: { name: string; realm: string; classId: string }, specId: string, role?: SignupRole): string {
	const spec = findSpec(game, character.classId, specId);
	const what = `**${characterName(character, homeRealm(game))}**, ${spec?.name ?? '?'} ${findClass(game, character.classId)?.name ?? '?'}`;
	return role ? `${what} (${role})` : what;
}

// My sign-up: what they're signed up as, and a menu to switch character, spec or role. Not signed up
// yet, the menu signs them up
export function signupReply(event: RaidEvent, signup: Signup | undefined, characters: Character[], userId: string) {
	const role = signup?.character ? signupRoleOf(signup.character.role) : undefined;
	const content = !signup
		? (characters.length > 0 ? 'Not signed up. Pick a character to sign up with.' : `Not signed up, and no ${gameName(event.game)} character saved yet.`)
		: signup.character
			? `${statusLabel[signup.status]}: ${describeCharacter(event.game, signup.character, signup.character.specId, role)}`
			: statusLabel[signup.status];
	const choices = signupChoices(characters);
	const current = signup?.character ? `${signup.character.id}|${signup.character.specId}|${role}` : '';
	const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
	if (choices.some(choice => choiceValue(choice) !== current)) {
		components.push(row(new StringSelectMenuBuilder()
			.setCustomId(`${eventPrefix}${event.id}:choose`)
			.setPlaceholder(signup ? 'Switch character or spec' : 'Pick a character')
			.addOptions(choices.map(choice => ({
				label: `${characterName(choice.character, homeRealm(event.game))}: ${findSpec(event.game, choice.character.classId, choice.specId)?.name ?? '?'} (${choice.role})`.slice(0, 100),
				description: findClass(event.game, choice.character.classId)?.name,
				value: choiceValue(choice),
				default: choiceValue(choice) === current,
			})))));
	}
	components.push(row(new ButtonBuilder().setCustomId(`characters:${userId}:home`).setLabel('My characters').setStyle(ButtonStyle.Secondary)));
	return { content, embeds: [], components, allowedMentions: { parse: [] as [] } };
}

// For a spec that fills two roles and hasn't been signed up with before: which role
export function roleQuestion(event: RaidEvent, status: SignupStatus, character: Character, specId: string, roles: SignupRole[]) {
	return {
		content: `${describeCharacter(event.game, character, specId)}: which role?`,
		embeds: [],
		components: [row(...roles.map(role => button(`${event.id}:role:${status}:${character.id}:${specId}:${role}`, role, ButtonStyle.Primary)))],
		allowedMentions: { parse: [] as [] },
	};
}

// The class picker for a member with no character for the game. The character panel signs them up
// once it's saved
function addCharacterFirst(event: RaidEvent, userId: string, status: SignupStatus) {
	return buildCharacterPanel(loadCharacters(), userId, {
		kind: 'pick-class',
		game: event.game,
		then: `${event.id}/${status}`,
		notice: `Add your ${gameName(event.game)} character first. You're signed up as soon as it's saved.`,
	});
}

type Pick = { choice: SignupChoice } | { ask: { character: Character; specId: string; roles: SignupRole[] } };

// A character's own spec, in the role it last signed up as. A two-role spec it never signed up with
// asks. From the given character, else the main
function pickFor(store: EventStore, userId: string, characters: Character[], character = characters.find(c => c.main) ?? characters[0]): Pick | undefined {
	if (!character) {
		return undefined;
	}
	const spec = findSpec(character.game, character.classId, character.specId);
	if (!spec) {
		// A saved spec the game data no longer has: any spec of theirs rather than none
		const fallback = signupChoices(characters)[0];
		return fallback ? { choice: fallback } : undefined;
	}
	const roles = signupRolesOf(spec);
	if (roles.length > 1) {
		const role = lastRole(store, userId, character.id, spec.id);
		if (!role) {
			return { ask: { character, specId: spec.id, roles } };
		}
		return { choice: { character, specId: spec.id, role } };
	}
	return { choice: { character, specId: spec.id, role: roles[0] } };
}

// Late is a toggle: clicking it again while late signs them up on time, keeping their number
export function clickedStatus(event: RaidEvent, userId: string, clicked: SignupStatus): SignupStatus {
	const current = event.signups.find(s => s.userId === userId)?.status;
	return clicked === 'late' && current === 'late' ? 'signed' : clicked;
}

async function answer(interaction: ButtonInteraction, store: EventStore, event: RaidEvent, clicked: SignupStatus): Promise<void> {
	const userId = interaction.user.id;
	const name = displayNameOf(interaction);
	const status = clickedStatus(event, userId, clicked);

	// No character needed: the post itself shows the answer, updated through the click
	if (event.kind === 'event' || !characterStatuses.includes(status)) {
		respond(event, userId, name, status);
		saveEvents(store);
		await updatePostByClick(interaction, event.id);
		return;
	}

	// An earlier sign-up keeps its character when only the status changes
	const existing = event.signups.find(s => s.userId === userId);
	if (existing?.character) {
		respond(event, userId, name, status);
		saveEvents(store);
		await updatePostByClick(interaction, event.id);
		return;
	}

	const characters = charactersOf(loadCharacters(), userId, event.game);
	const pick = pickFor(store, userId, characters);
	if (!pick) {
		await interaction.reply({ ...addCharacterFirst(event, userId, status), flags: MessageFlags.Ephemeral });
		return;
	}
	if ('ask' in pick) {
		await interaction.reply({ ...roleQuestion(event, status, pick.ask.character, pick.ask.specId, pick.ask.roles), flags: MessageFlags.Ephemeral });
		return;
	}
	// The post shows the answer. My sign-up switches character, spec or role
	respond(event, userId, name, status, pick.choice);
	saveEvents(store);
	await updatePostByClick(interaction, event.id);
}

// After a character was added from a sign-up: sign up with it and answer in the same private message
setSignupHook(async (interaction, then, character) => {
	const [eventId, status] = then.split('/') as [string, SignupStatus];
	const store = loadEvents();
	const event = store[eventId];
	const closed = !event ? 'That event no longer exists.' : event.cancelled ? 'That event was cancelled.' : event.closed ? 'Sign-ups for that event are closed.' : undefined;
	if (closed || !answerStatuses.includes(status)) {
		await show(interaction, { content: `Saved ${character.name}. ${closed ?? ''}`.trim(), components: [] });
		return;
	}
	const pick = pickFor(store, interaction.user.id, [character], character)!;
	if ('ask' in pick) {
		await show(interaction, roleQuestion(event!, status, character, pick.ask.specId, pick.ask.roles));
		return;
	}
	const signup = respond(event!, interaction.user.id, displayNameOf(interaction), status, pick.choice);
	saveEvents(store);
	await show(interaction, signupReply(event!, signup, charactersOf(loadCharacters(), interaction.user.id, event!.game), interaction.user.id));
	await updatePost(interaction.client, event!.id);
});

// Members' answers on the post, and the role buttons and switch menu in their private reply
export function isAnswer(action: string): boolean {
	return answerStatuses.includes(action as SignupStatus) || ['withdraw', 'choose', 'role', 'mine'].includes(action);
}

export async function handleAnswer(interaction: ComponentInteraction, store: EventStore, event: RaidEvent, action: string, args: string[]): Promise<void> {
	if (event.cancelled || event.closed) {
		await interaction.reply({ content: event.cancelled ? 'This event was cancelled.' : 'Sign-ups are closed.', flags: MessageFlags.Ephemeral });
		return;
	}
	const userId = interaction.user.id;
	if (action === 'mine') {
		const characters = charactersOf(loadCharacters(), userId, event.game);
		const signup = event.signups.find(s => s.userId === userId);
		if (characters.length === 0 && !signup?.character) {
			// Nothing to switch to: add a character, which signs them up once saved
			await interaction.reply({ ...addCharacterFirst(event, userId, signup?.status ?? 'signed'), flags: MessageFlags.Ephemeral });
			return;
		}
		await interaction.reply({ ...signupReply(event, signup, characters, userId), flags: MessageFlags.Ephemeral });
		return;
	}
	if (action === 'withdraw') {
		if (!withdraw(event, userId)) {
			await interaction.reply({ content: "You're not signed up.", flags: MessageFlags.Ephemeral });
			return;
		}
		saveEvents(store);
		await updatePostByClick(interaction as ButtonInteraction, event.id);
		return;
	}
	if (action === 'choose' || action === 'role') {
		const characters = charactersOf(loadCharacters(), userId, event.game);
		const raw = action === 'choose' && interaction.isStringSelectMenu() ? interaction.values[0] : args.slice(1).join('|');
		// A menu sent before melee and ranged became DPS still says Melee or Ranged
		const [characterId, specId, role] = raw.split('|');
		const choice = findChoice(characters, `${characterId}|${specId}|${signupRoleOf(role as SignupRole)}`);
		if (!choice) {
			await interaction.update({ content: 'That character is no longer saved.', components: [] });
			return;
		}
		const status = action === 'role'
			? args[0] as SignupStatus
			: event.signups.find(s => s.userId === userId)?.status ?? 'signed';
		const signup = respond(event, userId, displayNameOf(interaction), status, choice);
		saveEvents(store);
		await interaction.update(signupReply(event, signup, characters, userId));
		await updatePost(interaction.client, event.id);
		return;
	}
	if (interaction.isButton()) {
		await answer(interaction, store, event, action as SignupStatus);
	}
}
