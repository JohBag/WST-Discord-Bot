import { escapeMarkdown } from 'discord.js';
import type { Answer } from './store.js';
import type { Category } from './words.js';

// Everything the guessing game posts

export const title = 'Guess the Word';

export const answerNames: Record<Answer, string> = { yes: 'Yes', no: 'No', sometimes: 'Sometimes', unclear: 'Unclear' };

const withArticle: Record<Category, string> = {
	creature: 'a creature',
	character: 'a character',
	place: 'a place',
	item: 'an item',
	spell: 'a spell',
};

// Said after a question that didn't count, when questions are limited
const stillToday = (perDay: number) => perDay > 0 ? ' You can still ask today.' : '';

export const lines = {
	announcement: (category: Category, perDay: number) => `I've picked ${withArticle[category]} from Warcraft. Ask me yes/no questions here in chat${perDay === 1 ? ', one each per day' : perDay > 1 ? `, ${perDay} each per day` : ''}. A guess is a question too, like "Is it Hogger?" Name it by the end of Sunday, or I win.`,
	named: (member: string, answer: string, count: number) => `**${escapeMarkdown(member)}** named it on question ${count}! The answer was **${answer}**. Fine, the guild wins this one.`,
	notNamed: (answer: string) => `Time's up, and nobody named it! The answer was **${answer}**. One point to me.`,
	other: (perDay: number) => `Make it a yes/no question and I'll answer it.${stillToday(perDay)}`,
	name: (perDay: number) => `Nice try! I don't answer questions about the name or its spelling, in any language.${stillToday(perDay)}`,
	several: () => 'One thing at a time! That didn\'t count, so pick one and ask me again.',
	askedToday: (next: number) => `You've already asked your question today. You get another one <t:${Math.floor(next / 1000)}:R>.`,
	failed: 'Sorry, I missed that one! It didn\'t count, so ask me again.',
	boardLink: (url: string) => `[See all questions](${url})`,
};
