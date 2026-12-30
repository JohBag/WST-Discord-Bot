import { ActionRowBuilder } from 'discord.js';
import type { MessageActionRowComponentBuilder } from 'discord.js';

// One row of buttons, or one menu
export function row(...components: MessageActionRowComponentBuilder[]): ActionRowBuilder<MessageActionRowComponentBuilder> {
	return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components);
}
