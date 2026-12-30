import { EmbedBuilder, escapeMarkdown } from 'discord.js';
import { config } from '../../core/config.js';
import { answers, countedQuestions } from './store.js';
import type { GameStore, Round } from './store.js';
import { answerNames, lines, title } from './text.js';
import type { Word } from './words.js';

// The post with a word's questions, grouped by answer so it shows at a glance what's ruled out

// An embed's description holds 4096 characters
const maxLength = 4000;
const colors = { open: 0x0099FF, named: 0x3BA55D, notNamed: 0x95A5A6 };

export function boardEmbed(store: GameStore, word: Word): EmbedBuilder {
	const round = store.round!;
	const { ended } = round;
	const head = !ended ? lines.announcement(config.weeklyWord.questionsPerDay, round.endsAt)
		: ended.winner ? lines.named(ended.winner, word.answer, countedQuestions(round).length)
		: lines.notNamed(word.answer);
	return new EmbedBuilder()
		.setColor(!ended ? colors.open : ended.winner ? colors.named : colors.notNamed)
		.setTitle(ended ? `${title}: ${word.answer}` : title)
		.setDescription([head, `**Questions asked: ${countedQuestions(round).length}**`, ...groups(round, maxLength - head.length - 50)].join('\n\n'))
		.setFooter({ text: `Score: Guild ${store.score.guild}, Botty ${store.score.botty}` });
}

// When there are many, long questions are cut shorter until everything fits
function groups(round: Round, room: number): string[] {
	for (const cut of [120, 80, 60, 45, 30, 20]) {
		const blocks = answers.flatMap(answer => {
			const asked = round.questions.filter(q => q.answer === answer);
			return asked.length > 0 ? [[`**${answerNames[answer]}**`, ...asked.map(q => shorten(q.text, cut))].join('\n')] : [];
		});
		if (blocks.join('\n\n').length <= room) {
			return blocks;
		}
	}
	return [];
}

function shorten(text: string, max: number): string {
	return escapeMarkdown(text.length > max ? `${text.slice(0, max - 1)}…` : text);
}
