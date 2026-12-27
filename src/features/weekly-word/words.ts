import { config } from '../../core/config.js';
import { load } from '../../core/storage.js';
import { exampleGuess } from './text.js';

// The words for the weekly guessing game, in the git-ignored config/weekly-words.json: the repo is
// public, so members could read them here. Never log a word or put one in an error

export const categories = ['creature', 'character', 'place', 'item', 'spell'] as const;
export type Category = typeof categories[number];

export interface Word {
	id: string;
	answer: string;
	category: Category;
	// Every name that counts as naming it
	accepted: string[];
	// What questions are answered from
	facts: string[];
}

export function loadWords(): Word[] {
	let words: unknown;
	try {
		words = load<unknown>(config.weeklyWord.wordList);
	} catch {
		// The original error quotes the file
		throw new Error('the word list can\'t be read');
	}
	return Array.isArray(words) ? words.filter(isWord) : [];
}

function isWord(word: any): word is Word {
	return typeof word?.id === 'string' && typeof word.answer === 'string' && categories.includes(word.category)
		&& Array.isArray(word.accepted) && Array.isArray(word.facts);
}

// The words that can still be picked
export function unusedWords(words: Word[], used: string[]): Word[] {
	return words.filter(word => !used.includes(word.id) && !isNamed(word, exampleGuess));
}

// Ignores case, accents, punctuation, a leading article and a plural s
function normalise(name: string): string {
	return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
		.replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
		.replace(/^(the|an?) /, '').replace(/s$/, '');
}

export function isNamed(word: Word, name: string): boolean {
	const guess = normalise(name);
	return guess !== '' && [word.answer, ...word.accepted].map(normalise).some(accepted =>
		accepted === guess || (accepted.length >= minTypoLength && isOneTypoAway(accepted, guess)));
}

// The name in a plain guess as the member typed it ("botty is it a murlok?"), or empty. The model that
// sorts questions can take a typo for another name
export function guessedName(message: string, botNames: string[]): string {
	let text = message.trim().toLowerCase();
	for (const name of botNames) {
		text = text.replace(new RegExp(`^(hey |hi |ok )?@?${name}\\b[\\s,:!]*`), '');
	}
	return text.match(/^(?:is it|is this|my guess is|my guess:|i guess)\s+(.+?)[\s?!.]*$/)?.[1] ?? '';
}

// Shorter names are too close to other words
const minTypoLength = 7;

// One letter wrong, missing, extra, or two swapped
function isOneTypoAway(a: string, b: string): boolean {
	let start = 0;
	while (start < a.length && a[start] === b[start]) {
		start++;
	}
	const [restA, restB] = [a.slice(start), b.slice(start)];
	return restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1)
		|| (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2));
}
