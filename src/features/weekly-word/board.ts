import { EmbedBuilder, escapeMarkdown } from 'discord.js';
import { config } from '../../core/config.js';
import { answers } from './store.js';
import type { GameStore, Round } from './store.js';
import { answerNames, lines, title } from './text.js';
import type { Word } from './words.js';

// The post with the week's questions, grouped by answer so it shows at a glance what's ruled out

// An embed's description holds 4096 characters
const maxLength = 4000;
const colors = { open: 0x0099FF, named: 0x3BA55D, notNamed: 0x95A5A6 };

export function boardEmbed(store: GameStore, word: Word): EmbedBuilder {
	const round = store.round!;
	const { ended } = round;
	const label = ended ? word.answer : word.category[0].toUpperCase() + word.category.slice(1);
	const head = !ended ? lines.announcement(word.category, config.weeklyWord.questionsPerDay)
		: ended.winner ? lines.named(ended.winner, word.answer, round.questions.length)
		: lines.notNamed(word.answer);
	return new EmbedBuilder()
		.setColor(!ended ? colors.open : ended.winner ? colors.named : colors.notNamed)
		.setTitle(`${title}: ${label}`)
		.setDescription([head, `**Questions asked: ${round.questions.length}**`, ...groups(round, maxLength - head.length - 50)].join('\n\n'))
		.setFooter({ text: `Score: Guild ${store.score.guild}, Botty ${store.score.botty}` });
}

// In a busy week long questions are cut shorter until everything fits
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
