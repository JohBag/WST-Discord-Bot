import { MessageFlags } from 'discord.js';
import type { ButtonInteraction } from 'discord.js';
import { displayNameOf } from '../../core/interactions.js';
import type { AnyInteraction } from '../../core/interactions.js';
import { redrawAfterClick } from '../../core/live-post.js';
import log from '../../core/log.js';
import { createFromForm, retryForm } from './form.js';
import { handleManage, saveFromForm } from './manage.js';
import { livePost, onPost, updateVotePost, votePrefix } from './post.js';
import { loadVotes, pick, picksOf, saveVotes } from './store.js';
import type { Vote } from './store.js';

// Every button and form of the votes. A button without the prefix is on a vote from before 2026-12-30:
// its ID is the option's text
export async function handleVoteInteraction(interaction: AnyInteraction): Promise<void> {
	const old = !interaction.customId.startsWith(votePrefix);
	const [target, action, optionId] = old ? [onPost, 'pick'] : interaction.customId.slice(votePrefix.length).split(':');

	if (interaction.isModalSubmit()) {
		if (action === 'create') {
			await createFromForm(interaction);
		} else if (action === 'save') {
			await saveFromForm(interaction, target);
		}
		return;
	}
	if (action === 'retry') {
		await retryForm(interaction, target);
		return;
	}

	const voteId = target === onPost ? interaction.message.id : target;
	const store = loadVotes();
	const vote = store[voteId];
	if (!vote) {
		await interaction.reply({ content: 'This vote no longer exists.', flags: MessageFlags.Ephemeral });
		return;
	}
	// Not saved with the oldest votes, and needed to edit the post
	vote.channelId ??= interaction.channelId;
	if (action !== 'pick') {
		await handleManage(interaction, store, voteId, action);
		return;
	}
	if (!interaction.isButton()) {
		return;
	}
	const option = vote.options.find(o => old ? o.label === interaction.customId : String(o.id) === optionId);
	const problem = vote.closed ? 'Voting is closed.'
		: !option ? 'That option is no longer in the vote.'
		: vote.unnamedVoters?.includes(interaction.user.id) ? "You've already voted, and this vote was started before votes with hidden names could be changed."
		: undefined;
	if (problem) {
		await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
		// The post gets its Manage button even when the click didn't count
		if (old) {
			saveVotes(store);
			await updateVotePost(interaction.client, voteId);
		}
		return;
	}
	pick(vote, option!, interaction.user.id, displayNameOf(interaction));
	saveVotes(store);
	await redrawAfterClick(interaction as ButtonInteraction, livePost(voteId));
	// The post can't show them what they picked
	if (vote.hidden) {
		await interaction.followUp({ content: yourPicks(vote, interaction.user.id), flags: MessageFlags.Ephemeral })
			.catch(error => log.warn(`Couldn't tell a member what they picked: ${error}`));
	}
}

export function yourPicks(vote: Vote, userId: string): string {
	const picks = picksOf(vote, userId).map(o => o.label);
	return picks.length === 0 ? 'Your vote was taken back.' : `You picked: ${picks.join(', ')}`;
}
