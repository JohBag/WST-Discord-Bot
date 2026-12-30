import log from '../core/log.js';
import { loadVotes, saveVotes } from '../features/votes/store.js';
import type { Message, PartialMessage } from 'discord.js';
import type { BotEvent } from '../types.js';

export default {
	name: 'messageDelete',
	async execute(message: Message | PartialMessage) {
		// A vote goes with its post
		const votes = loadVotes();
		if (message.id in votes) {
			delete votes[message.id];
			saveVotes(votes);
			log('Deleted vote: ' + message.id);
		}
	},
} satisfies BotEvent;
