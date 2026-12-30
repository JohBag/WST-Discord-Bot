import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { yourPicks } from './actions.js';
import { voteFromChat } from './chat-tool.js';
import { buildVoteForm, editForm, emojiToNames, namesToEmoji } from './form.js';
import { canManage, keepVotesQuestion, managePanel } from './manage.js';
import { buildVoteButtons, buildVoteEmbed } from './post.js';
import { countOf, createVote, fromOldVote, maybeRenamed, parseOptions, pick, setOptions, voterCount } from './store.js';
import type { Vote } from './store.js';

function vote(fields: Partial<Vote> = {}, labels = ['Friday', 'Saturday', 'Sunday']): Vote {
	return { ...createVote({ title: 'Which day?', multiple: true, hidden: false, creatorId: '1', creatorName: 'Tovi' }, labels), ...fields };
}

const choose = (v: Vote, label: string, user: string) => pick(v, v.options.find(o => o.label === label)!, user, `Member ${user}`);
const counts = (v: Vote) => Object.fromEntries(v.options.map(o => [o.label, countOf(o)]));
const labelsOf = (v: Vote) => buildVoteButtons(v).map(r => r.toJSON().components.map((c: any) => c.label ?? c.emoji?.name));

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
	it('shows counts, names and who started it', () => {
		const v = vote();
		choose(v, 'Friday', '1');
		choose(v, 'Friday', '2');
		const embed = buildVoteEmbed(v).toJSON();
		assert.equal(embed.description, 'Pick as many as you like\n2 voted');
		assert.deepEqual(embed.fields!.map(f => f.name), ['Friday 2', 'Saturday 0', 'Sunday 0']);
		assert.equal(embed.fields![0].value, 'Member 1, Member 2');
		assert.equal(embed.footer!.text, 'Vote by Tovi');
		assert.equal(embed.color, 0x0099FF);
	});

	it('shows no names when they are hidden, and the right count from 10 up', () => {
		const v = vote({ hidden: true, multiple: false });
		for (let i = 0; i < 12; i++) {
			choose(v, 'Friday', String(i));
		}
		const embed = buildVoteEmbed(v).toJSON();
		assert.equal(embed.description, 'Pick one\nNames are hidden\n12 voted\n\n**Friday** 12\n**Saturday** 0\n**Sunday** 0');
		assert.ok(!JSON.stringify(embed).includes('Member'));
	});

	it('keeps the count apart from an option that ends in a number', () => {
		assert.deepEqual(buildVoteEmbed(vote({}, ['19:30', 'Any time'])).toJSON().fields!.map(f => f.name), ['19:30 (0)', 'Any time (0)']);
		assert.match(buildVoteEmbed(vote({ hidden: true }, ['19:30'])).toJSON().description!, /\*\*19:30\*\* \(0\)$/);
	});

	it('turns grey with its options off once closed, but keeps Manage', () => {
		const v = vote({ closed: true });
		const embed = buildVoteEmbed(v).toJSON();
		assert.equal(embed.description, '**Voting closed**\n\n0 voted');
		assert.equal(embed.color, 0x95A5A6);
		const buttons = buildVoteButtons(v).flatMap(r => r.toJSON().components as any[]);
		assert.deepEqual(buttons.map(b => !!b.disabled), [true, true, true, false]);
	});

	it('stays within what Discord allows with long names and many votes', () => {
		const labels = Array.from({ length: 24 }, (_, i) => `${i} ${'x'.repeat(76)}`);
		const v = vote({ title: 't'.repeat(256) }, labels);
		for (const option of v.options) {
			for (let i = 0; i < 80; i++) {
				pick(v, option, String(i), 'n'.repeat(32));
			}
		}
		const embed = buildVoteEmbed(v).toJSON();
		const size = embed.title!.length + embed.description!.length + embed.footer!.text.length + embed.fields!.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
		assert.ok(size <= 6000, `${size}`);
		assert.ok(embed.fields!.length <= 25);
		assert.match(embed.fields![0].value, /\+\d+ more$/);
	});

	it('fits Manage after 24 options, five to a row', () => {
		const rows = labelsOf(vote({}, Array.from({ length: 24 }, (_, i) => `Option ${i + 1}`)));
		assert.deepEqual(rows.map(r => r.length), [5, 5, 5, 5, 5]);
		assert.equal(rows[4][4], 'Manage');
		assert.deepEqual(labelsOf(vote()), [['Friday', 'Saturday', 'Sunday'], ['Manage']]);
	});

	it('puts a custom emoji on the button instead of its text', () => {
		const buttons = buildVoteButtons(vote({}, ['<:pog:123456789012345678> Raid', '<a:dance:223456789012345678>']))[0].toJSON().components as any[];
		assert.equal(buttons[0].label, 'Raid');
		assert.equal(buttons[0].emoji.id, '123456789012345678');
		assert.equal(buttons[1].label, undefined);
		assert.equal(buttons[1].emoji.id, '223456789012345678');
	});
});

describe('typed options', () => {
	it('keeps their order, numbers too, and drops empty and repeated lines', () => {
		assert.deepEqual(parseOptions(['25', ' 10 ', '', '20', '10']), ['25', '10', '20']);
	});

	it('says what is wrong instead of cutting', () => {
		assert.deepEqual(parseOptions([' ', '']), { error: 'A vote needs at least one option.' });
		assert.deepEqual(parseOptions(Array.from({ length: 26 }, (_, i) => `${i}`)), { error: "A vote can have 24 options. That's 26." });
		assert.match((parseOptions(['x'.repeat(81)]) as { error: string }).error, /^An option can have 80 characters\./);
	});

	it('reads :name: as the server\'s emoji and writes it back for the form', () => {
		const guild = { emojis: { cache: { find: (test: (e: any) => boolean) => [{ name: 'pog', toString: () => '<:pog:123>' }].find(test) } } } as any;
		assert.equal(namesToEmoji(':pog: Raid at 19:30:00, :nope:', guild), '<:pog:123> Raid at 19:30:00, :nope:');
		assert.equal(emojiToNames('<:pog:123> Raid'), ':pog: Raid');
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
		const embed = message.embeds[0].toJSON();
		assert.equal(embed.footer!.text, 'Vote by Brakka');
		assert.deepEqual(embed.fields!.map(f => f.name), ['Friday, late 0', 'Sunday 0']);
	});

	it('is nobody\'s when the name matches none of several', () => {
		assert.equal(voteFromChat({ asker: 'Kelda', title: 'Which?', options: ['A'] }, [asker('1', 'Tovi'), asker('2', 'Brakka')]).embeds[0].toJSON().footer, undefined);
	});

	it('answers with what is wrong', () => {
		assert.equal(voteFromChat({ asker: 'Tovi', title: 'Which?', options: [] }, [asker('1', 'Tovi')]).text, 'A vote needs at least one option.');
	});
});
