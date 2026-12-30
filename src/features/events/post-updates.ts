import type { ButtonInteraction, Client } from 'discord.js';
import log from '../../core/log.js';
import { getMarkIcon, getSpecEmoji } from '../../wow/emoji.js';
import { syncCalendar } from './calendar.js';
import { buildPost } from './post.js';
import { answerClickWithin, queueClick, queueEdit } from './post-queue.js';
import { loadEvents, saveEvents } from './store.js';
import type { RaidEvent } from './store.js';

// Sending a sign-up post and redrawing it

function render(event: RaidEvent) {
	return buildPost(event, { specEmoji: getSpecEmoji, markIcon: getMarkIcon });
}

// Edits the post as a message, in turn with every other redraw (post-queue.ts)
export function updatePost(client: Client, eventId: string): Promise<void> {
	return queueEdit(eventId, async () => {
		try {
			const event = loadEvents()[eventId];
			if (!event?.messageId) {
				return;
			}
			const channel = await client.channels.fetch(event.channelId);
			if (channel?.isTextBased()) {
				await channel.messages.edit(event.messageId, render(event));
			}
		} catch (error) {
			log.error(`Failed to update the post for event ${eventId}: ${error}`);
		}
	});
}

// A click on the post redraws it through its own reply, in turn with every other redraw, from the
// state saved when its turn comes. The answer is saved by then, so if the reply fails the post is
// edited as a message instead. The error isn't passed on: after an early answer, an error reply
// would replace the post itself
export async function redrawAfterClick(interaction: ButtonInteraction, eventId: string): Promise<void> {
	const latest = () => {
		const event = loadEvents()[eventId];
		return event ? render(event) : undefined;
	};
	// Discord's deadline counts from the click, not from when it reached the bot
	const elapsed = Math.max(0, Date.now() - interaction.createdTimestamp);
	try {
		await queueClick(eventId, {
			update: () => {
				const post = latest();
				return post ? interaction.update(post) : interaction.deferUpdate();
			},
			answer: () => interaction.deferUpdate(),
			redrawAnswered: async () => {
				const post = latest();
				if (post) {
					await interaction.editReply(post);
				}
			},
		}, Math.max(0, answerClickWithin - elapsed));
	} catch (error) {
		log.error(`Failed to redraw the post for event ${eventId} through a click: ${error}`);
		await updatePost(interaction.client, eventId);
	}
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
