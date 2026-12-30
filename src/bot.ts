// Must stay the first import
import './core/clear-log.js';
import { Client, Collection, GatewayIntentBits, Partials } from 'discord.js';
import { secrets } from './core/config.js';
import * as events from './events/index.js';
import * as commands from './commands/index.js';
import log from './core/log.js';
import type { BotCommand, BotEvent } from './types.js';

const client = new Client({
	intents: [
		GatewayIntentBits.Guilds,
		GatewayIntentBits.GuildMessages,
		GatewayIntentBits.GuildMessageTyping,
		GatewayIntentBits.GuildMembers,
		GatewayIntentBits.GuildPresences,
		GatewayIntentBits.MessageContent,
		GatewayIntentBits.GuildVoiceStates,
		// Who clicks Interested in the Events tab
		GatewayIntentBits.GuildScheduledEvents,
	],
	// Without these, an Interested click from a member or entry not in the cache (an offline member,
	// say) and a deleted post from before the last restart aren't reported at all
	partials: [Partials.User, Partials.GuildScheduledEvent, Partials.Message],
});

function safeHandler(handler: (...args: any[]) => Promise<void>) {
	return async (...args: any[]) => {
		try {
			await handler(...args);
		} catch (error) {
			log.error(`Error in safe handler: ${error}`);
		}
	};
}

for (const event of Object.values(events) as BotEvent[]) {
	const handler = safeHandler(event.execute);

	if (event.once) {
		client.once(event.name, handler);
	} else {
		client.on(event.name, handler);
	}

	log(`Loaded event: ${event.name}`);
}

// Load commands
client.commands = new Collection<string, BotCommand>();
for (const command of Object.values(commands) as BotCommand[]) {
	client.commands.set(command.data.name, command);
	log(`Loaded command: ${command.data.name}`);
}

process.on('unhandledRejection', (reason, promise) => {
	log.error(`Unhandled Rejection at: ${promise}, reason: ${reason}`);
});

process.on('uncaughtException', (error) => {
	log.error(`Uncaught Exception: ${error}`);
});

client.login(secrets.discord.botToken).catch(error => {
	log.error(`Failed to login: ${error}`);
});
