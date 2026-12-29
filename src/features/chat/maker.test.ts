import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makerNote, tagMaker } from './maker.js';

const maker = { id: '123', name: 'Thorvik' };

describe('makerNote', () => {
	it('should say who made the bot and which pronouns they use', () => {
		assert.match(makerNote(maker, 'direct', 'she/her'), /^Thorvik made you and looks after you\. When you talk about Thorvik to others, the pronouns are she\/her,/);
	});

	it('should only ask for a tag when someone is talking to the bot', () => {
		assert.match(makerNote(maker, 'direct', 'she/her'), /writing @maker\./);
		assert.doesNotMatch(makerNote(maker, 'random', 'she/her'), /@maker/);
	});
});

describe('makerNote pronouns', () => {
	it('should not rule out "they" for someone who goes by it', () => {
		assert.match(makerNote(maker, 'direct', 'she/her'), /she\/her, never "they"\./);
		assert.match(makerNote(maker, 'direct', 'they/them'), /the pronouns are they\/them\. Use/);
	});
});

describe('tagMaker', () => {
	it('should turn the tag into a mention', () => {
		assert.equal(tagMaker('Passing it on, @maker!', { id: '123', name: 'Thorvik | Mage' }), 'Passing it on, <@123>!');
	});

	it('should turn the name into a mention', () => {
		assert.equal(tagMaker('Passing it on, @Thorvik! Or @thorvik.', maker), 'Passing it on, <@123>! Or <@123>.');
	});

	it('should leave the name alone without an @, and longer names that start with it', () => {
		assert.equal(tagMaker('Thorvik and @Thorviking and @Thorvikö', maker), 'Thorvik and @Thorviking and @Thorvikö');
	});

	it('should handle names with spaces and symbols', () => {
		assert.equal(tagMaker('Hey @Thor (alt) [x]*, look', { id: '123', name: 'Thor (alt) [x]*' }), 'Hey <@123>, look');
	});
});
