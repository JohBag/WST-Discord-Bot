import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { systemBlocks, toClaudeMessages } from './claude.js';
import { buildSystemPrompt } from '../features/chat/situation.js';
import { describePause } from './conversation.js';
import type { ChatMessage } from './conversation.js';

const user = (author: string, content: string): ChatMessage => ({ author, content, fromBot: false });
const bot = (content: string): ChatMessage => ({ author: 'Botty', content, fromBot: true });

describe('systemBlocks', () => {
	it('should cache the part that never changes and nothing after it', () => {
		const at = (now: number) => systemBlocks(buildSystemPrompt('You are Botty.\n', 'direct', true, now), 'You are Botty.') as { text: string; cache_control?: unknown }[];
		const [first, second] = [at(Date.UTC(2026, 11, 29, 12, 0)), at(Date.UTC(2026, 11, 29, 12, 1))];
		assert.deepEqual(first[0], { type: 'text', text: 'You are Botty.', cache_control: { type: 'ephemeral' } });
		assert.deepEqual(first[0], second[0]);
		assert.equal(first[1].cache_control, undefined);
		assert.notEqual(first[1].text, second[1].text);
	});

	it('should send the prompt as it is when its start isn\'t the given one', () => {
		assert.equal(systemBlocks('Hello', 'Other'), 'Hello');
		assert.equal(systemBlocks('Hello'), 'Hello');
	});
});

describe('toClaudeMessages', () => {
	it('should prefix other people with their name but not the bot', () => {
		assert.deepEqual(toClaudeMessages([user('Fox', 'hi botty'), bot('Hello!'), user('Fox', 'thanks')]), [
			{ role: 'user', content: 'Fox: hi botty' },
			{ role: 'assistant', content: 'Hello!' },
			{ role: 'user', content: 'Fox: thanks' },
		]);
	});

	it('should merge people talking in a row into one turn', () => {
		assert.deepEqual(toClaudeMessages([user('Fox', 'wipe'), user('Pudding', 'again'), bot('Oof.'), bot('Try again.'), user('Fox', 'botty?')]), [
			{ role: 'user', content: 'Fox: wipe\nPudding: again' },
			{ role: 'assistant', content: 'Oof.\nTry again.' },
			{ role: 'user', content: 'Fox: botty?' },
		]);
	});

	it('should drop bot messages at the start and end', () => {
		assert.deepEqual(toClaudeMessages([bot('Earlier'), user('Fox', 'hi'), bot('Already answered')]), [
			{ role: 'user', content: 'Fox: hi' },
		]);
	});

	it('should say what a message replies to', () => {
		const reply: ChatMessage = { author: 'Fox', content: 'Just the one letter', fromBot: false, replyTo: { author: 'Olaf', content: 'i' } };
		assert.deepEqual(toClaudeMessages([reply]), [
			{ role: 'user', content: 'Fox (replying to Olaf: "i"): Just the one letter' },
		]);
	});

	it('should put pictures right after the line they came with', () => {
		const image = { mediaType: 'image/png' as const, data: 'abc' };
		const withPicture: ChatMessage = { author: 'Thor', content: 'look\n[picture]', fromBot: false, images: [image] };
		assert.deepEqual(toClaudeMessages([user('Fox', 'hi'), withPicture, user('Fox', 'lol')]), [
			{
				role: 'user', content: [
					{ type: 'text', text: 'Fox: hi\nThor: look\n[picture]' },
					{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'abc' } },
					{ type: 'text', text: 'Fox: lol' },
				],
			},
		]);
	});

	it('should mark a long pause before the message that ends it', () => {
		const hour = 60 * 60 * 1000;
		const afterPause: ChatMessage = { author: 'Pudding', content: 'new meme', fromBot: false, pauseBefore: 14 * hour + 10 * 60 * 1000 };
		assert.deepEqual(toClaudeMessages([user('Fox', 'old meme'), afterPause]), [
			{ role: 'user', content: 'Fox: old meme\n(14 hours later)\nPudding: new meme' },
		]);
	});

	it('should name the pause in hours under a day and in days after', () => {
		const hour = 60 * 60 * 1000;
		assert.equal(describePause(61 * 60 * 1000), '1 hour later');
		assert.equal(describePause(23 * hour), '23 hours later');
		assert.equal(describePause(26 * hour), '1 day later');
		assert.equal(describePause(50 * hour), '2 days later');
	});

	it('should return nothing when only the bot has spoken', () => {
		assert.deepEqual(toClaudeMessages([bot('Anyone there?')]), []);
	});
});
