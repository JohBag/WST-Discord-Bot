import { config } from '../../core/config.js';
import log from '../../core/log.js';
import getConversation, { rememberReply } from './conversation.js';
import shouldRespond, { isPinged } from './should-respond.js';
import { pickDirected } from './directed.js';
import getChannelSettings from './channel-settings.js';
import { buildSystemPrompt, sharedChannelNote } from './situation.js';
import type { ReplyReason } from './situation.js';
import { findMaker, makerNote, tagMaker } from './maker.js';
import { ReplyQueue } from './reply-queue.js';
import { isAnyoneTyping } from './typing.js';
import { generateReply } from '../../ai/chat.js';
import { generateImage } from '../../ai/gemini.js';
import { createVote } from '../votes/votes.js';
import { askersFor, reminderTools } from '../reminders/chat-tools.js';
import type { Asker } from '../reminders/chat-tools.js';
import { askAboutWord, gameNote, isPlayedIn, looksLikeAnswer } from '../weekly-word/game.js';
import { reminderTools as reminderToolNames, selectTools, wordTool } from '../../ai/tools.js';
import Message from '../../core/message.js';
import { lines as gameLines } from '../weekly-word/text.js';
import type { Message as DiscordMessage, ChatInputCommandInteraction, SendableChannels } from 'discord.js';

type Trigger = DiscordMessage | ChatInputCommandInteraction;

// Discord shows "is typing" for about 10 seconds per request
const typingRefreshMs = 8000;

const queue = new ReplyQueue<Trigger>(reply, isAnyoneTyping);

export default async function respond(trigger: Trigger): Promise<void> {
	const settings = getChannelSettings(trigger.channelId!);
	const reason = shouldRespond(trigger, settings.reactChance);
	if (!reason) {
		return;
	}
	// Someone asked, so a reply is coming either way. Otherwise typing shows once it starts
	if (reason === 'direct' && (!('author' in trigger) || isPinged(trigger))) {
		(trigger.channel as SendableChannels).sendTyping().catch(() => {});
	}
	if (!('author' in trigger)) {
		askedFor.add(trigger.channelId!);
	}
	await queue.add(trigger.channelId!, trigger, reason);
}

// Channels where someone used /reply that hasn't been answered yet. Kept apart from the queue, where a
// later message can take its place
const askedFor = new Set<string>();

// The newest message dealt with in each channel, answered or left alone. A failed reply doesn't count
const seen = new Map<string, number>();

// Writes one reply, unless nothing new was meant for the bot. Returns when the newest message it saw was sent
async function reply(trigger: Trigger, reason: ReplyReason): Promise<number> {
	const channel = trigger.channel as SendableChannels;
	const channelId = trigger.channelId!;
	const read = await getConversation(trigger as DiscordMessage, reason, seen.get(channelId));
	const { messages: conversation, seenUntil } = read;
	if (conversation.length === 0) {
		seen.set(channelId, seenUntil);
		return seenUntil;
	}
	// Asked just before the deadline still counts
	const playing = reason === 'direct' && isPlayedIn(channelId, trigger.createdTimestamp);
	// Read together with that: a new word can start while he's still working on this reply
	const note = reason === 'direct' ? gameNote(channelId, trigger.createdTimestamp) : '';
	// Asked for with /reply, he answers whatever was said
	const isAskedFor = askedFor.delete(channelId);
	const picked = reason === 'direct' && !isAskedFor ? [...read.pinged, ...await pickDirected(read.messages, read.overheard, playing)].sort((a, b) => a - b) : undefined;
	if (picked?.length === 0) {
		seen.set(channelId, seenUntil);
		log('Not responding: nothing new was meant for the bot');
		return seenUntil;
	}

	const stopTyping = showTyping(channel);
	try {
		const model = config.models.text;
		const webSearch = config.chat.webSearch;
		const situation = picked ? sharedChannelNote(picked.map(i => conversation[i])) : undefined;
		const maker = await findMaker(trigger.guild);
		const systemPrompt = [buildSystemPrompt(config.prompt, reason, webSearch, Date.now(), situation), maker ? makerNote(maker, reason) : '', note].filter(Boolean).join('\n\n');
		// Joining in uninvited, Botty could act on an earlier request with the rights of whoever spoke last
		const always = selectTools(true).map(t => t.name);
		const tools = reason === 'random' ? always.filter(name => !reminderToolNames.includes(name))
			: playing ? [...always, wordTool] : always;
		const response = await generateReply({ model, systemPrompt, stablePrompt: config.prompt.trim(), conversation, tools, webSearch });
		const { inputTokens, cachedTokens = 0, cacheWriteTokens = 0, outputTokens } = response.usage;
		log(`Tokens: ${inputTokens} in, ${cachedTokens} from the cache, ${cacheWriteTokens} to the cache, ${outputTokens} out`);
		if (response.usage.searches > 0) {
			log(`Searched the web ${response.usage.searches} time(s)`);
		}

		let message = new Message();

		// Check for function calls in the response
		if (response.toolCalls.length > 0) {
			const functionCall = response.toolCalls[0]; // Assuming one function call
			const args = functionCall.args;
			log("Calling function: " + functionCall.name);
			// A guess at the secret stays out of the log
			if (functionCall.name !== wordTool) {
				log("Args: " + JSON.stringify(args));
			}

			switch (functionCall.name) {
				case 'generate_picture':
					if (!args.prompt) throw new Error('generate_picture requires a prompt');
					message = await generateImage(args.prompt);
					break;
				case 'create_vote':
					if (!args.title || !args.options) throw new Error('create_vote requires title and options');
					message = await createVote(trigger as DiscordMessage, args.title, args.options, args.anonymity);
					break;
				case 'set_reminder':
				case 'list_reminders':
				case 'cancel_reminder': {
					const calls = response.toolCalls.filter(call => reminderToolNames.includes(call.name));
					message = reminderTools(calls, whoAsked(await askersFor(trigger, seenUntil), picked?.map(i => read.ids[i])), trigger);
					break;
				}
				case wordTool: {
					const calls = response.toolCalls.filter(call => call.name === wordTool);
					const askers = whoAsked(await askersFor(trigger, seenUntil), picked?.map(i => read.ids[i]));
					message = await askAboutWord(calls, askers, trigger.client);
					break;
				}
				default:
					log.warn(`Unknown function: ${functionCall.name}`);
					break;
			}
		} else {
			if (!response.text) {
				throw new Error('No text in response');
			}
			// Botty's earlier answers in the game are in the chat he reads, so he could make one up
			const text = channelId === config.weeklyWord.channelId && looksLikeAnswer(response.text) ? gameLines.failed : response.text;
			const canTag = maker && reason === 'direct';
			message.addText(canTag ? tagMaker(text, maker) : text);
			message.allowedMentions = { parse: [], users: canTag ? [maker.id] : [] };
		}
		// Nobody else gets pinged, whatever a member talks him into writing or putting in a picture
		message.allowedMentions ??= { parse: [] };
		const sent = await message.send(channel);
		rememberReply(sent.map(m => m.id), seenUntil);
		seen.set(channelId, seenUntil);
		return seenUntil;
	} finally {
		stopTyping();
	}
}

// Only those the reply is for can set a reminder or use up a question in the game, so a theory shared
// with the others doesn't. Their earlier messages count too: "yes" can answer whether something was a question
export function whoAsked(askers: Asker[], messageIds: string[] | undefined): Asker[] {
	if (!messageIds) {
		return askers;
	}
	const users = new Set(askers.filter(asker => asker.messageId && messageIds.includes(asker.messageId)).map(asker => asker.userId));
	return askers.filter(asker => users.has(asker.userId));
}

// Shows "Botty is typing..." until stopped, so people can see a reply is coming
function showTyping(channel: SendableChannels): () => void {
	const send = () => channel.sendTyping().catch(() => {});
	send();
	const timer = setInterval(send, typingRefreshMs);
	return () => clearInterval(timer);
}
