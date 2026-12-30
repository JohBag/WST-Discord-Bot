import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { openVoteForm } from '../features/votes/form.js';
import type { BotCommand } from '../types.js';

export default {
	data: new SlashCommandBuilder()
		.setName('vote')
		.setDescription('Start a vote')
		.setContexts(InteractionContextType.Guild),
	// Opens a form, which has to be the first reply
	defer: false,
	async execute(interaction: ChatInputCommandInteraction) {
		await openVoteForm(interaction);
	},
} satisfies BotCommand;
