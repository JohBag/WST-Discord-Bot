import { ButtonStyle, LabelBuilder, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import type { ChatInputCommandInteraction, Guild, ModalSubmitInteraction } from 'discord.js';
import { row } from '../../core/components.js';
import { displayNameOf } from '../../core/interactions.js';
import type { ComponentInteraction } from '../../core/interactions.js';
import log from '../../core/log.js';
import { channelToPostIn } from '../../core/posting.js';
import UserError from '../../core/user-error.js';
import { voteButton, voteMessage, votePrefix } from './post.js';
import { createVote, loadVotes, maxOptionLength, maxOptions, maxTitleLength, parseOptions } from './store.js';
import type { Vote } from './store.js';

// The form for starting and editing a vote, and starting one. Saving an edit is in manage.ts

export interface VoteFormValues {
	title: string;
	options: string;
	// Only when starting: fixed from then on, so hidden names stay hidden
	multiple: boolean;
	hidden: boolean;
}

// The last turned-down form per member, one for starting and one per vote edited, so Try again opens
// it filled in
const drafts = new Map<string, VoteFormValues>();
const newVote = 'new';
const draftKey = (userId: string, voteId: string) => `${userId}:${voteId}`;

// A form can't show custom emoji, so they're written :name: there
export function emojiToNames(text: string): string {
	return text.replace(/<a?:(\w+):\d+>/g, ':$1:');
}

export function namesToEmoji(text: string, guild: Pick<Guild, 'emojis'> | null): string {
	return text.replace(/<a?:\w+:\d+>|:(\w+):/g, (written, name) => (name && guild?.emojis.cache.find(e => e.name === name)?.toString()) || written);
}

export function buildVoteForm(voteId: string = newVote, filled?: VoteFormValues): ModalBuilder {
	const editing = voteId !== newVote;
	const title = new TextInputBuilder().setCustomId('title').setStyle(TextInputStyle.Short).setMaxLength(maxTitleLength).setRequired(true);
	const options = new TextInputBuilder().setCustomId('options').setStyle(TextInputStyle.Paragraph).setMaxLength(maxOptions * (maxOptionLength + 40)).setRequired(true);
	if (filled?.title) {
		title.setValue(emojiToNames(filled.title));
	}
	if (filled?.options) {
		options.setValue(filled.options);
	}
	const fields = [
		new LabelBuilder().setLabel('Title').setTextInputComponent(title),
		new LabelBuilder().setLabel('Options')
			.setDescription(`One per line, up to ${maxOptions}${editing ? '. Removing an option removes its votes' : ''}`)
			.setTextInputComponent(options),
	];
	if (!editing) {
		fields.push(
			new LabelBuilder().setLabel('Members can pick').setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId('picks').addOptions(
				{ label: 'As many as they like', value: 'many', default: filled?.multiple ?? true },
				{ label: 'One', value: 'one', default: !(filled?.multiple ?? true) },
			)),
			new LabelBuilder().setLabel('Names').setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId('names').addOptions(
				{ label: 'Show who voted', value: 'shown', default: !filled?.hidden },
				{ label: 'Hide names', value: 'hidden', default: !!filled?.hidden },
			)),
		);
	}
	return new ModalBuilder()
		.setCustomId(editing ? `${votePrefix}${voteId}:save` : `${votePrefix}${newVote}:create`)
		.setTitle(editing ? 'Edit vote' : 'New vote')
		.addLabelComponents(...fields);
}

export function editForm(voteId: string, vote: Vote): ModalBuilder {
	return buildVoteForm(voteId, {
		title: emojiToNames(vote.title),
		options: vote.options.map(o => emojiToNames(o.label)).join('\n'),
		multiple: vote.multiple,
		hidden: vote.hidden,
	});
}

export function formValues(interaction: ModalSubmitInteraction): VoteFormValues {
	const choice = (id: string) => interaction.fields.fields.has(id) ? interaction.fields.getStringSelectValues(id)[0] : undefined;
	const typed = interaction.fields.getTextInputValue('title').trim();
	const title = namesToEmoji(typed, interaction.guild);
	return {
		title: title.length <= maxTitleLength ? title : typed,
		options: interaction.fields.getTextInputValue('options'),
		multiple: choice('picks') !== 'one',
		hidden: choice('names') === 'hidden',
	};
}

// The options in the form, or a message saying what's wrong, which keeps the form for Try again
export function readOptions(interaction: ModalSubmitInteraction, values: VoteFormValues, voteId?: string): string[] | ReturnType<typeof turnDown> {
	if (!values.title) {
		return turnDown(interaction, values, 'A vote needs a title.', voteId);
	}
	const labels = parseOptions(namesToEmoji(values.options, interaction.guild).split('\n'));
	return 'error' in labels ? turnDown(interaction, values, labels.error, voteId) : labels;
}

function turnDown(interaction: ModalSubmitInteraction, values: VoteFormValues, content: string, voteId = newVote) {
	drafts.set(draftKey(interaction.user.id, voteId), values);
	return { content, components: [row(voteButton(voteId, 'retry', 'Try again', ButtonStyle.Primary))] };
}

// Try again on a turned-down form
export async function retryForm(interaction: ComponentInteraction, voteId: string): Promise<void> {
	const draft = drafts.get(draftKey(interaction.user.id, voteId));
	if (!draft || (voteId !== newVote && !loadVotes()[voteId])) {
		await interaction.update({ content: 'That form was lost. Start it again.', components: [] });
		return;
	}
	await interaction.showModal(buildVoteForm(voteId, draft));
}

// /vote: opens the form
export async function openVoteForm(interaction: ChatInputCommandInteraction): Promise<void> {
	await interaction.showModal(buildVoteForm());
}

export async function createFromForm(interaction: ModalSubmitInteraction): Promise<void> {
	// Answered first: posting can take longer than Discord waits for an answer. From a Try again
	// message, that message is the one updated
	if (interaction.isFromMessage()) {
		await interaction.deferUpdate();
	} else {
		await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	}
	const values = formValues(interaction);
	const labels = readOptions(interaction, values);
	if (!Array.isArray(labels)) {
		await interaction.editReply(labels);
		return;
	}
	const { title, multiple, hidden } = values;
	const vote = createVote({ title, multiple, hidden, creatorId: interaction.user.id, creatorName: displayNameOf(interaction) }, labels);
	try {
		const channel = await channelToPostIn(interaction.client, interaction.channelId!);
		const [sent] = await voteMessage(vote).send(channel);
		drafts.delete(draftKey(interaction.user.id, newVote));
		log(`${interaction.user.username} started the vote ${title}`);
		await interaction.editReply({ content: `Posted: ${sent.url}`, components: [] });
	} catch (error) {
		if (!(error instanceof UserError)) {
			log.error(`Failed to post the vote ${title}: ${error}`);
		}
		await interaction.editReply(turnDown(interaction, values, error instanceof UserError ? error.message : 'Posting in this channel failed.'));
	}
}
