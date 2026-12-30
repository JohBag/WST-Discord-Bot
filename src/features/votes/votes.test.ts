import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { yourPicks } from './actions.js';
import { voteFromChat } from './chat-tool.js';
import { buildVoteForm, editForm, emojiToNames, namesToEmoji } from './form.js';
import { canManage, keepVotesQuestion, managePanel } from './manage.js';
import { readPost } from '../../core/frame-reader.js';
import { buildVotePost } from './post.js';
import { countOf, createVote, fromOldVote, maybeRenamed, parseOptions, pick, setOptions, voterCount } from './store.js';
import type { Vote } from './store.js';

function vote(fields: Partial<Vote> = {}, labels = ['Friday', 'Saturday', 'Sunday']): Vote {
	return { ...createVote({ title: 'Which day?', multiple: true, hidden: false, creatorId: '1', creatorName: 'Tovi' }, labels), ...fields };
}

const choose = (v: Vote, label: string, user: string) => pick(v, v.options.find(o => o.label === label)!, user, `Member ${user}`);
const counts = (v: Vote) => Object.fromEntries(v.options.map(o => [o.label, countOf(o)]));
const read = (v: Vote) => readPost(buildVotePost(v));

describe('picking', () => {
	it('adds a pick per option, and takes it back on a second click', () => {
		const v = vote();
		choose(v, 'Friday', '1');
		choose(v, 'Sunday', '1');
		choose(v, 'Friday', '2');
		assert.deepEqual(counts(v), { Friday: 2, Saturday: 0, Sunday: 1 });
		assert.equal(voterCount(v), 2);
		choose(v, 'Friday', '1');
		assert.deepEqual(counts(v), { Friday: 1, Saturday: 0, Sunday: 1 });
	});

	it('moves the pick when each member has one', () => {
		const v = vote({ multiple: false });
		choose(v, 'Friday', '1');
		choose(v, 'Sunday', '1');
		assert.deepEqual(counts(v), { Friday: 0, Saturday: 0, Sunday: 1 });
		choose(v, 'Sunday', '1');
		assert.equal(voterCount(v), 0);
	});

	it('tells a member what they picked when names are hidden', () => {
		const v = vote({ hidden: true });
		assert.equal(yourPicks(v, '1'), 'Your vote was taken back.');
		choose(v, 'Friday', '1');
		choose(v, 'Sunday', '1');
		assert.equal(yourPicks(v, '1'), 'You picked: Friday, Sunday');
	});
});

describe('the post', () => {
	it('shows counts, names and who started it, with a button for each option', () => {
		const v = vote();
		choose(v, 'Friday', '1');
		choose(v, 'Friday', '2');
		const post = read(v);
		assert.equal(post.title, '## Which day?');
		assert.equal(post.head, 'Pick as many as you like\n2 voted');
		assert.deepEqual(post.lists, [['**Friday** (2)', 'Member 1, Member 2'], ['**Saturday** (0)', ''], ['**Sunday** (0)', '']]);
		assert.equal(post.footer, '-# Vote by Tovi');
		assert.equal(post.color, 0x0099FF);
		assert.deepEqual(post.buttons.map(b => [b.label, b.custom_id]), [['Vote', 'vote:post:pick:1'], ['Vote', 'vote:post:pick:2'], ['Vote', 'vote:post:pick:3'], ['Manage', 'vote:post:manage']]);
	});

	it('shows no names when they are hidden, and the right count from 10 up', () => {
		const v = vote({ hidden: true, multiple: false });
		for (let i = 0; i < 12; i++) {
			choose(v, 'Friday', String(i));
		}
		const post = read(v);
		assert.equal(post.head, 'Pick one\nNames are hidden\n12 voted');
		assert.deepEqual(post.lists[0], ['**Friday** (12)', '']);
		assert.ok(!JSON.stringify(post).includes('Member'));
	});

	it('turns grey with its options off once closed, but keeps Manage', () => {
		const post = read(vote({ closed: true }));
		assert.equal(post.head, '**Voting closed**\n\n0 voted');
		assert.equal(post.color, 0x95A5A6);
		assert.deepEqual(post.buttons.map(b => !!b.disabled), [true, true, true, false]);
	});

	it('stays within what Discord allows with the most options, long names and many votes', () => {
		const v = vote({ title: 't'.repeat(256) }, Array.from({ length: 11 }, (_, i) => `${i} ${'x'.repeat(76)}`));
		assert.equal(read(v).blocks, 40);
		for (const option of v.options) {
			for (let i = 0; i < 80; i++) {
				pick(v, option, String(i), 'n'.repeat(32));
			}
		}
		assert.ok(read(v).characters <= 4000, `${read(v).characters}`);
		assert.match(read(v).lists[0][1], /, \+\d+ more$/);
	});

	it('keeps Manage on a vote saved without who started it', () => {
		const buttons = read(vote({ creatorName: undefined })).buttons;
		assert.equal(buttons.at(-1)!.custom_id, 'vote:post:manage');
	});
});

describe('typed options', () => {
	it('keeps their order, numbers too, and drops empty and repeated lines', () => {
		assert.deepEqual(parseOptions(['25', ' 10 ', '', '20', '10']), ['25', '10', '20']);
	});

	it('says what is wrong instead of cutting', () => {
		assert.deepEqual(parseOptions([' ', '']), { error: 'A vote needs at least one option.' });
		assert.deepEqual(parseOptions(Array.from({ length: 26 }, (_, i) => `${i}`)), { error: "A vote can have 11 options. That's 26." });
		assert.match((parseOptions(['x'.repeat(81)]) as { error: string }).error, /^An option can have 80 characters\./);
	});

	it('reads :name: as the server\'s emoji and writes it back for the form', () => {
		const guild = { emojis: { cache: { find: (test: (e: any) => boolean) => [{ name: 'pog', toString: () => '<:pog:123>' }].find(test) } } } as any;
		assert.equal(namesToEmoji(':pog: Raid at 19:30:00, :nope:', guild), '<:pog:123> Raid at 19:30:00, :nope:');
		assert.equal(emojiToNames('<:pog:123> Raid'), ':pog: Raid');
	});
});

describe('long options', () => {
	const emoji = '<:averylongemojiname:123456789012345678>';

	it('keeps a vote full of them within a post, and the question about them within a message', () => {
		assert.deepEqual(parseOptions([emoji.repeat(12)]), { error: 'An option can have about five custom emoji. One has more.' });
		const labels = Array.from({ length: 11 }, (_, i) => `${i} ${emoji.repeat(4)} ${'x'.repeat(30)}`);
		assert.deepEqual(parseOptions(labels), labels);
		const v = vote({ title: 't'.repeat(256) }, labels);
		v.options.forEach(o => pick(v, o, '1', 'Tovi'));
		assert.ok(read(v).characters <= 4000, `${read(v).characters}`);
		const long = vote({}, Array.from({ length: 11 }, (_, i) => `${i} ${'x'.repeat(76)}`));
		long.options.forEach(o => pick(long, o, '1', 'Tovi'));
		assert.ok(keepVotesQuestion('9', maybeRenamed(long, long.options.map(o => `${o.label}y`))).content.length <= 2000);
		editForm('9', v).toJSON();
	});
});

describe('editing', () => {
	it('keeps the votes of options still there, in the new order', () => {
		const v = vote();
		choose(v, 'Friday', '1');
		choose(v, 'Sunday', '2');
		setOptions(v, ['Sunday', 'Monday', 'Friday']);
		assert.deepEqual(counts(v), { Sunday: 1, Monday: 0, Friday: 1 });
		assert.equal(new Set(v.options.map(o => o.id)).size, 3);
	});

	it('asks about a respelled option wherever it ends up and whatever else changed', () => {
		const v = vote({}, ['Fridya', 'Saturday', 'Tuesday']);
		choose(v, 'Fridya', '1');
		choose(v, 'Tuesday', '2');
		for (const labels of [['Friday', 'Saturday', 'Tuesday', 'Sunday'], ['Sunday', 'Saturday', 'Tuesday', 'Friday']]) {
			assert.deepEqual(maybeRenamed(v, labels).map(r => [r.option.label, r.label]), [['Fridya', 'Friday']]);
		}
		// Removed, with nothing new to be it
		assert.deepEqual(maybeRenamed(v, ['Saturday', 'Tuesday']), []);
	});

	it('asks about an option only when it has votes', () => {
		const v = vote({}, ['Fridya', 'Saturday']);
		assert.deepEqual(maybeRenamed(v, ['Friday', 'Saturday']), []);
		choose(v, 'Fridya', '1');
		const changed = maybeRenamed(v, ['Friday', 'Saturday']);
		assert.equal(keepVotesQuestion('9', changed).content, '**Fridya** is gone and **Friday** is new.\nMove the vote over?');
		// Moving options around isn't a change
		assert.deepEqual(maybeRenamed(v, ['Saturday', 'Fridya']), []);
		setOptions(v, ['Friday', 'Saturday'], changed);
		assert.deepEqual(counts(v), { Friday: 1, Saturday: 0 });
	});

	it('is for whoever started it and officers', () => {
		assert.equal(canManage(vote(), '1', false), true);
		assert.equal(canManage(vote(), '2', false), false);
		assert.equal(canManage(vote(), '2', true), true);
		assert.equal(canManage(vote({ creatorId: undefined }), '2', false), false);
	});

	it('shows the vote in the panel and fills in the form', () => {
		const v = vote();
		assert.equal(managePanel('9', v, 'Saved.').content, 'Saved.\n**Which day?**\n3 options, 0 voted');
		const form = JSON.stringify(editForm('9', v).toJSON());
		assert.ok(form.includes('Friday\\nSaturday\\nSunday'));
		assert.ok(!form.includes('Hide names'));
		assert.ok(JSON.stringify(buildVoteForm().toJSON()).includes('Hide names'));
	});
});

describe('votes from before', () => {
	it('keeps named votes', () => {
		const v = fromOldVote({ title: 'Old', options: { Yes: { 1: 'Tovi', 2: 'Brakka' }, No: {} }, voters: [], anonymity: false, creatorId: '1' });
		assert.deepEqual(counts(v), { Yes: 2, No: 0 });
		assert.equal(v.multiple, true);
		assert.equal(v.hidden, false);
	});

	it('keeps counts without names as one pick each, and who has voted', () => {
		const v = fromOldVote({ title: 'Old', options: { Yes: 11, No: 1 }, voters: Array.from({ length: 12 }, (_, i) => `${i}`), anonymity: true });
		assert.equal(v.multiple, false);
		choose(v, 'Yes', '99');
		assert.deepEqual(counts(v), { Yes: 12, No: 1 });
		assert.equal(voterCount(v), 13);
	});
});

describe('a vote from chat', () => {
	const asker = (userId: string, displayName: string) => ({ userId, displayName, username: displayName.toLowerCase(), member: null });

	it('belongs to whoever asked, not to whoever wrote last', () => {
		const message = voteFromChat({ asker: 'Brakka', title: 'Which day?', options: ['Friday, late', 'Sunday'] }, [asker('1', 'Tovi'), asker('2', 'Brakka')]);
		const post = readPost(message.post!);
		assert.equal(post.footer, '-# Vote by Brakka');
		assert.deepEqual(post.lists.map(l => l[0]), ['**Friday, late** (0)', '**Sunday** (0)']);
	});

	it('is nobody\'s when the name matches none of several', () => {
		assert.equal(voteFromChat({ asker: 'Kelda', title: 'Which?', options: ['A'] }, [asker('1', 'Tovi'), asker('2', 'Brakka')]).post!.components[0].toJSON().components.some(c => JSON.stringify(c).includes('Vote by')), false);
	});

	it('answers with what is wrong', () => {
		assert.equal(voteFromChat({ asker: 'Tovi', title: 'Which?', options: [] }, [asker('1', 'Tovi')]).text, 'A vote needs at least one option.');
	});
});
