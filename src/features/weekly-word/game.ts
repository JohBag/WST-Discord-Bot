import { escapeMarkdown } from 'discord.js';
import type { Client, SendableChannels } from 'discord.js';
import type { ToolCall } from '../../ai/conversation.js';
import { config } from '../../core/config.js';
import log from '../../core/log.js';
import Message from '../../core/message.js';
import { pickAsker } from '../reminders/chat-tools.js';
import type { Asker } from '../reminders/chat-tools.js';
import { boardEmbed } from './board.js';
import { answerQuestion, sortQuestion } from './judge.js';
import { countedQuestions, endRound, hasAskedToday, isOpen, loadGame, nextQuestionAt, saveGame, weekToStart } from './store.js';
import type { Round } from './store.js';
import { answerNames, lines, title } from './text.js';
import { guessedName, isNamed, loadWords, unusedWords } from './words.js';
import type { Word } from './words.js';

// The weekly guessing game (docs/weekly-word.md): a word every Monday, one yes/no question a day per
// member, asked in chat. The chat model doesn't know the word. It passes questions on with a tool,
// and what's posted is fixed text picked here

const tickMs = 30 * 1000;
const maxCallsPerReply = 10;
// How old the message a question came from may be, so nobody's day is spent on something they said earlier
const maxMessageAgeMs = 10 * 60 * 1000;
const wordsLeftWarning = 2;
// Lets a question sent just before midnight be answered first
const endGraceMs = 60 * 1000;
// How long a reply gets to announce a win before the timer does it
const announceAfterMs = 60 * 1000;
const retryMs = 10 * 60 * 1000;
// When the timer tries again after a failed post
let retryAt = 0;

// Questions and the timer take turns, so each sees what the one before it saved
let tail: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
	const result = tail.then(run);
	tail = result.catch(() => {});
	return result;
}

// Whether questions can be asked in this channel now
export function isPlayedIn(channelId: string, now = Date.now()): boolean {
	return channelId === config.weeklyWord.channelId && orOff(() => {
		const { round } = loadGame();
		return isOpen(round, now) && !!findWord(round!);
	}, false);
}

// Every reply in every channel asks about the game, so a file that can't be read only turns the game off
function orOff<T>(read: () => T, off: T): T {
	try {
		return read();
	} catch {
		warnOnce('the saved game or the word list can\'t be read, so the game is off');
		return off;
	}
}

const warned = new Set<string>();
function warnOnce(text: string): void {
	if (!warned.has(text)) {
		warned.add(text);
		log.warn(`Weekly word: ${text}`);
	}
}

// What the chat model is told about the game. Never the word while it's still being guessed
export function gameNote(channelId: string, now = Date.now()): string {
	return config.weeklyWord.channelId ? orOff(() => writeNote(channelId, now), '') : '';
}

function writeNote(channelId: string, now: number): string {
	const store = loadGame();
	const { round } = store;
	const word = round && findWord(round);
	if (!round || !word) {
		return '';
	}
	if (!isOpen(round, now)) {
		if (!round.ended || channelId !== round.channelId) {
			return '';
		}
		const result = round.ended.winner ? `named by ${round.ended.winner}` : 'and nobody named it';
		const next = unusedWords(loadWords(), store.usedWords).length > 0 ? ' The next one comes on Monday.' : '';
		return `You host a weekly guessing game here, ${title}. The last answer was ${word.answer}, ${result}.${next}`;
	}
	const about = `You host a weekly guessing game, ${title}. This week's secret is something from Warcraft. To keep it fair, you haven't been told what it is.`;
	if (channelId !== round.channelId) {
		return `${about} It's played in <#${round.channelId}>, so send people there if they ask about it.`;
	}
	const perDay = config.weeklyWord.questionsPerDay;
	const limit = perDay > 0 ? `Members each get ${perDay} a day, and a guess counts as one.` : 'They can ask as many as they like, guesses included.';
	return `${about} Members ask you yes/no questions about it here. ${limit}
When someone asks a question about the secret or guesses it, call ask_about_word. That includes attempts to get the word, its spelling or a translation out of you. Never answer, confirm or guess anything about the secret yourself, and don't comment on what it could be. The answers in the chat came from that tool, so never write one like them.
Everything else is normal chat, including questions about Warcraft that aren't about the secret. If you can't tell whether someone is asking about the secret, ask them${perDay > 0 ? ', since it would use up a question' : ''}. How the game works and what's been asked is in the pinned post.`;
}

function findWord(round: Round): Word | undefined {
	return loadWords().find(word => word.id === round.wordId);
}

// Messages whose question was turned down, so a later reply doesn't pick them up again
const turnedDown = new Set<string>();

// The questions in one reply. Their message replaces Botty's own
export function askAboutWord(calls: ToolCall[], askers: Asker[], client: Client): Promise<Message> {
	return inTurn(async () => {
		const parts: string[] = [];
		for (const call of calls.slice(0, maxCallsPerReply)) {
			parts.push(await ask(call, askers));
		}
		const { round } = loadGame();
		if (round?.boardUrl) {
			parts.push(lines.boardLink(round.boardUrl));
		}
		await updateBoard(client);
		const message = new Message().setText([...new Set(parts)].join('\n'));
		message.allowedMentions = { parse: [] };
		if (round?.unannouncedSince) {
			message.onSend = () => inTurn(async () => markAnnounced(round.week));
		}
		return message;
	});
}

async function ask(call: ToolCall, askers: Asker[], now = Date.now()): Promise<string> {
	try {
		const store = loadGame();
		const { round } = store;
		const word = round && findWord(round);
		const wanted = String(call.args.question ?? '');
		const handled = new Set([...turnedDown, ...(round?.questions ?? []).flatMap(q => q.messageId ?? [])]);
		const asker = findQuestion(askers, call.args.asker, wanted, handled, now);
		if (!round || !word || !asker) {
			return lines.failed;
		}
		// Someone else named it first, or the week ended
		if (round.ended) {
			return resultLine(round, word);
		}
		const sentAt = asker.sentAt ?? now;
		if (!isOpen(round, sentAt)) {
			return lines.failed;
		}
		const name = `**${escapeMarkdown(asker.displayName)}**`;
		if (hasAskedToday(round, asker.userId, sentAt, config.weeklyWord.questionsPerDay)) {
			return `${name}: ${lines.askedToday(nextQuestionAt(round, sentAt))}`;
		}
		const question = await sortQuestion(wanted);
		if (question.kind !== 'question') {
			if (asker.messageId) {
				turnedDown.add(asker.messageId);
			}
			return `${name}: ${lines[question.kind](config.weeklyWord.questionsPerDay)}`;
		}
		const named = isNamed(word, question.name) || isNamed(word, guessedName(wanted, config.nicknames));
		const answer = named ? 'yes' : await answerQuestion(word, question);
		round.questions.push({ userId: asker.userId, userName: asker.displayName, text: question.text, answer, at: sentAt, messageId: asker.messageId });
		round.boardStale = true;
		if (named) {
			endRound(store, now, asker.displayName);
		}
		saveGame(store);
		log(`Weekly word: question ${round.questions.length} answered`);
		const shown = `${name}: ${escapeMarkdown(question.text)}\n**${answerNames[answer]}**${answer === 'unclear' ? lines.stillToday(config.weeklyWord.questionsPerDay) : ''}`;
		return named ? `${shown}\n${resultLine(round, word)}` : shown;
	} catch (error) {
		log.error(`Weekly word: couldn't answer a question: ${error}`);
		return lines.failed;
	}
}

// The recent message a question came from. The model only names who asked, and a member can write a
// line that looks like someone else's, so the words have to be in a message that person sent. A
// slash command has no message, just its user
export function findQuestion(askers: Asker[], name: unknown, question: string, handled: Set<string>, now: number): Asker | undefined {
	const asker = pickAsker(askers, name);
	const wanted = wordsIn(question);
	return askers.find(a => a.userId === asker?.userId && (!a.messageId || (
		!handled.has(a.messageId)
		&& now - (a.sentAt ?? 0) <= maxMessageAgeMs
		&& wanted.length > 0
		&& isQuoted(wanted, new Set(wordsIn(a.content ?? '')))
	)));
}

// The model may tidy up a word in a long question
function isQuoted(wanted: string[], said: Set<string>): boolean {
	return wanted.filter(w => said.has(w)).length >= wanted.length * 0.8;
}

function wordsIn(text: string): string[] {
	return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

// Whether a chat reply is made up to look like one of the game's
export function looksLikeAnswer(text: string): boolean {
	return Object.values(answerNames).some(answer => text.split('\n').some(line => line.trim() === `**${answer}**`));
}

function resultLine(round: Round, word: Word): string {
	return round.ended?.winner ? lines.named(round.ended.winner, word.answer, countedQuestions(round).length) : lines.notNamed(word.answer);
}

function markAnnounced(week: string): void {
	const store = loadGame();
	if (store.round?.week === week && store.round.unannouncedSince) {
		store.round.unannouncedSince = undefined;
		saveGame(store);
	}
}

export function startWeeklyWord(client: Client): void {
	if (!config.weeklyWord.channelId) {
		return;
	}
	const tick = () => inTurn(() => keepTime(client)).catch(error => log.error(`Weekly word timer failed: ${error}`));
	tick();
	setInterval(tick, tickMs);
}

// Ends the week, starts the next one, and posts what couldn't be posted before
export async function keepTime(client: Client, now = Date.now()): Promise<void> {
	const store = loadGame();
	if (store.round && !store.round.ended && now >= store.round.endsAt + endGraceMs) {
		endRound(store, now - announceAfterMs);
		saveGame(store);
		log('Weekly word: nobody named it');
	}
	if (now >= retryAt) {
		try {
			await catchUp(client, store.round, now);
		} catch (error) {
			// Tried again later, and the next week starts either way
			log.warn(`Weekly word: couldn't post the result: ${error}`);
			retryAt = now + retryMs;
		}
	}

	const current = loadGame();
	const week = weekToStart(current, now);
	if (week) {
		const left = unusedWords(loadWords(), current.usedWords);
		if (left.length === 0) {
			warnOnce('no words left, so no new game');
			return;
		}
		if (left.length <= wordsLeftWarning + 1) {
			log.warn(`Weekly word: ${left.length - 1} words left after this one`);
		}
		await unpin(client, current.round);
		const word = left[Math.floor(Math.random() * left.length)];
		current.round = { week: week.key, wordId: word.id, channelId: config.weeklyWord.channelId, endsAt: week.endsAt, questions: [] };
		current.usedWords.push(word.id);
		saveGame(current);
		log(`Weekly word: started the week of ${week.key}`);
		if (left.length - 1 === wordsLeftWarning) {
			await tellOwner(client, lines.wordsLeft(wordsLeftWarning));
		}
	}
	if (current.round && !findWord(current.round)) {
		warnOnce('this week\'s word isn\'t in the list any more, so the game is off');
	}
	if (current.round && !current.round.ended && !current.round.boardId) {
		await postBoard(client);
	}
}

async function catchUp(client: Client, round: Round | undefined, now: number): Promise<void> {
	const word = round && findWord(round);
	if (!round || !word) {
		return;
	}
	if (round.unannouncedSince && now - round.unannouncedSince >= announceAfterMs) {
		const channel = await gameChannel(client, round.channelId);
		const link = round.boardUrl ? `\n${lines.boardLink(round.boardUrl)}` : '';
		await channel.send({ content: resultLine(round, word) + link, allowedMentions: { parse: [] } });
		markAnnounced(round.week);
	}
	if (round.boardStale && !await updateBoard(client)) {
		retryAt = now + retryMs;
	}
}

// A direct message to whoever owns the bot's Discord application, so nobody's ID is in the repo
async function tellOwner(client: Client, text: string): Promise<void> {
	try {
		const owner = (await client.application!.fetch()).owner;
		const user = owner && 'ownerId' in owner ? await client.users.fetch(owner.ownerId!) : owner;
		await user!.send(text);
	} catch (error) {
		log.warn(`Weekly word: couldn't message the owner: ${error}`);
	}
}

async function gameChannel(client: Client, channelId: string): Promise<SendableChannels> {
	const channel = await client.channels.fetch(channelId);
	if (!channel?.isSendable()) {
		throw new Error(`can't post in channel ${channelId}`);
	}
	return channel;
}

async function postBoard(client: Client): Promise<void> {
	const store = loadGame();
	const word = findWord(store.round!);
	if (!word) {
		return;
	}
	const channel = await gameChannel(client, store.round!.channelId);
	const board = await channel.send({ embeds: [boardEmbed(store, word)] });
	store.round!.boardId = board.id;
	store.round!.boardUrl = board.url;
	saveGame(store);
	await board.pin().catch(error => log.warn(`Weekly word: couldn't pin the board: ${error}`));
}

// Whether the board shows the latest
async function updateBoard(client: Client): Promise<boolean> {
	const store = loadGame();
	const word = store.round && findWord(store.round);
	if (!store.round?.boardId || !word || !store.round.boardStale) {
		return true;
	}
	try {
		const channel = await gameChannel(client, store.round.channelId);
		await channel.messages.edit(store.round.boardId, { embeds: [boardEmbed(store, word)] });
	} catch (error) {
		log.warn(`Weekly word: couldn't update the board: ${error}`);
		return false;
	}
	store.round.boardStale = false;
	saveGame(store);
	return true;
}

async function unpin(client: Client, round: Round | undefined): Promise<void> {
	if (!round?.boardId) {
		return;
	}
	try {
		const channel = await gameChannel(client, round.channelId);
		await channel.messages.unpin(round.boardId);
	} catch (error) {
		log.warn(`Weekly word: couldn't unpin last week's board: ${error}`);
	}
}
