import type { ButtonInteraction, Client } from 'discord.js';
import { editPost, redrawAfterClick } from '../../core/live-post.js';
import type { LivePost } from '../../core/live-post.js';
import { getMarkIcon, getSpecEmoji } from '../../wow/emoji.js';
import { syncCalendar } from './calendar.js';
import { buildPost } from './post.js';
import { loadEvents, saveEvents } from './store.js';
import type { RaidEvent } from './store.js';

// Sending a sign-up post and redrawing it

function render(event: RaidEvent) {
	return buildPost(event, { specEmoji: getSpecEmoji, markIcon: getMarkIcon });
}

function livePost(eventId: string): LivePost {
	return {
		key: `event ${eventId}`,
		latest: () => {
			const event = loadEvents()[eventId];
			return event ? { channelId: event.channelId, messageId: event.messageId, content: render(event) } : undefined;
		},
	};
}

export function updatePost(client: Client, eventId: string): Promise<void> {
	return editPost(client, livePost(eventId));
}

export function updatePostByClick(interaction: ButtonInteraction, eventId: string): Promise<void> {
	return redrawAfterClick(interaction, livePost(eventId));
}

// Sends an event's post, saves the event and adds its Events tab entry. Returns the post's link and,
// when the Events tab failed, a line saying so. Throws when the post couldn't be sent
export async function postEvent(client: Client, event: RaidEvent): Promise<{ url: string; problem?: string }> {
	const channel = await client.channels.fetch(event.channelId);
	if (!channel?.isSendable()) {
		throw new Error(`can't post in channel ${event.channelId}`);
	}
	const message = await channel.send(render(event));
	event.messageId = message.id;
	const store = loadEvents();
	store[event.id] = event;
	saveEvents(store);
	const problem = await syncCalendar(client, event);
	return { url: message.url, problem };
}
