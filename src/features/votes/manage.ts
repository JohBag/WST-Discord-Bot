import { ButtonStyle, MessageFlags } from 'discord.js';
import type { ModalSubmitInteraction } from 'discord.js';
import { row } from '../../core/components.js';
import { show } from '../../core/interactions.js';
import type { AnyInteraction, ComponentInteraction } from '../../core/interactions.js';
import log from '../../core/log.js';
import { isOfficer } from '../../core/officer.js';
import { editForm, emojiToNames, formValues, readOptions } from './form.js';
import { updateVotePost, voteButton } from './post.js';
import { countOf, loadVotes, maybeRenamed, saveVotes, setOptions, voterCount } from './store.js';
import type { Vote, VoteStore } from './store.js';

// The Manage panel, for whoever started the vote and for officers: edit, close and open

export function canManage(vote: Vote, userId: string, officer: boolean): boolean {
	return officer || vote.creatorId === userId;
}

function options(count: number): string {
	return `${count} ${count === 1 ? 'option' : 'options'}`;
}

export function managePanel(voteId: string, vote: Vote, notice?: string) {
	const lines = [notice, `**${vote.title}**`, `${options(vote.options.length)}, ${voterCount(vote)} voted`];
	return {
		content: lines.filter(Boolean).join('\n'),
		components: [row(
			voteButton(voteId, 'edit', 'Edit', ButtonStyle.Primary),
			vote.closed ? voteButton(voteId, 'open', 'Open voting') : voteButton(voteId, 'close', 'Close voting'),
		)],
		allowedMentions: { parse: [] as [] },
	};
}

// Edits waiting for an answer on whether changed options keep their votes, per member and vote
const waiting = new Map<string, { title: string; labels: string[] }>();
const waitingKey = (interaction: AnyInteraction, voteId: string) => `${interaction.user.id}:${voteId}`;

// Eleven pairs of long options have to fit in a message
function short(label: string): string {
	const name = emojiToNames(label);
	return name.length > 60 ? `${name.slice(0, 59)}…` : label;
}

export function keepVotesQuestion(voteId: string, changed: ReturnType<typeof maybeRenamed>) {
	const votes = changed.reduce((sum, c) => sum + countOf(c.option), 0);
	return {
		content: [
			...changed.map(c => `**${short(c.option.label)}** is gone and **${short(c.label)}** is new.`),
			`Move the ${votes === 1 ? 'vote' : `${votes} votes`} over?`,
		].join('\n'),
		components: [row(
			voteButton(voteId, 'save-keep', votes === 1 ? 'Move the vote' : 'Move the votes', ButtonStyle.Primary),
			voteButton(voteId, 'save-drop', votes === 1 ? 'Remove the vote' : 'Remove the votes', ButtonStyle.Danger),
		)],
		allowedMentions: { parse: [] as [] },
	};
}

async function saveEdit(interaction: AnyInteraction, store: VoteStore, voteId: string, edit: { title: string; labels: string[] }, keepVotes: boolean): Promise<void> {
	const vote = store[voteId];
	const renamed = keepVotes ? maybeRenamed(vote, edit.labels) : [];
	vote.title = edit.title;
	setOptions(vote, edit.labels, renamed);
	saveVotes(store);
	log(`${interaction.user.username} edited the vote ${vote.title}`);
	await show(interaction, managePanel(voteId, vote, 'Saved.'));
	await updateVotePost(interaction.client, voteId);
}

// Whether the member may manage the vote. Tells them if not
async function mayManage(interaction: AnyInteraction, vote: Vote): Promise<boolean> {
	if (canManage(vote, interaction.user.id, isOfficer(interaction))) {
		return true;
	}
	await interaction.reply({ content: 'Only officers and whoever started the vote can manage it.', flags: MessageFlags.Ephemeral });
	return false;
}

export async function saveFromForm(interaction: ModalSubmitInteraction, voteId: string): Promise<void> {
	const store = loadVotes();
	const vote = store[voteId];
	if (!vote) {
		await show(interaction, { content: 'This vote no longer exists.', components: [] });
		return;
	}
	if (!await mayManage(interaction, vote)) {
		return;
	}
	const values = formValues(interaction);
	const read = readOptions(interaction, values, voteId);
	if (!Array.isArray(read)) {
		await show(interaction, read);
		return;
	}
	// The form shows emoji as :name:. What reads the same there is unchanged, even when the emoji has since
	// left the server or was added again
	const labels = read.map(label => vote.options.find(o => emojiToNames(o.label) === emojiToNames(label))?.label ?? label);
	const title = emojiToNames(values.title) === emojiToNames(vote.title) ? vote.title : values.title;
	const changed = maybeRenamed(vote, labels);
	if (changed.length > 0) {
		waiting.set(waitingKey(interaction, voteId), { title, labels });
		await show(interaction, keepVotesQuestion(voteId, changed));
		return;
	}
	await saveEdit(interaction, store, voteId, { title, labels }, false);
}

export async function handleManage(interaction: ComponentInteraction, store: VoteStore, voteId: string, action: string): Promise<void> {
	const vote = store[voteId];
	if (!await mayManage(interaction, vote)) {
		return;
	}
	switch (action) {
		case 'manage':
			await interaction.reply({ ...managePanel(voteId, vote), flags: MessageFlags.Ephemeral });
			return;
		case 'edit':
			await interaction.showModal(editForm(voteId, vote));
			return;
		case 'close':
		case 'open':
			vote.closed = action === 'close';
			saveVotes(store);
			log(`${interaction.user.username} ${vote.closed ? 'closed' : 'opened'} the vote ${vote.title}`);
			await interaction.update(managePanel(voteId, vote, vote.closed ? 'Voting closed.' : 'Voting open.'));
			await updateVotePost(interaction.client, voteId);
			return;
		case 'save-keep':
		case 'save-drop': {
			const edit = waiting.get(waitingKey(interaction, voteId));
			waiting.delete(waitingKey(interaction, voteId));
			if (!edit) {
				await interaction.update({ content: 'That edit was lost. Start it again.', components: [] });
				return;
			}
			await saveEdit(interaction, store, voteId, edit, action === 'save-keep');
			return;
		}
		default:
			log.warn(`Unknown vote action: ${interaction.customId}`);
			await interaction.reply({ content: 'That button is out of date.', flags: MessageFlags.Ephemeral });
	}
}

