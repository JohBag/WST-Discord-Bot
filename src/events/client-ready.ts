import log from '../core/log.js';
import { config } from '../core/config.js';
import { startAutoPost } from '../features/warcraft-logs/auto-post.js';
import { syncEmoji } from '../wow/emoji.js';
import { startEventTimer } from '../features/events/timer.js';
import { startReminderTimer } from '../features/reminders/deliver.js';
import { startWeeklyWord } from '../features/weekly-word/game.js';
import type { Client } from 'discord.js';
import type { BotEvent } from '../types.js';

export default {
	name: 'clientReady',
	once: true,
	async execute(client: Client) {
		log('Ready!');

		// The icons sync in the background, so a slow first upload doesn't hold up the timers
		const iconsReady = syncEmoji(client);
		if (config.warcraftLogs.autoPost) {
			startAutoPost(client, iconsReady);
		}
		startEventTimer(client, iconsReady);
		startReminderTimer(client);
		startWeeklyWord(client);
	},
} satisfies BotEvent;
