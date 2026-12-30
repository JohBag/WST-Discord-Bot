import { ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import type { ButtonInteraction, ChatInputCommandInteraction, ModalSubmitInteraction, StringSelectMenuInteraction } from 'discord.js';
import { eventPrefix } from './post.js';

// What the sign-up buttons, the Manage panel and the forms share

export type ComponentInteraction = ButtonInteraction | StringSelectMenuInteraction;
export type AnyInteraction = ComponentInteraction | ModalSubmitInteraction;

export function button(id: string, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
	return new ButtonBuilder().setCustomId(eventPrefix + id).setLabel(label).setStyle(style);
}

// The member's name in this server, saved with what they do
export function displayNameOf(interaction: AnyInteraction | ChatInputCommandInteraction): string {
	return (interaction.inCachedGuild() ? interaction.member.displayName : undefined) ?? interaction.user.globalName ?? interaction.user.username;
}

// Updates the private message a click or form came from, or answers with a new one
export async function show(interaction: AnyInteraction, content: object): Promise<void> {
	if (interaction.isModalSubmit() && !interaction.isFromMessage()) {
		await interaction.reply({ embeds: [], ...content, flags: MessageFlags.Ephemeral });
		return;
	}
	await (interaction as ComponentInteraction).update({ embeds: [], ...content });
}
