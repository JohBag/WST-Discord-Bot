import { escapeMarkdown } from 'discord.js';
import type { Answer } from './store.js';

// Everything the guessing game posts

export const title = 'Guess the Word';

// The example in the announcement, which is never picked as the word
export const exampleGuess = 'Hogger';

export const answerNames: Record<Answer, string> = { yes: 'Yes', no: 'No', sometimes: 'Sometimes', unclear: 'Unclear' };

// Said after a question that didn't count, when questions are limited
const stillToday = (perDay: number) => perDay > 0 ? ' You can still ask today.' : '';

export const lines = {
	stillToday,
	announcement: (perDay: number, endsAt: number) => `I've picked something from Warcraft. Ask me yes/no questions here in chat${perDay === 1 ? ', one each per day' : perDay > 1 ? `, ${perDay} each per day` : ''}.${perDay > 0 ? ' A new word means a new question for everyone.' : ''} A guess is a question too, like "Is it ${exampleGuess}?" Name it by <t:${Math.floor(endsAt / 1000)}:f>, or I win.`,
	named: (member: string, answer: string, count: number) => `**${escapeMarkdown(member)}** named it on question ${count}! The answer was **${answer}**.`,
	notNamed: (answer: string) => `Time's up, and nobody named it! The answer was **${answer}**. One point to me.`,
	other: (perDay: number) => `Make it a yes/no question and I'll answer it.${stillToday(perDay)}`,
	name: (perDay: number) => `Nice try! I don't answer questions about the name or its spelling, in any language.${stillToday(perDay)}`,
	several: () => 'One thing at a time! That didn\'t count, so pick one and ask me again.',
	askedToday: (next: number) => `You've already asked your question today. You get another one <t:${Math.floor(next / 1000)}:R>.`,
	// For a question sent before the current word came
	lastWord: 'That was about the last word, so it didn\'t count. There\'s a new one now, so ask me again!',
	failed: 'Sorry, I missed that one! It didn\'t count, so ask me again.',
	// Sent to the bot's owner
	wordsLeft: (count: number) => `${title} has ${count} ${count === 1 ? 'word' : 'words'} left after this one.`,
	boardLink: (url: string) => `[See all questions](${url})`,
};
