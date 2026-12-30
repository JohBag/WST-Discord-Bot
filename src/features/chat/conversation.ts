import getUsername from '../../core/get-username.js';
import { config } from '../../core/config.js';
import log from '../../core/log.js';
import type { Message } from 'discord.js';
import { describeMessage, findImages, quote, readFrame } from './describe.js';
import type { MessageParts } from './describe.js';
import { downloadImage } from './images.js';
import getChannelSettings from './channel-settings.js';
import { isPinged, isToBot } from './should-respond.js';
import type { ChatMessage } from '../../ai/conversation.js';
import type { ReplyReason } from './situation.js';

// The parts of a message the history filters look at, so saved conversations can be filtered the same way
export interface HistoryMessage {
	createdTimestamp: number;
	content: string;
}

export interface Conversation {
	messages: ChatMessage[];
	// When the newest message read was sent, so later ones can be told apart from those already seen
	seenUntil: number;
	// The Discord IDs of the messages, in the same order
	ids: string[];
	// Where the messages are that came since the bot last looked and could be meant for it: those that
	// ping or reply to it, and those that name it or were written where it answers without being named
	pinged: number[];
	overheard: number[];
}

// How much older than the message that set it off a message can be and still get an answer, so one
// missed long ago doesn't get a late one
const maxLateMs = 5 * 60 * 1000;

// What each recent reply had read, as the time of the newest message it saw, by message ID
const replies = new Map<string, number>();
const rememberedReplies = 200;

// The model looks at the newest few pictures; older ones are only mentioned
const maxImages = 3;

// A Discord message and what the model reads of it
interface ReadMessage {
	message: Message;
	id: string;
	createdTimestamp: number;
	content: string;
	images: string[];
}

// since is the newest message the bot has already dealt with, if it has seen any
export default async function getConversation(interaction: Message, reason: ReplyReason, since?: number): Promise<Conversation> {
	const fetched = await getMessages(interaction, config.chat.history.maxMessages);
	const seenUntil = fetched[0]?.createdTimestamp ?? interaction.createdTimestamp;
	const messages = placeReplies(filterHistory(fetched.map(readMessage), Date.now(), reason));

	if (messages.length === 0) {
		log('No messages remaining.');
	}

	const oldestFirst = [...messages].reverse();
	const isNew = (read: ReadMessage) => !isFromBot(read.message)
		&& interaction.createdTimestamp - read.createdTimestamp <= maxLateMs
		&& (since === undefined ? read.createdTimestamp >= interaction.createdTimestamp : read.createdTimestamp > since);
	const { reactChance } = getChannelSettings(interaction.channelId!);
	const candidates = oldestFirst.flatMap((read, i) => isNew(read) && isToBot(read.message, reactChance) ? [i] : []);
	return {
		messages: await formatConversation(messages),
		seenUntil,
		ids: oldestFirst.map(read => read.id),
		pinged: candidates.filter(i => isPinged(oldestFirst[i].message)),
		overheard: candidates.filter(i => !isPinged(oldestFirst[i].message)),
	};
}

function readMessage(message: Message): ReadMessage {
	const parts: MessageParts = {
		// Discord writes mentions and custom emoji as IDs (<@123>, <:xdd:456>), which mean nothing to the model
		text: message.cleanContent,
		stickers: message.stickers.size,
		attachments: message.attachments.map(attachment => ({ contentType: attachment.contentType, url: attachment.url, size: attachment.size })),
		embeds: [...message.embeds.map(embed => ({
			type: embed.data.type,
			title: embed.title,
			description: embed.description,
			imageUrl: embed.image?.proxyURL ?? embed.thumbnail?.proxyURL ?? embed.image?.url ?? embed.thumbnail?.url,
		})), ...readFrame(message.components.map(component => component.toJSON()))],
	};
	return {
		message,
		id: message.id,
		createdTimestamp: message.createdTimestamp,
		content: describeMessage(parts),
		// The model can't be shown pictures as its own
		images: isFromBot(message) ? [] : findImages(parts),
	};
}

export function rememberReply(messageIds: string[], seenUntil: number): void {
	for (const id of messageIds) {
		replies.set(id, seenUntil);
	}
	// Maps keep insertion order, so the oldest replies go first
	for (const id of replies.keys()) {
		if (replies.size <= rememberedReplies) {
			break;
		}
		replies.delete(id);
	}
}

// Takes messages newest first. A reply lands after messages sent while it was being written, which it
// never read, so the next reply would take those as answered. Moving each reply back to right after
// the newest message it had read shows them as still open.
export function placeReplies<T extends { id: string; createdTimestamp: number }>(messages: T[]): T[] {
	const placedAt = (message: T) => replies.get(message.id) ?? message.createdTimestamp;
	// A reply counts as newer than the message it follows. Sorting is stable, so a split reply keeps its order.
	return [...messages].sort((a, b) => placedAt(b) - placedAt(a) || Number(replies.has(b.id)) - Number(replies.has(a.id)));
}

async function getMessages(interaction: Message, messageLimit: number): Promise<Message[]> {
	const IdsToMessages = await interaction.channel.messages.fetch({ limit: messageLimit });
	return Array.from(IdsToMessages.values());
}

// Takes messages newest first and gives them oldest first
async function formatConversation(messages: ReadMessage[]): Promise<ChatMessage[]> {
	const shown = pickImages(messages, maxImages);
	const pauses = markPauses(messages.map(read => ({ createdTimestamp: read.createdTimestamp, fromBot: isFromBot(read.message) })).reverse()).reverse();
	const conversation = await Promise.all(
		messages.map(async (read, i): Promise<ChatMessage> => {
			const images = await Promise.all((shown.get(read.id) ?? []).map(downloadImage));
			return {
				author: await getUsername(read.message),
				content: read.content,
				fromBot: isFromBot(read.message),
				replyTo: await getReplyTo(read.message, messages),
				images: images.filter(image => image !== null),
				pauseBefore: pauses[i],
			};
		})
	);

	conversation.reverse();

	return conversation;
}

// Takes messages newest first and picks the pictures to show, newest first, by message ID
export function pickImages(messages: { id: string; images: string[] }[], limit: number): Map<string, string[]> {
	const picked = new Map<string, string[]>();
	let left = limit;
	for (const message of messages) {
		if (left <= 0) {
			break;
		}
		if (message.images.length > 0) {
			picked.set(message.id, message.images.slice(0, left));
			left -= message.images.length;
		}
	}
	return picked;
}

// What a message replies to, from the conversation when it's there and from Discord otherwise
async function getReplyTo(message: Message, conversation: ReadMessage[]): Promise<ChatMessage['replyTo']> {
	const id = message.reference?.messageId;
	if (!id || isFromBot(message)) {
		return undefined;
	}
	try {
		const original = conversation.find(read => read.id === id)?.message ?? await message.fetchReference();
		return {
			author: isFromBot(original) ? 'you' : await getUsername(original),
			content: quote(readMessage(original).content),
		};
	} catch {
		// Deleted, or in a channel the bot can't read
		return undefined;
	}
}

// Compare IDs rather than names, since server nicknames can differ from config.name
function isFromBot(message: Message): boolean {
	return message.author.id === message.client.user.id;
}

// Takes messages newest first and keeps the current conversation: the non-empty messages after the
// last reset marker, back to the first long pause. When someone asks for a reply it keeps at least a
// few if there are recent ones, while dropping in on its own only reads the conversation going on now.
export function filterHistory<T extends HistoryMessage>(messages: T[], now: number, reason: ReplyReason): T[] {
	messages = filterByDate(messages, now);
	messages = filterByResetMarker(messages);
	messages = filterEmpty(messages);
	return filterByPause(messages, reason === 'direct' ? config.chat.history.minMessages : 1);
}

// A busy thread is followed back to where it started, while a quiet channel still gives some context
function filterByPause<T extends HistoryMessage>(messages: T[], minMessages: number): T[] {
	for (let i = Math.max(minMessages, 1); i < messages.length; i++) {
		if (findPause(messages[i - 1], messages[i])) {
			return messages.slice(0, i);
		}
	}
	return messages;
}

// How long passed between a message and the one before it, when that's long enough to count as a pause
function findPause(message: { createdTimestamp: number }, before: { createdTimestamp: number } | undefined): number | undefined {
	const elapsed = before ? message.createdTimestamp - before.createdTimestamp : 0;
	return elapsed > config.chat.history.gapMinutes * 60 * 1000 ? elapsed : undefined;
}

// Takes messages oldest first and gives each one's pauseBefore. A pause is only marked before other
// people's messages, so when one ends with the bot's own message (a /log summary posted the next
// morning) it moves to the next message from someone else, timed from the last one before the pause.
export function markPauses(messages: { createdTimestamp: number; fromBot: boolean }[]): (number | undefined)[] {
	let lastOther: { createdTimestamp: number } | undefined;
	let carried = false;
	return messages.map((message, i) => {
		const pause = findPause(message, messages[i - 1]);
		if (message.fromBot) {
			carried ||= pause !== undefined;
			return undefined;
		}
		const marked = carried ? message.createdTimestamp - (lastOther ?? messages[0]).createdTimestamp : pause;
		lastOther = message;
		carried = false;
		return marked;
	});
}

function filterByDate<T extends HistoryMessage>(messages: T[], now: number): T[] {
	const ageLimit = config.chat.history.maxAgeDays * (1000 * 60 * 60 * 24);
	const tooOld = messages.findIndex(message => now - message.createdTimestamp > ageLimit);
	return tooOld === -1 ? messages : messages.slice(0, tooOld);
}

function filterByResetMarker<T extends HistoryMessage>(messages: T[]): T[] {
	const resetIndex = messages.findIndex((message) => message.content === config.chat.history.resetMarker);
	return resetIndex === -1 ? messages : messages.slice(0, resetIndex);
}

function filterEmpty<T extends HistoryMessage>(messages: T[]): T[] {
	return messages.filter((message) => message.content.trim() !== '');
}
