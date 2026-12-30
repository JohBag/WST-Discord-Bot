import { PermissionFlagsBits } from 'discord.js';
import type { Client, SendableChannels } from 'discord.js';
import UserError from './user-error.js';

// The channel, once it's sure Botty can post embeds there. Otherwise a UserError saying what he needs
export async function channelToPostIn(client: Client<true>, channelId: string, where = 'this channel'): Promise<SendableChannels> {
	const channel = await client.channels.fetch(channelId).catch(() => null);
	const allowed = channel?.isSendable() && (!('permissionsFor' in channel)
		|| !!channel.permissionsFor(client.user)?.has([PermissionFlagsBits.ViewChannel, channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]));
	if (!allowed) {
		throw new UserError(`I can't post in ${where}. I need to see it, send messages and embed links there.`);
	}
	return channel;
}
