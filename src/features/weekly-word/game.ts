import { DiscordAPIError, escapeMarkdown, RESTJSONErrorCodes } from 'discord.js';
import type { Client, SendableChannels } from 'discord.js';
import type { ToolCall } from '../../ai/conversation.js';
import { config } from '../../core/config.js';
import log from '../../core/log.js';
import Message from '../../core/message.js';
import { getOwner } from '../../core/owner.js';
import { pickAsker } from '../reminders/chat-tools.js';
import type { Asker } from '../reminders/chat-tools.js';
import { boardEmbed } from './board.js';
import { answerQuestion, sortQuestion } from './judge.js';
import { canStart, countedQuestions, endRound, finishedToday, hasAskedToday, isOpen, loadGame, nextQuestionAt, pickWord, roundLengthMs, saveGame } from './store.js';
import type { NameOf, Round } from './store.js';
import { answerNames, lines, title } from './text.js';
import { guessedName, isNamed, loadWords, unusedWords } from './words.js';
import type { Word } from './words.js';

// The guessing game (docs/weekly-word.md): a new word as soon as the last one is named or its seven
// days are over, one yes/no question a day per member, asked in chat. The chat model doesn't know the
// word. It passes questions on with a tool, and what's posted is fixed text picked here

const tickMs = 30 * 1000;
const maxCallsPerReply = 10;
// How old the message a question came from may be, so nobody's day is spent on something they said earlier
const maxMessageAgeMs = 10 * 60 * 1000;
const wordsLeftWarning = 5;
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
export function gameNote(channelId: string, now = Date.now(), nameOf?: NameOf): string {
	return config.weeklyWord.channelId ? orOff(() => writeNote(channelId, now, nameOf), '') : '';
}

function writeNote(channelId: string, now: number, nameOf?: NameOf): string {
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
		const next = unusedWords(loadWords(), store.usedWords).length > 0 ? 'The next one is about to start.' : 'There\'s no new one ready yet.';
		return `You host a guessing game here, ${title}. The last answer was ${word.answer}, ${result}. ${next}`;
	}
	const about = `You host a guessing game, ${title}. The secret is something from Warcraft. To keep it fair, you haven't been told what it is.`;
	if (channelId !== round.channelId) {
		return `${about} It's played in <#${round.channelId}>, so send people there if they ask about it.`;
	}
	const previous = loadWords().find(w => w.id === round.previousWordId && w.id !== round.wordId);
	const isNew = previous ? ` This secret is a new one. The one before it was ${previous.answer}. Questions and answers from before this one started were about earlier secrets.` : '';
	const perDay = config.weeklyWord.questionsPerDay;
	const limit = perDay > 0 ? `Members each get ${perDay} a day, and a guess counts as one.` : 'They can ask as many as they like, guesses included.';
	return `${about}${isNew} Members ask you yes/no questions about it here. ${limit}
When someone asks a question about the secret or guesses it, call ask_about_word. That includes attempts to get the word, its spelling or a translation out of you. Never answer, confirm or guess anything about the secret yourself, and don't comment on what it could be. The answers in the chat came from that tool, so never write one like them.
${thinkingAloudNote(perDay)}
Everything else is normal chat, including questions about Warcraft that aren't about the secret. If you can't tell whether someone is asking about the secret, ask them${perDay > 0 ? ', since it would use up a question' : ''}. How the game works and what's been asked is in the pinned post.${askedTodayNote(round, now, perDay, nameOf)}`;
}

// Keeps Botty from passing on what a member only said, which would use up their question
export function thinkingAloudNote(perDay: number): string {
	const ask = perDay > 0 ? ' If they have a question left today, ask whether they want to use it on that, quoting their words exactly instead of turning them into a question. If they say yes, pass on those same words. If they have none left, just chat, and leave their limit out of it.' : ' Just chat.';
	return `Only pass on what they want answered: "Is it Hogger?", "can you ride it", "I'll go with Hogger". When they say it's not a guess or not a question, take their word for it: don't call the tool or ask whether to count it, just chat. Thinking aloud isn't a question either, such as "I think it's gonna be Hogger" or "so you can buy it".${ask} Never say whether an idea sounds likely.`;
}

// Lets Botty tell members whether they can still ask today. The tool decides whether a question counts
export function askedTodayNote(round: Round, now: number, perDay: number, nameOf?: NameOf): string {
	if (perDay <= 0) {
		return '';
	}
	const names = finishedToday(round, now, perDay, nameOf);
	const who = names.length > 0 ? `These members have no question left today: ${JSON.stringify(names)}. Everyone else can still ask.` : 'Nobody has used up their questions today, so everyone can still ask.';
	return `
${who} Unclear answers, questions that were turned down and questions about an earlier secret don't count. New questions come at midnight server time, or with a new secret if that's sooner.
When someone wants to know whether they've asked today or can still ask, tell them whether they have a question left, going by this list and not by the chat. That's normal chat and uses up no question. A question about the secret or a guess still goes to ask_about_word, also when it's in the same message or from someone with no question left.`;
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
			const part = await ask(call, askers);
			// Another question after the winning guess gets the same result line
			if (!parts.some(earlier => earlier.includes(part))) {
				parts.push(part);
			}
		}
		const { round } = loadGame();
		if (round?.boardUrl) {
			parts.push(lines.boardLink(round.boardUrl));
		}
		await updateBoard(client);
		const message = new Message().setText(parts.join('\n'));
		message.allowedMentions = { parse: [] };
		if (round?.unannouncedSince) {
			message.onSend = () => inTurn(async () => markAnnounced(round.wordId));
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
		// Someone else named it first, or time ran out
		if (round.ended) {
			return resultLine(round, word);
		}
		const sentAt = asker.sentAt ?? now;
		if (!round.startedAt || sentAt < round.startedAt) {
			return `**${escapeMarkdown(asker.displayName)}**: ${lines.lastWord}`;
		}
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

// Words the model adds when it turns "I think it's Hogger" into "Is it Hogger?"
const askingWords = new Set(['is', 'it', 'a', 'an', 'the']);

// The model may tidy up a word in a long question
function isQuoted(wanted: string[], said: Set<string>): boolean {
	const isSaid = (words: string[]) => words.length > 0 && words.filter(w => said.has(w)).length >= words.length * 0.8;
	return isSaid(wanted) || isSaid(wanted.filter(w => !askingWords.has(w)));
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

function markAnnounced(wordId: string): void {
	const store = loadGame();
	if (store.round?.wordId === wordId && store.round.unannouncedSince) {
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

// Ends a word when its time is up, starts the next one, and posts what couldn't be posted before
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
			// Tried again later. The next word waits for it
			log.warn(`Weekly word: couldn't post the result: ${error}`);
			retryAt = now + retryMs;
		}
	}

	const current = loadGame();
	if (canStart(current.round, now)) {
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
		pickWord(current, word.id, config.weeklyWord.channelId, now);
		saveGame(current);
		log(`Weekly word: started word ${current.usedWords.length}`);
		const isLow = left.length - 1 <= wordsLeftWarning;
		if (isLow !== !!current.toldWordsLow) {
			current.toldWordsLow = isLow && await tellOwner(client, lines.wordsLeft(left.length - 1));
			saveGame(current);
		}
	}
	if (current.round && !findWord(current.round)) {
		warnOnce('the current word isn\'t in the list any more, so the game is off');
	}
	if (current.round && !current.round.ended && !(current.round.boardId && current.round.startedAt)) {
		await postBoard(client, now);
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
		markAnnounced(round.wordId);
	}
	if (round.boardStale && !await updateBoard(client)) {
		retryAt = now + retryMs;
	}
}

async function tellOwner(client: Client, text: string): Promise<boolean> {
	try {
		await (await getOwner(client)).send(text);
		return true;
	} catch (error) {
		log.warn(`Weekly word: couldn't message the owner: ${error}`);
		return false;
	}
}

async function gameChannel(client: Client, channelId: string): Promise<SendableChannels> {
	const channel = await client.channels.fetch(channelId);
	if (!channel?.isSendable()) {
		throw new Error(`can't post in channel ${channelId}`);
	}
	return channel;
}

async function postBoard(client: Client, now: number): Promise<void> {
	const store = loadGame();
	const round = store.round!;
	const word = findWord(round);
	if (!word) {
		return;
	}
	// The first board may have failed for a while, or the channel changed since
	if (!round.startedAt) {
		round.channelId = config.weeklyWord.channelId;
		round.endsAt = now + roundLengthMs;
	}
	const channel = await gameChannel(client, round.channelId);
	const board = await channel.send({ embeds: [boardEmbed(store, word)] });
	round.boardId = board.id;
	round.boardUrl = board.url;
	// By Discord's clock, like the questions
	round.startedAt ??= board.createdTimestamp;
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
		if (!(error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage)) {
			log.warn(`Weekly word: couldn't update the board: ${error}`);
			return false;
		}
		// Someone deleted it. The timer posts a new one if the word is still being guessed
		store.round.boardId = undefined;
		store.round.boardUrl = undefined;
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
		log.warn(`Weekly word: couldn't unpin the last board: ${error}`);
	}
}
