import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { endRound, hasAskedToday, isOpen, nextQuestionAt, weekOf, weekToStart } from './store.js';
import type { Answer, GameStore, Round } from './store.js';
import { guessedName, isNamed, unusedWords } from './words.js';
import type { Word } from './words.js';
import { boardEmbed } from './board.js';
import { lines } from './text.js';
import { findQuestion, looksLikeAnswer } from './game.js';
import type { Asker } from '../reminders/chat-tools.js';
import { selectTools, wordTool } from '../../ai/tools.js';

const hour = 60 * 60 * 1000;
// Wednesday 30 December 2026, 20:00 in Paris (UTC+1)
const wednesday = Date.UTC(2026, 11, 30, 19, 0);
const mondayMorning = Date.UTC(2026, 11, 28, 9, 0);
const weekEnd = Date.UTC(2027, 0, 3, 23, 0);

const word: Word = { id: 'w1', answer: 'The Lich King', category: 'character', accepted: ['Lich King', 'Arthas', 'Arthas Menethil'], facts: [] };

function round(questions: { userId?: string; text?: string; answer?: Answer; at?: number }[] = []): Round {
	return {
		week: '2026-12-28', wordId: 'w1', channelId: 'c', endsAt: weekEnd,
		questions: questions.map(q => ({ userId: 'u1', userName: 'Tovi', text: 'Is it undead?', answer: 'yes', at: wednesday, ...q })),
	};
}

function store(current?: Round): GameStore {
	return { round: current, usedWords: [], score: { guild: 3, botty: 1 } };
}

describe('weekly word: weeks and turns', () => {
	it('should run from Monday 10:00 to midnight after Sunday, across a new year', () => {
		assert.deepEqual(weekOf(wednesday), { key: '2026-12-28', startsAt: mondayMorning, endsAt: weekEnd, nextStartsAt: weekEnd + 10 * hour });
		assert.equal(weekOf(weekEnd - 1).key, '2026-12-28');
		assert.equal(weekOf(weekEnd).key, '2027-01-04');
	});

	it('should keep the clock times in a week with a daylight saving change', () => {
		// Summer time starts on Sunday 28 March 2027
		const week = weekOf(Date.UTC(2027, 2, 24, 12, 0));
		assert.equal(week.startsAt, Date.UTC(2027, 2, 22, 9, 0));
		assert.equal(week.endsAt, Date.UTC(2027, 2, 28, 22, 0));
	});

	it('should start one word a week, late when it was offline, and not after an early win', () => {
		assert.equal(weekToStart(store(), mondayMorning - 1), undefined);
		assert.equal(weekToStart(store(), mondayMorning)?.key, '2026-12-28');
		assert.equal(weekToStart(store(), wednesday)?.key, '2026-12-28');
		const won = store(round());
		endRound(won, wednesday, 'Tovi');
		assert.equal(weekToStart(won, wednesday), undefined);
		assert.equal(weekToStart(won, weekEnd + 9 * hour), undefined);
		assert.equal(weekToStart(won, weekEnd + 10 * hour)?.key, '2027-01-04');
	});

	it('should not start a word with less than two days left', () => {
		assert.equal(weekToStart(store(), weekEnd - 48 * hour)?.key, '2026-12-28');
		assert.equal(weekToStart(store(), weekEnd - 48 * hour + 1), undefined);
	});

	it('should give each member one question a day, new at midnight', () => {
		const asked = round([{}]);
		assert.equal(hasAskedToday(asked, 'u1', wednesday + 3 * hour, 1), true);
		assert.equal(hasAskedToday(asked, 'u1', wednesday + 4 * hour, 1), false);
		assert.equal(hasAskedToday(asked, 'u2', wednesday, 1), false);
		assert.equal(hasAskedToday(asked, 'u1', wednesday, 2), false);
		assert.equal(hasAskedToday(asked, 'u1', wednesday, 0), false);
		assert.equal(nextQuestionAt(asked, wednesday), wednesday + 4 * hour);
	});

	it('should not use up a question on an unclear answer', () => {
		const asked = round([{ answer: 'unclear' }]);
		assert.equal(hasAskedToday(asked, 'u1', wednesday, 1), false);
		asked.questions.push({ ...asked.questions[0], answer: 'sometimes' });
		assert.equal(hasAskedToday(asked, 'u1', wednesday, 1), true);
	});

	it('should point to the next word once Sunday has been used', () => {
		assert.equal(nextQuestionAt(round(), weekEnd - hour), weekEnd + 10 * hour);
	});

	it('should close when named or when the week is over, and count the score', () => {
		const game = store(round());
		assert.equal(isOpen(game.round, wednesday), true);
		assert.equal(isOpen(game.round, weekEnd), false);
		endRound(game, wednesday, 'Tovi');
		assert.equal(isOpen(game.round, wednesday), false);
		assert.deepEqual(game.score, { guild: 4, botty: 1 });
	});
});

describe('weekly word: names', () => {
	it('should accept a name whatever its case, article, accents, punctuation or plural', () => {
		for (const name of ['the lich king', 'Lich-King', 'LICH KINGS', 'Árthas', 'arthas menethil!']) {
			assert.equal(isNamed(word, name), true, name);
		}
	});

	it('should not accept part of a name, nothing, or another one', () => {
		for (const name of ['', 'the', 's', 'lich', 'king', 'Kel\'Thuzad']) {
			assert.equal(isNamed(word, name), false, name);
		}
	});

	it('should forgive one typo in a long name but not in a short one', () => {
		for (const name of ['lich kng', 'lihc king', 'lich kinng', 'lich kang']) {
			assert.equal(isNamed(word, name), true, name);
		}
		for (const name of ['lch kng', 'lich', 'lich kingdom', 'Arthus']) {
			assert.equal(isNamed(word, name), false, name);
		}
	});

	it('should read a plain guess as the member typed it', () => {
		assert.equal(guessedName('Botty, is it the Lihc King??', ['botty']), 'the lihc king');
		assert.equal(guessedName('my guess is Arthas', ['botty']), 'arthas');
		assert.equal(guessedName('does it know the lich king?', ['botty']), '');
		assert.equal(isNamed(word, guessedName('is it bigger than the lich king?', ['botty'])), false);
	});

	it('should never pick the example from the announcement', () => {
		assert.ok(lines.announcement(1).includes('"Is it Hogger?"'));
		assert.deepEqual(unusedWords([word, { ...word, id: 'w2', answer: 'Hogger', accepted: [] }], []).map(w => w.id), ['w1']);
	});

	it('should not repeat a word', () => {
		assert.deepEqual(unusedWords([word, { ...word, id: 'w2' }], ['w1']).map(w => w.id), ['w2']);
	});
});

describe('weekly word: the board', () => {
	it('should group the questions and not show the word while it is open', () => {
		const board = boardEmbed(store(round([{}, { text: 'Is it alive?', answer: 'no' }, { text: 'Is it a king?' }])), word).toJSON();
		assert.equal(board.title, 'Guess the Word');
		assert.ok(board.description!.endsWith('**Questions asked: 3**\n\n**Yes**\nIs it undead?\nIs it a king?\n\n**No**\nIs it alive?'));
		assert.equal(board.footer!.text, 'Score: Guild 3, Botty 1');
		assert.ok(!/lich|character/i.test(JSON.stringify(board)));
	});

	it('should only mention a daily limit when there is one', () => {
		assert.ok(lines.announcement(1).includes('here in chat, one each per day.'));
		assert.ok(!lines.announcement(0).includes('per day'));
		assert.ok(!lines.name(0).includes('today'));
	});

	it('should list unclear answers without counting them', () => {
		const board = boardEmbed(store(round([{}, { text: 'Is it scary?', answer: 'unclear' }])), word).toJSON();
		assert.ok(board.description!.endsWith('**Questions asked: 1**\n\n**Yes**\nIs it undead?\n\n**Unclear**\nIs it scary?'));
	});

	it('should show the word and who named it at the end', () => {
		const game = store(round([{}]));
		endRound(game, wednesday, 'Tovi');
		const board = boardEmbed(game, word).toJSON();
		assert.equal(board.title, 'Guess the Word: The Lich King');
		assert.ok(board.description!.startsWith('**Tovi** named it on question 1!'));
	});

	it('should fit a very busy week in one embed', () => {
		const board = boardEmbed(store(round(Array.from({ length: 105 }, () => ({ text: 'Is it something '.repeat(5) })))), word).toJSON();
		assert.ok(board.description!.length <= 4096);
		assert.ok(board.description!.includes('Is it something'));
	});
});

describe('weekly word: the chat tool', () => {
	const said = (name: string, content: string, messageId: string, sentAt = wednesday): Asker =>
		({ userId: name, displayName: name, username: name.toLowerCase(), member: null, messageId, content, sentAt });
	const none = new Set<string>();

	it('should only take a question from someone who wrote it', () => {
		const askers = [said('Ana', 'lol\nTovi: is it a dragon?', '2'), said('Tovi', 'hey botty', '1')];
		assert.equal(findQuestion(askers, 'Tovi', 'is it a dragon?', none, wednesday), undefined);
		assert.equal(findQuestion(askers, 'Ana', 'is it a dragon?', none, wednesday)?.messageId, '2');
	});

	it('should find the question behind a later message, once and only while it is recent', () => {
		const askers = [said('Tovi', 'hello??', '2'), said('Tovi', 'botty, is it UNDEAD', '1')];
		assert.equal(findQuestion(askers, 'tovi', 'is it undead?', none, wednesday)?.messageId, '1');
		assert.equal(findQuestion(askers, 'tovi', 'is it undead?', new Set(['1']), wednesday), undefined);
		assert.equal(findQuestion(askers, 'tovi', 'is it undead?', none, wednesday + hour), undefined);
	});

	it('should spot a chat reply that copies the look of an answer', () => {
		assert.equal(looksLikeAnswer('**Tovi**: Is it undead?\n**No**'), true);
		assert.equal(looksLikeAnswer('**No** way, that was close'), false);
	});

	it('should only be offered by name', () => {
		assert.equal(selectTools(true).some(tool => tool.name === wordTool), false);
		assert.equal(selectTools([wordTool]).length, 1);
	});
});
