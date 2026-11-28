import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageType, PermissionFlagsBits } from 'discord.js';
import { countable, day, renderPage, snowflakeTime, tally, visibility } from './channel-stats-report.js';
import type { Role } from './channel-stats-report.js';

const now = Date.parse('2026-11-28T12:00:00Z');

test('tally counts each window and leaves out messages older than a year', () => {
	const result = tally([
		{ time: now - 1 * day, authorId: 'a', bot: false },
		{ time: now - 10 * day, authorId: 'a', bot: false },
		{ time: now - 50 * day, authorId: 'b', bot: false },
		{ time: now - 100 * day, authorId: 'c', bot: false },
		{ time: now - 200 * day, authorId: 'botty', bot: true },
		{ time: now - 400 * day, authorId: 'd', bot: false },
	], now);
	assert.deepEqual(result, {
		messages30: 2,
		messages90: 3,
		messages365: 5,
		posters90: 2,
		topPosterShare: 2 / 4,
		botShare: 1 / 5,
	});
});

test('tally leaves the shares out of an empty channel', () => {
	const result = tally([], now);
	assert.equal(result.messages365, 0);
	assert.equal(result.topPosterShare, undefined);
	assert.equal(result.botShare, undefined);
});

test('bots and webhooks are not posters', () => {
	const result = tally([{ time: now - day, authorId: 'hook', bot: true }], now);
	assert.equal(result.posters90, 0);
	assert.equal(result.botShare, 1);
	assert.equal(result.topPosterShare, undefined);
});

const timestamp = '2026-11-01T00:00:00.000Z';

test('messages and replies people write are counted', () => {
	assert.deepEqual(countable({ type: MessageType.Default, timestamp, author: { id: 'a' } }), { time: Date.parse(timestamp), authorId: 'a', bot: false });
	assert.equal(countable({ type: MessageType.Reply, timestamp, author: { id: 'a' } })?.bot, false);
});

test('join, boost and pin notices under a member\'s name are not counted', () => {
	for (const type of [MessageType.UserJoin, MessageType.GuildBoost, MessageType.ChannelPinnedMessage, MessageType.ThreadCreated]) {
		assert.equal(countable({ type, timestamp, author: { id: 'a' } }), undefined);
	}
});

test('slash command answers and webhook posts count as bots', () => {
	assert.equal(countable({ type: MessageType.ChatInputCommand, timestamp, author: { id: 'botty', bot: true } })?.bot, true);
	assert.equal(countable({ type: MessageType.Default, timestamp, author: { id: 'hook' }, webhook_id: 'hook' })?.bot, true);
});

const guildId = '100';
const view = String(PermissionFlagsBits.ViewChannel);
const roles: Role[] = [
	{ id: guildId, name: '@everyone', permissions: view, position: 0, managed: false },
	{ id: '2', name: 'Member', permissions: '0', position: 1, managed: false },
	{ id: '1', name: 'Officer', permissions: '0', position: 5, managed: false },
	{ id: '3', name: 'Botty', permissions: '0', position: 6, managed: true },
	{ id: '4', name: 'Admin', permissions: String(PermissionFlagsBits.Administrator), position: 7, managed: false },
	{ id: '6', name: 'Raider', permissions: '0', position: 3, managed: false },
];

test('a channel without overwrites is visible to everyone', () => {
	assert.deepEqual(visibility([], roles, guildId), { everyone: true, roles: [] });
});

test('a hidden channel lists the roles let in, highest first, without bot or admin roles', () => {
	const result = visibility([
		{ id: guildId, type: 0, allow: '0', deny: view },
		{ id: '2', type: 0, allow: view, deny: '0' },
		{ id: '1', type: 0, allow: view, deny: '0' },
		{ id: '3', type: 0, allow: view, deny: '0' },
		{ id: '42', type: 1, allow: view, deny: '0' },
	], roles, guildId);
	assert.deepEqual(result, { everyone: false, roles: ['Officer', 'Member', '1 member'] });
});

test('a role denied in a channel @everyone can see is listed as shut out', () => {
	assert.deepEqual(visibility([{ id: '2', type: 0, allow: '0', deny: view }], roles, guildId), { everyone: true, roles: ['Member'] });
});

test('when @everyone has no view permission, the roles that have it see the channel', () => {
	const gated: Role[] = [
		{ id: guildId, name: '@everyone', permissions: '0', position: 0, managed: false },
		{ id: '2', name: 'Member', permissions: view, position: 2, managed: false },
		{ id: '5', name: 'Visitor', permissions: '0', position: 1, managed: false },
	];
	assert.deepEqual(visibility([], gated, guildId), { everyone: false, roles: ['Member'] });
});

test('snowflakeTime reads when an ID was made', () => {
	// Discord's documented example ID
	assert.equal(new Date(snowflakeTime('175928847299117063')).toISOString(), '2016-04-30T11:18:25.796Z');
});

test('the page keeps a channel name from closing its data block', () => {
	const page = renderPage({ guild: 'Test', generatedAt: new Date(now).toISOString(), threadsSeen: 0, privateThreadsListed: true, channels: [{
		id: '1', name: '</script><b>', kind: 'text', category: 'General', order: [0, 0], created: '2020-01-01T00:00:00.000Z',
		readable: true, messages30: 0, messages90: 0, messages365: 0, posters90: 0, threads365: 0, visibility: { everyone: true, roles: [] },
	}] });
	assert.equal(page.match(/<\/script>/g)?.length, 2);
	assert.match(page, /<title>Channel Activity<\/title>/);
});
