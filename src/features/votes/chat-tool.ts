import Message from '../../core/message.js';
import type { Asker } from '../reminders/chat-tools.js';
import { pickAsker } from '../reminders/chat-tools.js';
import { voteMessage } from './post.js';
import { createVote, maxTitleLength, parseOptions } from './store.js';

// Starting a vote when a member asks for one in chat. It's theirs to manage, as if they had used /vote

export function voteFromChat(args: Record<string, any>, askers: Asker[]): Message {
	const title = String(args.title ?? '').trim().slice(0, maxTitleLength);
	// A model may still write the list as one line
	const written = Array.isArray(args.options) ? args.options.map(String) : String(args.options ?? '').split(/[,\n]/);
	const labels = parseOptions(written.map(option => option.replace(/\s*\n\s*/g, ' ')));
	if (!title || 'error' in labels) {
		return new Message().setText(!title || !('error' in labels) ? 'What should the vote be about?' : labels.error);
	}
	// A name that matches nobody when several wrote: it's nobody's, so only officers can manage it
	const asker = pickAsker(askers, args.asker) ?? (new Set(askers.map(a => a.userId)).size === 1 ? askers[0] : undefined);
	return voteMessage(createVote({
		title,
		multiple: args.one_pick !== true,
		hidden: args.hide_names === true,
		creatorId: asker?.userId,
		creatorName: asker?.displayName,
	}, labels));
}
