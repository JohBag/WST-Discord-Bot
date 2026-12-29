import { load, save } from '../../core/storage.js';
import { fromWallClock, wallClock } from '../events/when.js';

// The weekly guessing game's state, in the git-ignored config/weekly-word.json so it survives
// restarts, and the rules on weeks and turns. The word itself is only saved as its ID in the list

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
	// The Monday it belongs to, as 2026-12-28
	week: string;
	wordId: string;
	channelId: string;
	endsAt: number;
	questions: AskedQuestion[];
	// The post with every question. Missing until it's sent
	boardId?: string;
	boardUrl?: string;
	// Set once it's over, with who named the word, if anyone
	ended?: { winner?: string };
	// When a result was reached that hasn't been posted yet
	unannouncedSince?: number;
	// The board doesn't show the latest yet
	boardStale?: boolean;
}

export interface GameStore {
	round?: Round;
	usedWords: string[];
	score: { guild: number; botty: number };
}

const fileName = 'weekly-word';
const startHour = 10;

export function loadGame(): GameStore {
	const store = load<Partial<GameStore>>(fileName);
	return { round: store.round, usedWords: store.usedWords ?? [], score: store.score ?? { guild: 0, botty: 0 } };
}

export function saveGame(store: GameStore): void {
	save(fileName, store);
}

export interface Week {
	key: string;
	startsAt: number;
	// Midnight after Sunday
	endsAt: number;
	// When the word after it comes
	nextStartsAt: number;
}

export function weekOf(now: number): Week {
	const today = wallClock(now);
	const monday = today.day - (today.weekday + 6) % 7;
	// Days outside the month roll over into the next or the previous one
	const at = (day: number, hour: number) => {
		const date = new Date(Date.UTC(today.year, today.month - 1, day));
		return fromWallClock(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour, 0);
	};
	return {
		key: new Date(Date.UTC(today.year, today.month - 1, monday)).toISOString().slice(0, 10),
		startsAt: at(monday, startHour),
		endsAt: at(monday + 7, 0),
		nextStartsAt: at(monday + 7, startHour),
	};
}

// A word started later than this would hardly get any questions
const minTimeLeftMs = 2 * 24 * 60 * 60 * 1000;

// The week that should get a new word now. A bot that was offline on Monday morning starts it late,
// but not at the weekend
export function weekToStart(store: GameStore, now: number): Week | undefined {
	const week = weekOf(now);
	return now >= week.startsAt && week.endsAt - now >= minTimeLeftMs && store.round?.week !== week.key ? week : undefined;
}

export function isOpen(round: Round | undefined, now: number): boolean {
	return !!round && !round.ended && now < round.endsAt;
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

// Midnight, or the next word when the week ends then
export function nextQuestionAt(round: Round, now: number): number {
	const today = wallClock(now);
	const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
	const midnight = fromWallClock(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate(), 0, 0);
	return midnight < round.endsAt ? midnight : weekOf(now).nextStartsAt;
}

export function endRound(store: GameStore, now: number, winner?: string): void {
	store.round!.ended = { winner };
	store.round!.unannouncedSince = now;
	store.round!.boardStale = true;
	store.score[winner ? 'guild' : 'botty'] += 1;
}
