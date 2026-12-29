import log from '../../core/log.js';
import { config, secrets } from '../../core/config.js';
import { ChatInputCommandInteraction } from 'discord.js';
import type { Message, MessageMentions } from 'discord.js';
import type { ReplyReason } from './situation.js';

// Whether to reply and why, or null to stay quiet
export default function shouldRespond(interaction: Message | ChatInputCommandInteraction, reactChance: number): ReplyReason | null {
	if (interaction instanceof ChatInputCommandInteraction) {
		return 'direct';
	}

	if (interaction.author.bot) {
		return null;
	}

	if (isInBlacklistedChannel(interaction.channelId)) {
		return null;
	}

	if (isAddressed(interaction)) {
		log('Pinged, named or replied to');
		return 'direct';
	}

	// In channels where the bot answers without being named, a message can be meant for it unless it's
	// aimed at someone else. Whether it is gets decided from the conversation, just before replying
	if (reactChance === 1) {
		if (isForSomeoneElseThanBot(interaction)) {
			log('Not responding: the message is for someone else');
			return null;
		}
		return 'direct';
	}

	if (isRandomResponse(reactChance)) {
		log(`Random reply (${reactChance * 100}% chance)`);
		return 'random';
	}

	return null;
}

// Pinged or replied to, which is always meant for the bot, whether or not the reply pings
export function isPinged(message: Message): boolean {
	return hasBotMention(message.mentions) || message.mentions.repliedUser?.id === secrets.discord.appId;
}

// Or named, which can also be talking about it. That's decided from the conversation, just before replying
function isAddressed(message: Message): boolean {
	return isPinged(message) || isMentionedByName(message.content);
}

function isForSomeoneElseThanBot(message: Message): boolean {
	const others = [...message.mentions.users.keys(), message.mentions.repliedUser?.id];
	return isForSomeoneElse(message.author.id, others, secrets.discord.appId!);
}

// Whether a message is meant for the bot, the way a direct reply decides it, without the random chance
export function isToBot(message: Message, reactChance: number): boolean {
	if (message.author.bot) {
		return false;
	}
	return isAddressed(message) || (reactChance === 1 && !isForSomeoneElseThanBot(message));
}

// Whether a message replies to or pings someone other than its author and the bot
export function isForSomeoneElse(authorId: string, mentionedIds: (string | undefined)[], botId: string): boolean {
	return mentionedIds.some(id => id !== undefined && id !== authorId && id !== botId);
}

function isInBlacklistedChannel(channelId: string): boolean {
	return channelId in config.blacklist;
}

function hasBotMention(mentions: MessageMentions): boolean {
	return mentions.users.size > 0 && mentions.users.has(secrets.discord.appId!);
}

// A link to a channel with the bot's name in it isn't naming the bot
export function isMentionedByName(content: string): boolean {
	const text = content.toLowerCase().replace(/#\S+/g, '');
	return config.nicknames.some(name => text.includes(name));
}

function isRandomResponse(reactChance: number): boolean {
	if (reactChance === 0) {
		return false;
	}
	if (reactChance === 1) {
		return true;
	}

	const rng = Math.random();
	return rng > (1 - reactChance);
}
