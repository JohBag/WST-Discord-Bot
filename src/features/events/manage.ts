import { AttachmentBuilder, ButtonStyle, LabelBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import type { ModalSubmitInteraction } from 'discord.js';
import { row } from '../../core/components.js';
import log from '../../core/log.js';
import { isOfficer } from '../../core/officer.js';
import { formatWhen, parseWhen } from '../../core/when.js';
import { syncCalendar } from './calendar.js';
import { exportText, rosterSize } from './export.js';
import { buildEventModal, draftKey, drafts, formValues, rejected } from './form.js';
import { show } from '../../core/interactions.js';
import type { AnyInteraction, ComponentInteraction } from '../../core/interactions.js';
import { button, eventPrefix } from './post.js';
import { updatePost } from './post-updates.js';
import { clearStaleReminders, reminderLead } from './reminders.js';
import { applyToLaterWeeks, isRepeating, loadSeries, saveSeries } from './series.js';
import { loadEvents, saveEvents } from './store.js';
import type { EventStore, RaidEvent } from './store.js';

// The officers' Manage panel: edit, close, export, reminder, repeat and cancel

// Keeps the Events tab entry in step after an officer's change, and tells them if that failed
async function syncAndReport(interaction: AnyInteraction, event: RaidEvent): Promise<void> {
	const problem = await syncCalendar(interaction.client, event);
	if (problem) {
		await interaction.followUp({ content: problem, flags: MessageFlags.Ephemeral }).catch(() => {});
	}
}

function managePanel(event: RaidEvent, notice?: string) {
	const start = Math.floor(event.start / 1000);
	const lines = [notice, `**${event.title}**`, `<t:${start}:F>`].filter(Boolean);
	if (event.cancelled) {
		return { content: [...lines, 'Cancelled.'].join('\n'), embeds: [], components: [] };
	}
	const buttons = [
		button(`${event.id}:edit`, 'Edit', ButtonStyle.Primary),
		event.closed ? button(`${event.id}:reopen`, 'Open sign-ups') : button(`${event.id}:close`, 'Close sign-ups'),
	];
	// Raids only: an event has no characters to invite
	if (event.kind === 'raid') {
		buttons.push(button(`${event.id}:export`, 'Export'));
	}
	buttons.push(button(`${event.id}:cancel`, 'Cancel event', ButtonStyle.Danger));
	// A second row, since a row holds five
	const more = [event.noReminder
		? button(`${event.id}:reminder-on`, 'Turn reminder on')
		: button(`${event.id}:reminder-off`, 'Turn reminder off')];
	lines.push(event.noReminder ? 'Reminder: off' : `Reminder: ${reminderLead()} before`);
	if (isRepeating(event)) {
		lines.push('Repeats every week.');
		more.push(button(`${event.id}:stop-repeat`, 'Stop repeating'));
	}
	return { content: lines.join('\n'), embeds: [], components: [row(...buttons), row(...more)] };
}

// A text box holds 4000 characters. A full 40-player raid takes about 3000
const maxCopyBox = 4000;

// The export in a form, to copy. The form's own Submit just closes it
export function buildExportModal(event: RaidEvent, text: string): ModalBuilder {
	const box = new TextInputBuilder()
		.setCustomId('export')
		.setStyle(TextInputStyle.Paragraph)
		.setValue(text)
		.setRequired(false);
	const retail = event.game === 'retail';
	return new ModalBuilder()
		.setCustomId(`${eventPrefix}${event.id}:export-done`)
		.setTitle(retail ? 'Export for Raid-Helper Helper' : 'Names to invite')
		.addLabelComponents(new LabelBuilder()
			.setLabel(`${rosterSize(event)} to invite`)
			.setDescription(retail ? 'Ctrl+A, Ctrl+C, then paste into /rhh in game' : 'Ctrl+A, Ctrl+C, then invite them in game')
			.setTextInputComponent(box));
}

function confirmCancel(event: RaidEvent) {
	return {
		content: `Cancel **${event.title}**? The post stays, marked cancelled, without buttons.`,
		embeds: [],
		components: [row(
			button(`${event.id}:cancel-yes`, 'Cancel event', ButtonStyle.Danger),
			button(`${event.id}:manage-back`, 'Keep it'),
		)],
	};
}

export async function saveFromForm(interaction: ModalSubmitInteraction, eventId: string): Promise<void> {
	const store = loadEvents();
	const event = store[eventId];
	if (!event || event.cancelled) {
		await show(interaction, { content: event ? 'This event was cancelled.' : 'This event no longer exists.', components: [] });
		return;
	}
	const values = formValues(interaction);
	// An unchanged start is kept even when it has passed, so a started raid can still be edited
	let start = event.start;
	if (values.when.trim() !== formatWhen(event.start)) {
		const parsed = parseWhen(values.when);
		if (typeof parsed !== 'number') {
			drafts.set(draftKey(interaction.user.id, event.id), { game: event.game, kind: event.kind, editId: event.id, values });
			await show(interaction, rejected(parsed.error, event.id));
			return;
		}
		start = parsed;
	}
	// The same start written another way changes nothing
	if (start !== event.start) {
		// A new start gets its own reminder, and the old one is deleted
		event.reminded = false;
		// Moved to later: sign-ups closed by the start open again, ones an officer closed stay closed
		event.autoClosed = false;
		if (event.closedBy === 'start') {
			event.closed = false;
			event.closedBy = undefined;
		}
	}
	const oldStart = event.start;
	event.title = values.title;
	event.description = values.description;
	event.start = start;
	let later: RaidEvent[] = [];
	if (values.allWeeks && event.seriesId) {
		const all = loadSeries();
		later = applyToLaterWeeks(store, event, oldStart, all[event.seriesId]);
		saveSeries(all);
	}
	drafts.delete(draftKey(interaction.user.id, event.id));
	saveEvents(store);
	log(`${interaction.user.username} edited ${event.title}${values.allWeeks ? ' and its later weeks' : ''}`);
	await show(interaction, managePanel(event, values.allWeeks ? 'Saved for this and later weeks.' : 'Saved.'));
	await clearStaleReminders(interaction.client);
	await updatePost(interaction.client, event.id);
	await syncAndReport(interaction, event);
	let laterProblem: string | undefined;
	for (const other of later) {
		await updatePost(interaction.client, other.id);
		laterProblem ??= await syncCalendar(interaction.client, other);
	}
	if (laterProblem) {
		await interaction.followUp({ content: `Later weeks: ${laterProblem}`, flags: MessageFlags.Ephemeral }).catch(() => {});
	}
}

export async function handleManage(interaction: ComponentInteraction, store: EventStore, event: RaidEvent, action: string): Promise<void> {
	if (!isOfficer(interaction)) {
		await interaction.reply({ content: 'Only officers can manage events.', flags: MessageFlags.Ephemeral });
		return;
	}
	if (event.cancelled && action !== 'manage') {
		await interaction.update(managePanel(event));
		return;
	}
	switch (action) {
		case 'manage':
			await interaction.reply({ ...managePanel(event), flags: MessageFlags.Ephemeral });
			return;
		case 'manage-back':
			await interaction.update(managePanel(event));
			return;
		case 'export': {
			if (rosterSize(event) === 0) {
				await interaction.update(managePanel(event, 'Nobody is signed up yet.'));
				return;
			}
			const text = exportText(event);
			if (text.length > maxCopyBox) {
				// Too long for the box: a file to open and copy from instead
				const retail = event.game === 'retail';
				const file = new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: retail ? 'raid.json' : 'raid.txt' });
				await interaction.reply({
					content: retail ? 'Open the file, copy everything and paste it into /rhh in game.' : 'Open the file for the names to invite.',
					files: [file],
					flags: MessageFlags.Ephemeral,
				});
				return;
			}
			await interaction.showModal(buildExportModal(event, text));
			return;
		}
		case 'edit':
			await interaction.showModal(buildEventModal(event.game, event.kind, { existing: event, repeating: isRepeating(event) }));
			return;
		case 'close':
		case 'reopen':
			event.closed = action === 'close';
			event.closedBy = event.closed ? 'officer' : undefined;
			saveEvents(store);
			log(`${interaction.user.username} ${action === 'close' ? 'closed' : 'opened'} sign-ups for ${event.title}`);
			await interaction.update(managePanel(event, action === 'close' ? 'Sign-ups closed.' : 'Sign-ups open.'));
			await updatePost(interaction.client, event.id);
			return;
		case 'cancel':
			await interaction.update(confirmCancel(event));
			return;
		case 'reminder-on':
		case 'reminder-off': {
			const off = action === 'reminder-off';
			// On a repeating raid it goes for every week still to come, and the weeks not posted yet
			const now = Date.now();
			for (const other of Object.values(store)) {
				if (other.id === event.id || (event.seriesId && other.seriesId === event.seriesId && other.start > now)) {
					if (off) {
						other.noReminder = true;
					} else {
						delete other.noReminder;
					}
				}
			}
			saveEvents(store);
			const all = loadSeries();
			if (event.seriesId && all[event.seriesId]) {
				if (off) {
					all[event.seriesId].noReminder = true;
				} else {
					delete all[event.seriesId].noReminder;
				}
				saveSeries(all);
			}
			log(`${interaction.user.username} turned the reminder ${off ? 'off' : 'on'} for ${event.title}`);
			await interaction.update(managePanel(event, off ? 'Reminder off.' : 'Reminder on.'));
			return;
		}
		case 'stop-repeat':
			await interaction.update({
				content: `Stop **${event.title}** repeating? No more weeks are posted. Posts already up stay.`,
				embeds: [],
				components: [row(
					button(`${event.id}:stop-repeat-yes`, 'Stop repeating', ButtonStyle.Danger),
					button(`${event.id}:manage-back`, 'Keep it'),
				)],
			});
			return;
		case 'stop-repeat-yes': {
			const all = loadSeries();
			if (event.seriesId && all[event.seriesId]) {
				all[event.seriesId].active = false;
				saveSeries(all);
				log(`${interaction.user.username} stopped ${event.title} repeating`);
			}
			await interaction.update(managePanel(event, 'No more weeks will be posted. Posts already up stay.'));
			return;
		}
		case 'cancel-yes':
			event.cancelled = true;
			saveEvents(store);
			log(`${interaction.user.username} cancelled ${event.title}`);
			await interaction.update(managePanel(event));
			await clearStaleReminders(interaction.client);
			await updatePost(interaction.client, event.id);
			await syncAndReport(interaction, event);
			return;
		default:
			log.warn(`Unknown event action: ${interaction.customId}`);
			await interaction.reply({ content: 'That button is out of date.', flags: MessageFlags.Ephemeral });
	}
}
