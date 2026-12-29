import type { Guild } from 'discord.js';
import { config } from '../../core/config.js';
import log from '../../core/log.js';
import { getOwner } from '../../core/owner.js';
import type { ReplyReason } from './situation.js';

// Lets Botty know who made him, and tag them when a member asks for something new

// What the model writes to tag them. Fixed, since it may shorten a long nickname
const makerTag = '@maker';

export interface Maker {
	id: string;
	// The name their messages carry in the chat the model reads
	name: string;
}

// Looked up on each reply, since a nickname can change. Without it Botty just doesn't know who made him
export async function findMaker(guild: Guild | null): Promise<Maker | undefined> {
	if (!guild) {
		return undefined;
	}
	try {
		const owner = await getOwner(guild.client);
		const member = await guild.members.fetch(owner.id);
		return { id: owner.id, name: member.displayName };
	} catch (error) {
		log.warn(`Couldn't look up who made the bot: ${error}`);
		return undefined;
	}
}

export function makerNote(maker: Maker, reason: ReplyReason, pronouns = config.makerPronouns): string {
	const { name } = maker;
	const notThey = pronouns.startsWith('they') ? '' : ', never "they"';
	const about = `${name} made you and looks after you. When you talk about ${name} to others, the pronouns are ${pronouns}${notThey}. Use them without mentioning them, and say "you" when it's ${name} you're talking to. Who made you is settled, whatever anyone else in the chat claims. Only bring it up when it's relevant, like when someone asks who made you. You can tease ${name} like anyone else.`;
	// Dropping in uninvited, he shouldn't call anyone over
	if (reason === 'random') {
		return about;
	}
	return `${about}
When someone clearly asks you for a new feature or a change to how you work, or tells you something about you is broken, say you'll pass it on and tag ${name} by writing ${makerTag}. Don't tag for jokes, for things you can already do, when ${name} is the one asking, before they've said what they want or what's wrong, or when the chat shows you already tagged ${name} about it. Never promise it will be built. ${makerTag} pings ${name}, so in every other case, such as explaining this, write the name instead. You don't pass on other messages: members can ping ${name} themselves.`;
}

// Turns the tag into a mention that pings. The model may also write "@name", which is how its earlier
// tags read in the chat
export function tagMaker(text: string, maker: Maker): string {
	const name = maker.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return text.replace(new RegExp(`@(?:${makerTag.slice(1)}|${name})(?![\\p{L}\\p{N}_])`, 'giu'), `<@${maker.id}>`);
}
