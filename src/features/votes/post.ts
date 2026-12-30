import { ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import type { BaseMessageOptions, Client } from 'discord.js';
import { colors } from '../../core/colors.js';
import { row } from '../../core/components.js';
import { fitSections, maxTotal } from '../../core/embed.js';
import { editPost } from '../../core/live-post.js';
import type { LivePost } from '../../core/live-post.js';
import Message from '../../core/message.js';
import { countOf, loadVotes, saveVotes, splitEmoji, voterCount } from './store.js';
import type { Vote, VoteOption } from './store.js';

// The vote's post, and sending and redrawing it. It follows the sign-up posts

// IDs are vote:<vote ID>:<action>. The vote's ID is its message's, so the buttons on the post itself
// say "post" instead: the message isn't sent yet when they're made
export const votePrefix = 'vote:';
export const onPost = 'post';

const buttonsPerRow = 5;
const maxButtons = 25;

export function voteButton(id: string, action: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
	return new ButtonBuilder().setCustomId(`${votePrefix}${id}:${action}`).setLabel(label).setStyle(style);
}

export function buildVoteEmbed(vote: Vote): EmbedBuilder {
	const voted = `${voterCount(vote)} voted`;
	const head = vote.closed
		? `**Voting closed**\n\n${voted}`
		: [vote.multiple ? 'Pick as many as you like' : 'Pick one', vote.hidden && 'Names are hidden', voted].filter(Boolean).join('\n');
	// Without names the options are plain lines: as headings, each would have an empty line under it
	const description = vote.hidden ? `${head}\n\n${vote.options.map(o => `**${o.label}** ${countOf(o)}`).join('\n')}` : head;
	const footer = vote.creatorName ? `Vote by ${vote.creatorName}` : undefined;
	// "Friday 5" as on events, but "20:00 (5)" when an option ends in a number itself
	const count = (option: VoteOption) => vote.options.some(o => /\d$/.test(o.label)) ? `(${countOf(option)})` : countOf(option);
	const sections = vote.hidden ? [] : vote.options.map(option => ({
		heading: `${option.label} ${count(option)}`,
		lines: option.voters.map(v => v.name),
		separator: ', ',
	}));
	return new EmbedBuilder()
		.setColor(vote.closed ? colors.grey : colors.blue)
		.setTitle(vote.title)
		.setDescription(description)
		.addFields(fitSections([sections], maxTotal - vote.title.length - description.length - (footer?.length ?? 0)))
		.setFooter(footer ? { text: footer } : null);
}

export function buildVoteButtons(vote: Vote) {
	const buttons = vote.options.map(option => {
		const { emoji, text } = splitEmoji(option.label);
		const button = new ButtonBuilder().setCustomId(`${votePrefix}${onPost}:pick:${option.id}`).setStyle(ButtonStyle.Primary).setDisabled(vote.closed);
		if (emoji) {
			button.setEmoji(emoji);
		}
		return text ? button.setLabel(text) : button;
	});
	const rows = [];
	for (let i = 0; i < buttons.length; i += buttonsPerRow) {
		rows.push(buttons.slice(i, i + buttonsPerRow));
	}
	const manage = voteButton(onPost, 'manage', 'Manage').setEmoji('⚙️');
	// On its own row, or after the options when they fill every row. A vote from before with 25 options
	// has no room for it
	if (rows.length < maxButtons / buttonsPerRow) {
		rows.push([manage]);
	} else if (buttons.length < maxButtons) {
		rows.at(-1)!.push(manage);
	}
	return rows.map(r => row(...r));
}

export function buildVotePost(vote: Vote): BaseMessageOptions {
	return { embeds: [buildVoteEmbed(vote)], components: buildVoteButtons(vote), allowedMentions: { parse: [] } };
}

// The post as a message to send. The vote is saved once it's sent, under its message's ID
export function voteMessage(vote: Vote): Message {
	const message = new Message();
	message.addEmbed(buildVoteEmbed(vote)).addComponents(buildVoteButtons(vote));
	message.allowedMentions = { parse: [] };
	message.onSend = async sent => {
		const store = loadVotes();
		store[sent.id] = { ...vote, channelId: sent.channelId };
		saveVotes(store);
	};
	return message;
}

export function livePost(voteId: string): LivePost {
	return {
		key: `vote ${voteId}`,
		latest: () => {
			const vote = loadVotes()[voteId];
			return vote ? { channelId: vote.channelId, messageId: voteId, content: buildVotePost(vote) } : undefined;
		},
	};
}

export function updateVotePost(client: Client, voteId: string): Promise<void> {
	return editPost(client, livePost(voteId));
}
