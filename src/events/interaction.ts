import { MessageFlags } from 'discord.js';
import type { Interaction, RepliableInteraction } from 'discord.js';
import log from '../core/log.js';
import getUsername from '../core/get-username.js';
import { handlePanelInteraction, panelPrefix } from '../features/music/panel.js';
import { charactersPrefix, handleCharacterInteraction } from '../features/characters/character-panel.js';
import { handleEventInteraction } from '../features/events/actions.js';
import { eventPrefix } from '../features/events/post.js';
import { handleReminderInteraction, remindersPrefix } from '../features/reminders/actions.js';
import { handleVoteInteraction } from '../features/votes/actions.js';
import { votePrefix } from '../features/votes/post.js';
import UserError from '../core/user-error.js';
import type { BotEvent } from '../types.js';

// Answers a failed interaction: a new private reply, or the one already started
async function replyError(interaction: RepliableInteraction, content: string): Promise<void> {
	try {
		if (interaction.deferred) {
			await interaction.editReply({ content, components: [] });
		} else if (!interaction.replied) {
			await interaction.reply({ content, flags: MessageFlags.Ephemeral });
		}
	} catch (error) {
		log.error(`Failed to send error reply: ${error}`);
	}
}

// Which feature a button, menu or form belongs to, by how its ID starts
interface Route {
	prefix: string;
	name: string;
	handle: (interaction: any) => Promise<void>;
	// Takes menus only, so a vote option that happens to start with the prefix still counts as a vote
	menusOnly?: boolean;
	// What the member is told when it fails. Left out for a feature that tells them itself
	failed?: string;
}

const routes: Route[] = [
	{ prefix: panelPrefix, name: 'music panel', handle: handlePanelInteraction },
	{ prefix: charactersPrefix, name: 'character panel', handle: handleCharacterInteraction, failed: 'Something went wrong with your characters.' },
	{ prefix: eventPrefix, name: 'event sign-ups', handle: handleEventInteraction, failed: 'Something went wrong with that event.' },
	{ prefix: remindersPrefix, name: 'reminders', handle: handleReminderInteraction, menusOnly: true, failed: 'Something went wrong with that reminder.' },
];

// Buttons on votes from before 2026-12-30 have the option's text as their ID, so votes get every button
// no other feature claims
const voteRoute: Route = { prefix: votePrefix, name: 'votes', handle: handleVoteInteraction, failed: 'Something went wrong with that vote.' };

export default {
	name: 'interactionCreate',
	async execute(interaction: Interaction) {
		if (interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) {
			const route = routes.find(r => interaction.customId.startsWith(r.prefix) && (!r.menusOnly || interaction.isStringSelectMenu()))
				?? (interaction.isButton() || interaction.customId.startsWith(votePrefix) ? voteRoute : undefined);
			if (route) {
				try {
					await route.handle(interaction);
				} catch (error) {
					log.error(`Error in ${route.name} (${interaction.customId}): ${error}`);
					if (route.failed) {
						await replyError(interaction, route.failed);
					}
				}
				return;
			}
		}

		if (!interaction.isChatInputCommand() && !interaction.isUserContextMenuCommand()) {
			return;
		}

		const commandName = interaction.commandName;
		// Slash commands read as /name, right-click commands by their menu name
		const label = interaction.isChatInputCommand() ? `/${commandName}` : commandName;
		const command = interaction.client.commands.get(commandName);

		// A command that opens a form has 3 seconds to do it, so it doesn't wait for the name lookup
		if (command?.defer === false) {
			log(`${interaction.user.username} used ${label}`);
			try {
				await command.execute(interaction);
			} catch (error) {
				log.error(`Error executing ${label}: ${error}`);
				await replyError(interaction, `Something went wrong with ${label}.`);
			}
			return;
		}

		const username = await getUsername(interaction);
		log(`${username} used ${label}`);
		if (!command) {
			log.warn(`No command matching ${commandName} was found.`);
			return;
		}

		await interaction.deferReply({ flags: MessageFlags.Ephemeral });

		try {
			const reply = await command.execute(interaction);
			if (reply) {
				await interaction.editReply(typeof reply === 'string' ? { content: reply } : reply);
			} else {
				await interaction.deleteReply();
			}
		} catch (error) {
			const isUserError = error instanceof UserError;
			if (isUserError) {
				log(`${label} rejected: ${error.message}`);
			} else {
				log.error(`Error executing ${label}: ${error}`);
			}
			try {
				await interaction.editReply({ content: isUserError ? error.message : `Something went wrong with ${label}.` });
			} catch (replyError) {
				log.error(`Failed to send error reply: ${replyError}`);
			}
		}
	},
} satisfies BotEvent;
