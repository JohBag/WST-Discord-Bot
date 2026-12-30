import type { ButtonInteraction, Client } from 'discord.js';
import type { FramedPost } from './frame.js';
import log from './log.js';
import { answerClickWithin, queueClick, queueEdit } from './post-queue.js';

// A post that changes as members click on it: a sign-up post or a vote
export interface LivePost {
	// Tells posts apart in the queue and the log, such as "event 1a2b"
	key: string;
	// Where the post is and what it should show now, read from what's saved. Undefined once it's gone
	latest: () => { channelId?: string; messageId?: string; content: FramedPost } | undefined;
}

// Edits the post as a message, in turn with every other redraw (post-queue.ts)
export function editPost(client: Client, post: LivePost): Promise<void> {
	return queueEdit(post.key, async () => {
		try {
			const now = post.latest();
			if (!now?.messageId || !now.channelId) {
				return;
			}
			const channel = await client.channels.fetch(now.channelId);
			if (channel?.isTextBased()) {
				await channel.messages.edit(now.messageId, now.content);
			}
		} catch (error) {
			log.error(`Failed to update the post for ${post.key}: ${error}`);
		}
	});
}

// A click on the post redraws it through its own reply, in turn with every other redraw, from the
// state saved when its turn comes. The answer is saved by then, so if the reply fails the post is
// edited as a message instead. The error isn't passed on: after an early answer, an error reply
// would replace the post itself
export async function redrawAfterClick(interaction: ButtonInteraction, post: LivePost): Promise<void> {
	// Discord's deadline counts from the click, not from when it reached the bot
	const elapsed = Math.max(0, Date.now() - interaction.createdTimestamp);
	try {
		await queueClick(post.key, {
			update: () => {
				const now = post.latest();
				return now ? interaction.update(now.content) : interaction.deferUpdate();
			},
			answer: () => interaction.deferUpdate(),
			redrawAnswered: async () => {
				const now = post.latest();
				if (now) {
					await interaction.editReply(now.content);
				}
			},
		}, Math.max(0, answerClickWithin - elapsed));
	} catch (error) {
		log.error(`Failed to redraw the post for ${post.key} through a click: ${error}`);
		await editPost(interaction.client, post);
	}
}
