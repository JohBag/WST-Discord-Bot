import { MessageFlags } from 'discord.js';
import type { ButtonInteraction, ChatInputCommandInteraction, ModalSubmitInteraction, StringSelectMenuInteraction } from 'discord.js';

// What features with buttons, private panels and forms share

export type ComponentInteraction = ButtonInteraction | StringSelectMenuInteraction;
export type AnyInteraction = ComponentInteraction | ModalSubmitInteraction;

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
