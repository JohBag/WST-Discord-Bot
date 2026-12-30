import { ButtonStyle, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import type { ChatInputCommandInteraction, ModalSubmitInteraction } from 'discord.js';
import { row } from '../../core/components.js';
import log from '../../core/log.js';
import { isOfficer } from '../../core/officer.js';
import { formatWhen, parseWhen } from '../../core/when.js';
import { gameName, isGameId } from '../../wow/games.js';
import type { GameId } from '../../wow/games.js';
import { button, displayNameOf } from './interactions.js';
import type { ComponentInteraction } from './interactions.js';
import { eventPrefix } from './post.js';
import { postEvent } from './post-updates.js';
import { reminderLead } from './reminders.js';
import { createSeries, isRepeating, loadSeries, saveSeries } from './series.js';
import { createEvent, loadEvents } from './store.js';
import type { EventKind, RaidEvent } from './store.js';

// The form for creating and editing, and posting a new event. Saving an edit is in manage.ts

export interface EventFormValues {
	title: string;
	when: string;
	description: string;
	// Only when creating: post it again every week, and whether to remind
	weekly?: boolean;
	noReminder?: boolean;
	// Only when editing a week of a repeating raid: also change the later weeks
	allWeeks?: boolean;
}

// The last turned-down event form per officer, one for creating and one per event edited, so Try
// again opens the right form filled in
export const drafts = new Map<string, { game: GameId; kind: EventKind; editId?: string; values: EventFormValues }>();
export const draftKey = (userId: string, editId?: string) => `${userId}:${editId ?? 'new'}`;

// repeating: editing a week of a repeating raid, which can also change the later weeks
export function buildEventModal(game: GameId, kind: EventKind, { existing, values, repeating }: { existing?: RaidEvent; values?: EventFormValues; repeating?: boolean } = {}): ModalBuilder {
	const filled: Partial<EventFormValues> = values ?? (existing
		? {
			title: existing.title,
			when: formatWhen(existing.start),
			description: existing.description,
		}
		: {});
	const title = new TextInputBuilder().setCustomId('title').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true);
	const when = new TextInputBuilder().setCustomId('when').setStyle(TextInputStyle.Short).setMaxLength(40).setRequired(true)
		.setPlaceholder('Wed 19:30 or 26/11 19:30');
	const description = new TextInputBuilder().setCustomId('description').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(false);
	if (filled.title) {
		title.setValue(filled.title);
	}
	if (filled.when) {
		when.setValue(filled.when);
	}
	if (filled.description) {
		description.setValue(filled.description);
	}

	const fields = [
		new LabelBuilder().setLabel('Title').setTextInputComponent(title),
		new LabelBuilder().setLabel('Start').setDescription('Server time (Central European)').setTextInputComponent(when),
	];
	// An edit changes that one post. A repeating series is set up when creating, and stopped in Manage.
	// Above the description, which can be tall enough to push it out of sight
	if (!existing) {
		fields.push(new LabelBuilder().setLabel('Repeat').setStringSelectMenuComponent(new StringSelectMenuBuilder()
			.setCustomId('repeat')
			.addOptions(
				{ label: "Doesn't repeat", value: 'once', default: !filled.weekly },
				{ label: 'Every week', description: "Each week's post goes up a week before it starts", value: 'weekly', default: !!filled.weekly },
			)));
	}
	if (existing && repeating) {
		fields.push(new LabelBuilder().setLabel('Apply to').setStringSelectMenuComponent(new StringSelectMenuBuilder()
			.setCustomId('apply-to')
			.addOptions(
				{ label: 'This event', value: 'this', default: !filled.allWeeks },
				{ label: 'This and repeating events', value: 'all', default: !!filled.allWeeks },
			)));
	}
	// Switched later in Manage
	if (!existing) {
		fields.push(new LabelBuilder().setLabel('Reminder').setStringSelectMenuComponent(new StringSelectMenuBuilder()
			.setCustomId('reminder')
			.addOptions(
				{ label: `Ping ${reminderLead()} before`, description: 'Everyone signed up, Late or Tentative', value: 'on', default: !filled.noReminder },
				{ label: 'No reminder', value: 'off', default: !!filled.noReminder },
			)));
	}
	fields.push(new LabelBuilder().setLabel('Description').setTextInputComponent(description));
	return new ModalBuilder()
		.setCustomId(existing ? `${eventPrefix}${existing.id}:save` : `${eventPrefix}new:${game}:${kind}`)
		.setTitle(existing ? `Edit ${existing.title}`.slice(0, 45) : `New ${gameName(game)} ${kind}`)
		.addLabelComponents(...fields);
}

export function formValues(interaction: ModalSubmitInteraction): EventFormValues {
	const repeat = interaction.fields.fields.has('repeat') ? interaction.fields.getStringSelectValues('repeat')[0] : undefined;
	return {
		title: interaction.fields.getTextInputValue('title').trim(),
		when: interaction.fields.getTextInputValue('when'),
		description: interaction.fields.getTextInputValue('description').trim(),
		weekly: repeat === 'weekly',
		noReminder: interaction.fields.fields.has('reminder') && interaction.fields.getStringSelectValues('reminder')[0] === 'off',
		allWeeks: interaction.fields.fields.has('apply-to') && interaction.fields.getStringSelectValues('apply-to')[0] === 'all',
	};
}

// /event create: officers only, opens the form
export async function openCreateForm(interaction: ChatInputCommandInteraction): Promise<void> {
	const game = interaction.options.getString('game', true);
	const kind = (interaction.options.getString('type') ?? 'raid') as EventKind;
	if (!isOfficer(interaction)) {
		await interaction.reply({ content: 'Only officers can create events.', flags: MessageFlags.Ephemeral });
		return;
	}
	if (!isGameId(game)) {
		return;
	}
	await interaction.showModal(buildEventModal(game, kind));
}

export function rejected(notice: string, editId?: string) {
	return {
		content: notice,
		embeds: [],
		components: [row(button(`draft:retry:${editId ?? 'new'}`, 'Try again', ButtonStyle.Primary))],
	};
}

export async function createFromForm(interaction: ModalSubmitInteraction, game: GameId, kind: EventKind): Promise<void> {
	// Answered first: posting can take longer than Discord waits for an answer. From a Try again
	// message, that message is the one updated
	if (interaction.isFromMessage()) {
		await interaction.deferUpdate();
	} else {
		await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	}
	const values = formValues(interaction);
	const start = parseWhen(values.when);
	if (typeof start !== 'number') {
		drafts.set(draftKey(interaction.user.id), { game, kind, values });
		await interaction.editReply(rejected(start.error));
		return;
	}
	// The post goes where the command was used (decided 2026-11-16)
	const channelId = interaction.channelId!;
	const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
	const where = 'this channel';
	const me = interaction.client.user;
	const canPost = !!channel && channel.isTextBased() && 'send' in channel && (!('permissionsFor' in channel)
		|| !!channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]));
	if (!canPost) {
		drafts.set(draftKey(interaction.user.id), { game, kind, values });
		await interaction.editReply(rejected(`I can't post in ${where}. I need to see it, send messages and embed links there.`));
		return;
	}
	const event = createEvent({
		game,
		kind,
		title: values.title,
		description: values.description,
		start,
		leaderId: interaction.user.id,
		leaderName: displayNameOf(interaction),
		channelId,
		guildId: interaction.guildId ?? undefined,
	});
	if (values.noReminder) {
		event.noReminder = true;
	}
	if (values.weekly) {
		const series = createSeries(event);
		event.seriesId = series.id;
		const all = loadSeries();
		all[series.id] = series;
		saveSeries(all);
	}
	let posted;
	try {
		posted = await postEvent(interaction.client, event);
	} catch (error) {
		log.error(`Failed to post ${event.title}: ${error}`);
		if (event.seriesId) {
			const all = loadSeries();
			delete all[event.seriesId];
			saveSeries(all);
		}
		drafts.set(draftKey(interaction.user.id), { game, kind, values });
		await interaction.editReply(rejected(`Posting in ${where} failed.`));
		return;
	}
	drafts.delete(draftKey(interaction.user.id));
	log(`${interaction.user.username} created ${gameName(game)} ${kind} ${event.title}${values.weekly ? ', every week' : ''}`);
	const lines = [`Posted: ${posted.url}`, values.weekly ? "Next week's goes up a week before it starts." : undefined, posted.problem];
	await interaction.editReply({ content: lines.filter(Boolean).join('\n'), components: [] });
}

// Try again on a turned-down form: opens it as it was filled in
export async function retryForm(interaction: ComponentInteraction, editId?: string): Promise<void> {
	const draft = drafts.get(draftKey(interaction.user.id, editId));
	const existing = draft?.editId ? loadEvents()[draft.editId] : undefined;
	if (!draft || (draft.editId && !existing)) {
		await interaction.update({ content: 'That form was lost. Start it again.', components: [] });
		return;
	}
	const repeating = !!existing && isRepeating(existing);
	await interaction.showModal(buildEventModal(draft.game, draft.kind, { existing, values: draft.values, repeating }));
}
