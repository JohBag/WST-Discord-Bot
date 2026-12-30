import { config } from './config.js';
import type { BaseInteraction } from 'discord.js';

// Who may do the officers' things: members with the Officer role (config.roles.officer)
export function isOfficerMember(member: { roles: { cache: { has(id: string): boolean } } } | null | undefined): boolean {
	return !!member?.roles.cache.has(config.roles.officer);
}

export function isOfficer(interaction: BaseInteraction): boolean {
	return interaction.inCachedGuild() && isOfficerMember(interaction.member);
}
