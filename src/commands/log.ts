import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { postLog } from '../features/warcraft-logs/auto-post.js';
import { reportCode } from '../features/warcraft-logs/raids.js';
import UserError from '../core/user-error.js';
import type { BotCommand } from '../types.js';

export default {
	data: new SlashCommandBuilder()
		.setName('log')
		.setDescription('Post a raid log from Warcraft Logs. Guild logs are posted by themselves')
		.setContexts(InteractionContextType.Guild)
		.addStringOption(option =>
			option.setName('link')
				.setDescription('Link to the log, or its ID')
				.setRequired(true)),
	async execute(interaction: ChatInputCommandInteraction) {
		const code = reportCode(interaction.options.getString('link', true));
		if (!code) {
			throw new UserError("That doesn't look like a Warcraft Logs link. It should look like https://www.warcraftlogs.com/reports/ followed by the log's ID.");
		}
		return postLog(interaction.client, code, interaction.channelId);
	},
} satisfies BotCommand;
