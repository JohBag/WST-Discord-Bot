import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import type { Client } from 'discord.js';
import { config } from '../../core/config.js';
import log from '../../core/log.js';
import { endOf } from './calendar.js';
import { loadEvents, saveEvents } from './store.js';
import type { RaidEvent } from './store.js';

// An hour before the start, a reply to the post pings everyone signed up, Late or Tentative
// (decided 2026-11-15: one channel message, no direct messages). It is deleted once the event has
// ended, or as soon as it is wrong: the event cancelled or moved (2026-11-22)

const defaultMinutes = 60;

export function reminderMinutes(): number {
	return config.events?.reminderMinutes ?? defaultMinutes;
}

// Due once the reminder time has come and until the start. An event posted after its reminder time
// gets none: everyone on it has only just answered
export function reminderDue(event: RaidEvent, now = Date.now()): boolean {
	const at = event.start - reminderMinutes() * 60 * 1000;
	return !event.cancelled && !event.noReminder && !event.reminded && !!event.messageId && now >= at && now < event.start && event.createdAt < at;
}

// "an hour" or "30 minutes", for the form and Manage
export function reminderLead(): string {
	const minutes = reminderMinutes();
	return minutes === 60 ? 'an hour' : `${minutes} minutes`;
}

export function reminderPings(event: RaidEvent): string[] {
	return event.signups
		.filter(s => s.status === 'signed' || s.status === 'late' || s.status === 'tentative')
		.sort((a, b) => a.number - b.number)
		.map(s => s.userId);
}

export function reminderText(event: RaidEvent, pings: string[]): string {
	const line = `**${event.title}** starts <t:${Math.floor(event.start / 1000)}:R>.`;
	return pings.length > 0 ? [line, pings.map(id => `<@${id}>`).join(' ')].join('\n') : line;
}

// A message may mention at most 100 people and hold 2000 characters, so a big event's pings go in
// several. The first says what it's about. With nobody signed up it still goes out, without pings,
// so the channel gets the heads-up
export function reminderMessages(event: RaidEvent, pings: string[]): { content: string; users: string[] }[] {
	if (pings.length === 0) {
		return [{ content: reminderText(event, []), users: [] }];
	}
	const perMessage = 60;
	const messages = [];
	for (let i = 0; i < pings.length; i += perMessage) {
		const users = pings.slice(i, i + perMessage);
		messages.push({ content: i === 0 ? reminderText(event, users) : users.map(id => `<@${id}>`).join(' '), users });
	}
	return messages;
}

export async function sendReminders(client: Client, now = Date.now()): Promise<void> {
	for (const id of Object.keys(loadEvents())) {
		const event = loadEvents()[id];
		if (!event || !reminderDue(event, now)) {
			continue;
		}
		// Marked first, so a failed send isn't tried again every minute
		const store = loadEvents();
		store[id].reminded = true;
		saveEvents(store);
		const pings = reminderPings(event);
		const sent: string[] = [];
		try {
			const channel = await client.channels.fetch(event.channelId);
			if (channel?.isSendable()) {
				for (const [i, message] of reminderMessages(event, pings).entries()) {
					const reply = await channel.send({
						content: message.content,
						reply: i === 0 ? { messageReference: event.messageId!, failIfNotExists: false } : undefined,
						allowedMentions: { users: message.users },
					});
					sent.push(reply.id);
				}
				log(`Reminded ${pings.length} about ${event.title}`);
			}
		} catch (error) {
			log.error(`Reminder for ${event.title} failed: ${error}`);
		}
		// Saved even after a failure partway, so the ones that went out are still cleared
		if (sent.length > 0) {
			const after = loadEvents();
			if (after[id]) {
				after[id].reminderMessageIds = [...after[id].reminderMessageIds ?? [], ...sent];
				saveEvents(after);
			}
		}
	}
}

// ---- Clearing old reminders ----

// A reminder is out of date once the event has ended, was cancelled or got a new start (which
// re-arms the reminder, so a reminder that is no longer marked sent belongs to the old start)
export function remindersStale(event: RaidEvent, now = Date.now()): boolean {
	return (event.reminderMessageIds?.length ?? 0) > 0 && (event.cancelled || !event.reminded || now >= endOf(event));
}

// Errors that trying again won't fix: the message or channel is gone, or Botty can no longer see it
const permanent = new Set<number>([RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownChannel, RESTJSONErrorCodes.MissingAccess]);

// How long after the end a reminder that keeps failing to delete is still tried
const giveUpAfter = 24 * 60 * 60 * 1000;

function isPermanent(error: unknown): boolean {
	return error instanceof DiscordAPIError && typeof error.code === 'number' && permanent.has(error.code);
}

// Tries to delete the messages and returns the ones to try again on the next tick
async function deleteReminder(client: Client, event: RaidEvent, ids: string[]): Promise<string[]> {
	let channel;
	try {
		channel = await client.channels.fetch(event.channelId);
	} catch (error) {
		log.error(`Deleting the reminder for ${event.title} failed: ${error}`);
		return isPermanent(error) ? [] : ids;
	}
	if (!channel?.isTextBased() || !('messages' in channel)) {
		log.warn(`Deleting the reminder for ${event.title}: its channel is gone`);
		return [];
	}
	// A quiet thread is often archived by the end, and nothing in it can be deleted until it's open
	if (channel.isThread() && channel.archived && !channel.locked) {
		await channel.setArchived(false).catch((error: unknown) => log.warn(`Couldn't open the thread of ${event.title}: ${error}`));
	}
	const retry: string[] = [];
	for (const messageId of ids) {
		try {
			await channel.messages.delete(messageId);
		} catch (error) {
			// Deleted by hand is already done
			if (!(error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage)) {
				log.error(`Deleting a reminder message for ${event.title} failed: ${error}`);
				if (!isPermanent(error)) {
					retry.push(messageId);
				}
			}
		}
	}
	if (retry.length < ids.length) {
		log(`Deleted the reminder for ${event.title}`);
	}
	return retry;
}

// Deletes every out-of-date reminder. Run by the event timer, and straight after an edit or a
// cancel so they go at once. A message that failed for a reason that may pass is tried again on the
// next tick, until a day after the end
export async function clearStaleReminders(client: Client, now = Date.now()): Promise<void> {
	const stale = Object.values(loadEvents()).filter(event => remindersStale(event, now));
	for (const event of stale) {
		const ids = event.reminderMessageIds!;
		const retry = now < endOf(event) + giveUpAfter ? await deleteReminder(client, event, ids) : [];
		if (retry.length === ids.length && now >= endOf(event) + giveUpAfter) {
			log.warn(`Gave up deleting the reminder for ${event.title}`);
		}
		// The ones dealt with are forgotten. Read again, since other changes may have saved meanwhile
		const store = loadEvents();
		const saved = store[event.id];
		if (saved?.reminderMessageIds) {
			const left = saved.reminderMessageIds.filter(id => !ids.includes(id) || retry.includes(id));
			if (left.length > 0) {
				saved.reminderMessageIds = left;
			} else {
				delete saved.reminderMessageIds;
			}
			saveEvents(store);
		}
	}
}
