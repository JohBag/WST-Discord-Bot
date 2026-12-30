import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import type { Client } from 'discord.js';
import { clearStaleReminders, sendReminders } from './reminders.js';
import { createEvent, loadEvents, saveEvents } from './store.js';
import type { RaidEvent } from './store.js';
import { fromWallClock } from '../../core/when.js';

// Sends and deletes against a stand-in for Discord, with the event store in a temporary folder so
// the real config/events.json is never touched

const hour = 60 * 60 * 1000;
const wednesday = fromWallClock(2026, 11, 18, 19, 30);

function raid(id: string, fields: Partial<RaidEvent> = {}): RaidEvent {
	return {
		...createEvent({ game: 'retail', kind: 'raid', title: `Raid ${id}`, description: '', start: wednesday, leaderId: 'l', leaderName: 'Leesha', channelId: 'c', guildId: 'g' }, wednesday - 5 * 24 * hour, id),
		messageId: 'post',
		...fields,
	};
}

function apiError(code: number, status: number): DiscordAPIError {
	return new DiscordAPIError({ code, message: 'error' }, code, status, 'DELETE', '/x', {});
}

// Messages in `gone` were deleted by hand, ones in `failing` fail with a server error that may pass,
// ones in `forbidden` with Missing Access
function fakeClient(failures: { gone?: string[]; failing?: string[]; forbidden?: string[] } = {}) {
	const sent: string[] = [];
	const deleted: string[] = [];
	let next = 1;
	const channel = {
		isSendable: () => true,
		isTextBased: () => true,
		isThread: () => false,
		send: async () => {
			const id = `r${next++}`;
			sent.push(id);
			return { id };
		},
		messages: {
			delete: async (id: string) => {
				if (failures.gone?.includes(id)) {
					throw apiError(RESTJSONErrorCodes.UnknownMessage, 404);
				}
				if (failures.failing?.includes(id)) {
					throw new Error('Service Unavailable');
				}
				if (failures.forbidden?.includes(id)) {
					throw apiError(RESTJSONErrorCodes.MissingAccess, 403);
				}
				deleted.push(id);
			},
		},
	};
	const client = { channels: { fetch: async () => channel } } as unknown as Client;
	return { client, sent, deleted };
}

describe('clearing reminders', () => {
	const home = process.cwd();
	let temp: string;

	before(() => {
		temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wst-reminders-'));
		fs.mkdirSync(path.join(temp, 'config'));
		process.chdir(temp);
	});

	after(() => {
		process.chdir(home);
		fs.rmSync(temp, { recursive: true, force: true });
	});

	it('should remember the reminder it sends and delete it once the event has ended', async () => {
		saveEvents({ a: raid('a') });
		const discord = fakeClient();
		await sendReminders(discord.client, wednesday - hour);
		assert.deepEqual(discord.sent, ['r1']);
		assert.deepEqual(loadEvents().a.reminderMessageIds, ['r1']);

		await clearStaleReminders(discord.client, wednesday + hour);
		assert.deepEqual(discord.deleted, []);
		await clearStaleReminders(discord.client, wednesday + 2 * hour);
		assert.deepEqual(discord.deleted, ['r1']);
		assert.equal(loadEvents().a.reminderMessageIds, undefined);
		assert.equal(loadEvents().a.reminded, true);
	});

	it('should delete only the out-of-date ones, and forget one already deleted by hand', async () => {
		const now = wednesday - 30 * 60 * 1000;
		saveEvents({
			cancelled: raid('cancelled', { reminded: true, cancelled: true, reminderMessageIds: ['c1', 'c2'] }),
			moved: raid('moved', { reminded: false, reminderMessageIds: ['m1'] }),
			current: raid('current', { reminded: true, reminderMessageIds: ['k1'] }),
		});
		const discord = fakeClient({ gone: ['c1'] });
		await clearStaleReminders(discord.client, now);
		assert.deepEqual(discord.deleted.sort(), ['c2', 'm1']);
		const store = loadEvents();
		assert.equal(store.cancelled.reminderMessageIds, undefined);
		assert.equal(store.moved.reminderMessageIds, undefined);
		assert.deepEqual(store.current.reminderMessageIds, ['k1']);
	});

	it('should try a message that failed again on the next tick, and drop one it may not delete', async () => {
		const ended = wednesday + 3 * hour;
		saveEvents({ a: raid('a', { reminded: true, reminderMessageIds: ['a1', 'a2', 'a3'] }) });
		const first = fakeClient({ failing: ['a1'], forbidden: ['a2'] });
		await clearStaleReminders(first.client, ended);
		// One failing doesn't stop the rest
		assert.deepEqual(first.deleted, ['a3']);
		assert.deepEqual(loadEvents().a.reminderMessageIds, ['a1']);

		const second = fakeClient();
		await clearStaleReminders(second.client, ended + 60 * 1000);
		assert.deepEqual(second.deleted, ['a1']);
		assert.equal(loadEvents().a.reminderMessageIds, undefined);
	});

	it('should give up on a reminder a day after the end', async () => {
		saveEvents({ a: raid('a', { reminded: true, reminderMessageIds: ['a1'] }) });
		const discord = fakeClient({ failing: ['a1'] });
		await clearStaleReminders(discord.client, wednesday + 2 * hour + 24 * hour);
		assert.deepEqual(discord.deleted, []);
		assert.equal(loadEvents().a.reminderMessageIds, undefined);
	});
});
