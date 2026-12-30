import { MessageFlags } from 'discord.js';
import { isOfficer } from '../../core/officer.js';
import { isGameId } from '../../wow/games.js';
import { createFromForm, retryForm } from './form.js';
import type { AnyInteraction } from '../../core/interactions.js';
import { handleManage, saveFromForm } from './manage.js';
import { eventPrefix } from './post.js';
import { handleAnswer, isAnswer } from './signup.js';
import { loadEvents } from './store.js';

// Every button, menu and form of the sign-ups, sent on to the part it belongs to
export async function handleEventInteraction(interaction: AnyInteraction): Promise<void> {
	const [eventId, parsedAction, ...args] = interaction.customId.slice(eventPrefix.length).split(':');
	// A Bench button on a post drawn before Bench was dropped counts as Tentative
	const action = parsedAction === 'bench' ? 'tentative' : parsedAction;

	if (interaction.isModalSubmit()) {
		if (!isOfficer(interaction)) {
			await interaction.reply({ content: 'Only officers can create or edit events.', flags: MessageFlags.Ephemeral });
			return;
		}
		if (eventId === 'new' && isGameId(action) && (args[0] === 'raid' || args[0] === 'event')) {
			await createFromForm(interaction, action, args[0]);
		} else if (action === 'export-done') {
			// Submit on the export form only closes it
			await interaction.deferUpdate().catch(() => {});
		} else if (action === 'save') {
			await saveFromForm(interaction, eventId);
		}
		return;
	}

	if (eventId === 'draft' && action === 'retry') {
		await retryForm(interaction, args[0] === 'new' ? undefined : args[0]);
		return;
	}

	const store = loadEvents();
	const event = store[eventId];
	if (!event) {
		await interaction.reply({ content: 'This event no longer exists.', flags: MessageFlags.Ephemeral });
		return;
	}

	if (isAnswer(action)) {
		await handleAnswer(interaction, store, event, action, args);
	} else {
		await handleManage(interaction, store, event, action);
	}
}
