import { ButtonBuilder, ButtonStyle } from 'discord.js';
import type { Client } from 'discord.js';
import { colors } from '../../core/colors.js';
import { row } from '../../core/components.js';
import { countHeading } from '../../core/embed.js';
import { divider, fitLists, framedPost, listText, smallLine, text, textWithButton, titleLine } from '../../core/frame.js';
import type { FramedPost } from '../../core/frame.js';
import { editPost } from '../../core/live-post.js';
import type { LivePost } from '../../core/live-post.js';
import Message from '../../core/message.js';
import { countOf, loadVotes, saveVotes, voterCount } from './store.js';
import type { Vote } from './store.js';

// The vote's post, and sending and redrawing it. It follows the sign-up posts

// IDs are vote:<vote ID>:<action>. The vote's ID is its message's, so the buttons on the post itself
// say "post" instead: the message isn't sent yet when they're made
export const votePrefix = 'vote:';
export const onPost = 'post';

export function voteButton(id: string, action: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
	return new ButtonBuilder().setCustomId(`${votePrefix}${id}:${action}`).setLabel(label).setStyle(style);
}

export function buildVotePost(vote: Vote): FramedPost {
	const voted = `${voterCount(vote)} voted`;
	const head = [titleLine(vote.title), ...(vote.closed ? ['**Voting closed**', ''] : [vote.multiple ? 'Pick as many as you like' : 'Pick one']),
		...(vote.hidden && !vote.closed ? ['Names are hidden'] : []), voted].join('\n');
	const footer = vote.creatorName ? smallLine(`Vote by ${vote.creatorName}`) : undefined;
	const lists = fitLists([vote.options.map(option => ({
		heading: countHeading(option.label, countOf(option)),
		lines: vote.hidden ? [] : option.voters.map(v => v.name),
		separator: ', ',
	}))], head.length + (footer?.length ?? 0));
	const manage = voteButton(onPost, 'manage', 'Manage').setEmoji('⚙️');
	return framedPost(vote.closed ? colors.grey : colors.blue, [
		text(head),
		divider(),
		...lists.map((list, i) => textWithButton([list.heading, listText(list)].filter(Boolean).join('\n'),
			voteButton(onPost, `pick:${vote.options[i].id}`, 'Vote', ButtonStyle.Primary).setDisabled(vote.closed))),
		divider(),
		footer ? textWithButton(footer, manage) : row(manage),
	]);
}

// The post as a message to send. The vote is saved once it's sent, under its message's ID
export function voteMessage(vote: Vote): Message {
	const message = new Message().setPost(buildVotePost(vote));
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
