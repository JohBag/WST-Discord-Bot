import { config } from '../../core/config.js';
import log from '../../core/log.js';
import getConversation, { rememberReply } from './conversation.js';
import type { Conversation } from './conversation.js';
import shouldRespond, { isAddressed } from './should-respond.js';
import { pickDirected } from './directed.js';
import getChannelSettings from './channel-settings.js';
import { buildSystemPrompt, sharedChannelNote } from './situation.js';
import type { ReplyReason } from './situation.js';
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
	if (reason === 'direct' && (!('author' in trigger) || isAddressed(trigger))) {
		(trigger.channel as SendableChannels).sendTyping().catch(() => {});
	}
	await queue.add(trigger.channelId!, trigger, reason);
}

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
	const isShared = reason === 'direct' && 'author' in trigger && getChannelSettings(channelId).reactChance === 1;
	const picked = isShared ? [...read.addressed, ...await findDirected(read, playing)].sort((a, b) => a - b) : undefined;
	if (picked?.length === 0) {
		seen.set(channelId, seenUntil);
		log('Not responding: the members are talking to each other');
		return seenUntil;
	}

	const stopTyping = showTyping(channel);
	try {
		const model = config.models.text;
		const webSearch = config.chat.webSearch;
		const note = reason === 'direct' ? gameNote(trigger.channelId!) : '';
		const situation = picked ? sharedChannelNote(picked.map(i => conversation[i])) : undefined;
		const systemPrompt = [buildSystemPrompt(config.prompt, reason, webSearch, Date.now(), situation), note].filter(Boolean).join('\n\n');
		// Joining in uninvited, Botty could act on an earlier request with the rights of whoever spoke last
		const always = selectTools(true).map(t => t.name);
		const tools = reason === 'random' ? always.filter(name => !reminderToolNames.includes(name))
			: playing ? [...always, wordTool] : always;
		const response = await generateReply({ model, systemPrompt, conversation, tools, webSearch });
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
					message = reminderTools(calls, await askersFor(trigger, seenUntil), trigger);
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
			message.addText(playing && looksLikeAnswer(response.text) ? gameLines.failed : response.text);
		}
		const sent = await message.send(channel);
		rememberReply(sent.map(m => m.id), seenUntil);
		seen.set(channelId, seenUntil);
		return seenUntil;
	} finally {
		stopTyping();
	}
}

// The new messages meant for the bot that don't name it. None when that can't be told: whoever wants
// an answer can say its name
async function findDirected(read: Conversation, playing: boolean): Promise<number[]> {
	if (read.overheard.length === 0) {
		return [];
	}
	try {
		return await pickDirected(read.messages, read.overheard, playing);
	} catch (error) {
		log.warn(`Couldn't tell who the messages were for: ${error}`);
		return [];
	}
}

// Only those the reply is for can use up a question in the game, so a theory shared with the others
// doesn't. Their earlier messages count too: "yes" can answer whether something was a question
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
