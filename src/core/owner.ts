import type { Client, User } from 'discord.js';

let ownerId: string | undefined;

// Whoever owns the bot's Discord application, so nobody's ID is in the repo
export async function getOwner(client: Client): Promise<User> {
	if (!ownerId) {
		const owner = (await client.application!.fetch()).owner;
		ownerId = (owner && 'ownerId' in owner ? owner.ownerId : owner?.id) ?? undefined;
	}
	if (!ownerId) {
		throw new Error('the application has no owner');
	}
	return client.users.fetch(ownerId);
}
