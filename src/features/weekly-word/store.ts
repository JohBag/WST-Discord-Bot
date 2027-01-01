import { load, save } from '../../core/storage.js';
import { fromWallClock, wallClock } from '../../core/when.js';

// The guessing game's state, in the git-ignored config/weekly-word.json so it survives
// restarts, and the rules on words and turns. The word itself is only saved as its ID in the list

export const answers = ['yes', 'no', 'sometimes', 'unclear'] as const;
export type Answer = typeof answers[number];

export interface AskedQuestion {
	userId: string;
	userName: string;
	// As Botty read it, not as the member wrote it
	text: string;
	answer: Answer;
	at: number;
	// The message it came from
	messageId?: string;
}

export interface Round {
	wordId: string;
	// The word before it, which the chat may still be full of
	previousWordId?: string;
	// When its first board was posted. Until then nobody knows about it, so a question sent earlier was
	// about the word before
	startedAt?: number;
	channelId: string;
	endsAt: number;
	questions: AskedQuestion[];
	// The post with every question. Missing until it's sent
	boardId?: string;
	boardUrl?: string;
	// Set once it's over, with who named the word, if anyone
	ended?: { winner?: string; at?: number };
	// When a result was reached that hasn't been posted yet
	unannouncedSince?: number;
	// The board doesn't show the latest yet
	boardStale?: boolean;
}

export interface GameStore {
	round?: Round;
	usedWords: string[];
	score: { guild: number; botty: number };
	// Whether the bot's owner has heard that the words are running low
	toldWordsLow?: boolean;
}

const fileName = 'weekly-word';
export const roundLengthMs = 7 * 24 * 60 * 60 * 1000;

export function loadGame(): GameStore {
	const store = load<Partial<GameStore>>(fileName);
	return { round: store.round, usedWords: store.usedWords ?? [], score: store.score ?? { guild: 0, botty: 0 }, toldWordsLow: store.toldWordsLow };
}

export function saveGame(store: GameStore): void {
	save(fileName, store);
}

// How long the next word waits for a result that can't be posted, such as in a deleted channel
const giveUpMs = 60 * 60 * 1000;

// The next word comes as soon as the last one's result is posted and on its board
export function canStart(round: Round | undefined, now: number): boolean {
	return !round || (!!round.ended
		&& ((!round.unannouncedSince && !(round.boardId && round.boardStale)) || now - (round.ended.at ?? 0) >= giveUpMs));
}

// Questions can be asked once its board is up
export function pickWord(store: GameStore, wordId: string, channelId: string, now: number): void {
	store.round = { wordId, previousWordId: store.round?.wordId, channelId, endsAt: now + roundLengthMs, questions: [] };
	store.usedWords.push(wordId);
}

export function isOpen(round: Round | undefined, now: number): boolean {
	return !!round?.startedAt && !round.ended && now < round.endsAt;
}

function day(ms: number): string {
	const { year, month, day } = wallClock(ms);
	return `${year}-${month}-${day}`;
}

// Unclear tells nobody anything, so it uses up no question and isn't in the total
export function countedQuestions(round: Round): AskedQuestion[] {
	return round.questions.filter(q => q.answer !== 'unclear');
}

// Whether a member has used up the day's questions. 0 a day means no limit
export function hasAskedToday(round: Round, userId: string, now: number, perDay: number): boolean {
	return perDay > 0 && countedQuestions(round).filter(q => q.userId === userId && day(q.at) === day(now)).length >= perDay;
}

// A member's name now, if it's known
export type NameOf = (userId: string) => string | undefined;

// The names of those with no questions left today
export function finishedToday(round: Round, now: number, perDay: number, nameOf: NameOf = () => undefined): string[] {
	const names = new Map(round.questions.map(q => [q.userId, q.userName]));
	return [...names].filter(([userId]) => hasAskedToday(round, userId, now, perDay)).map(([userId, name]) => nameOf(userId) ?? name);
}

// Midnight, or the next word if that comes first
export function nextQuestionAt(round: Round, now: number): number {
	const today = wallClock(now);
	const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
	const midnight = fromWallClock(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(), 0, 0);
	return Math.min(midnight, round.endsAt);
}

export function endRound(store: GameStore, now: number, winner?: string): void {
	store.round!.ended = { winner, at: now };
	store.round!.unannouncedSince = now;
	store.round!.boardStale = true;
	store.score[winner ? 'guild' : 'botty'] += 1;
}
