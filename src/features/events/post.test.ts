import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addCharacter } from '../characters/characters.js';
import type { CharacterStore } from '../characters/characters.js';
import { buildPostButtons, buildPostEmbed } from './post.js';
import type { PostContext } from './post.js';
import { markIcons } from '../../wow/emoji.js';
import { createEvent, respond, signupChoices, withdraw } from './store.js';
import type { RaidEvent } from './store.js';
import { buildEventModal } from './form.js';
import { clickedStatus, roleQuestion, signupReply } from './signup.js';

// Spec icons as :spec:, and the role and ready check icons not uploaded, so the standard emoji show
const context: PostContext = { specEmoji: (_classId, specId) => `:${specId}:`, markIcon: () => undefined };
const start = Date.UTC(2026, 10, 18, 18, 30);
const stamp = start / 1000;

function raid(game: 'retail' | 'forever' = 'retail', description = 'Bring flasks.'): RaidEvent {
	return createEvent({ game, kind: 'raid', title: 'Mythic night', description, start, leaderId: 'lead', leaderName: 'Leesha', channelId: 'c' }, 0, 'e1');
}

function signUp(event: RaidEvent, userId: string, name: string, classId: string, specId: string, status: 'signed' | 'late' | 'tentative' | 'absence' = 'signed', offSpecId?: string, realm = 'Aggramar', displayName = `Discord${name.split(' ')[0]}`) {
	const store: CharacterStore = {};
	addCharacter(store, userId, { game: event.game, name, realm: event.game === 'retail' ? realm : '', classId, specId, offSpecId }, `${userId}-c`);
	respond(event, userId, displayName, status, signupChoices(store[userId])[0]);
}

function filledRaid(): RaidEvent {
	const event = raid();
	signUp(event, 'u1', 'Thorvik', 'DEATHKNIGHT', 'blood');
	signUp(event, 'u2', 'Kapi', 'ROGUE', 'subtlety', 'late');
	signUp(event, 'u3', 'Seru', 'SHAMAN', 'restoration', 'signed', 'elemental', 'Twisting Nether');
	signUp(event, 'u4', 'Nel', 'MAGE', 'frost', 'tentative');
	respond(event, 'u5', 'Stylz', 'absence');
	signUp(event, 'u6', 'Aidan', 'WARRIOR', 'fury', 'signed', 'protection');
	return event;
}

// What stands above the lists
function headOf(embed: { description?: string }) {
	return embed.description!.split(/\n\n(?=\*\*.+\*\* \(\d+\))/)[0];
}

function fieldsOf(event: RaidEvent, ctx = context) {
	// Each heading, then the list under it
	return buildPostEmbed(event, ctx).toJSON().description!.split('\n\n').filter(part => /^\*\*.+\*\* \(\d+\)/.test(part))
		.map(part => [part.split('\n')[0], part.split('\n').slice(1).join('\n')]);
}

describe('buildPostEmbed', () => {
	it('should give the details on top, then a section per role with its count, then the rest', () => {
		const embed = buildPostEmbed(filledRaid(), context).toJSON();
		assert.equal(embed.title, 'Mythic night');
		assert.equal(embed.footer!.text, 'Retail raid led by Leesha');
		assert.equal(headOf(embed), `Bring flasks.\n\n<t:${stamp}:F> (<t:${stamp}:R>)\n4 signed up`);
		// No realm (Seru is on Twisting Nether) and no spec
		assert.deepEqual(fieldsOf(filledRaid()), [
			['**🛡️ Tanks** (1)', ':blood: `1` **Thorvik** DiscordThorvik'],
			['**💚 Healers** (1)', ':restoration: `3` **Seru** (⚔️) DiscordSeru'],
			['**⚔️ DPS** (2)', ':subtlety: `2` **Kapi** (late) DiscordKapi\n:fury: `6` **Aidan** (🛡️) DiscordAidan'],
			['**❔ Tentative** (1)', ':frost: `4` Nel'],
			['**🚫 Absent** (1)', '`5` Stylz'],
		]);
	});

	it('should link the name to the log once there is one, with no line of its own', () => {
		const event = filledRaid();
		assert.equal(buildPostEmbed(event, context).toJSON().url, undefined);
		event.logUrl = 'https://www.warcraftlogs.com/reports/abc/';
		const embed = buildPostEmbed(event, context).toJSON();
		assert.equal(embed.title, 'Mythic night');
		assert.equal(embed.url, 'https://www.warcraftlogs.com/reports/abc/');
		assert.equal(headOf(embed), `Bring flasks.\n\n<t:${stamp}:F> (<t:${stamp}:R>)\n4 signed up`);
	});

	it('should mark closed and cancelled events', () => {
		const event = raid();
		event.closed = true;
		assert.match(buildPostEmbed(event, context).toJSON().description!, /^Bring flasks\.\n\n\*\*Sign-ups closed\*\*\n/);
		event.cancelled = true;
		assert.match(buildPostEmbed(event, context).toJSON().description!, /^Bring flasks\.\n\n\*\*Cancelled\*\*\n/);
	});

	it('should show an event as one attending list, without a second count on top', () => {
		const event = createEvent({ game: 'forever', kind: 'event', title: 'Guild meeting', description: '', start, leaderId: 'lead', leaderName: 'Leesha', channelId: 'c' }, 0, 'e2');
		respond(event, 'u1', 'Seru', 'signed');
		respond(event, 'u2', 'Kapi', 'tentative');
		assert.equal(headOf(buildPostEmbed(event, context).toJSON()), `<t:${stamp}:F> (<t:${stamp}:R>)`);
		assert.equal(buildPostEmbed(event, context).toJSON().footer!.text, 'Forever event led by Leesha');
		assert.deepEqual(fieldsOf(event), [['**✅ Attending** (1)', '`1` Seru'], ['**❔ Tentative** (1)', '`2` Kapi']]);
	});

	// 40 in the roster plus 15 more answers, long names, real-length icons and the longest description
	function fullForeverRaid(description: string) {
		const event = raid('forever', description);
		const classes = [['WARRIOR', 'fury'], ['MAGE', 'frost'], ['PRIEST', 'holy'], ['WARLOCK', 'affliction'], ['ROGUE', 'combat']];
		for (let i = 0; i < 55; i++) {
			const [classId, specId] = classes[i % classes.length];
			const status = i < 40 ? 'signed' : 'tentative';
			const name = `Abcdefghijkl Abcdefghij${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`;
			if (i >= 48) {
				respond(event, `1234567890123456${String(i).padStart(3, '0')}`, 'Discordname1234', 'absence');
			} else {
				signUp(event, `1234567890123456${String(i).padStart(3, '0')}`, name, classId, specId, status);
			}
		}
		return event;
	}
	const realIcons: PostContext = { specEmoji: () => '<:pri_hol:1439123456789012345>', markIcon: icon => `<:${markIcons[icon].name}:1439123456789012345>` };

	it('should fit a full 40-player Forever raid with every name, member and answer', () => {
		const embed = buildPostEmbed(fullForeverRaid('Bring consumables.'), realIcons).toJSON();
		const text = JSON.stringify(embed);
		const lines = embed.fields!.flatMap(f => f.value.split('\n'));
		assert.equal(lines.filter(line => line.includes('Abcdefghij') && line.includes('Discord')).length, 40);
		assert.ok(text.includes('Discordname1234'));
		assert.ok(embed.fields!.every(f => f.value.length <= 1024));
		assert.ok(!text.includes('more'));
	});

	it('should stay within Discord limits with the longest description, cutting at whole lines', () => {
		const embed = buildPostEmbed(fullForeverRaid('x'.repeat(1000)), realIcons).toJSON();
		const total = embed.title!.length + embed.description!.length + embed.footer!.text.length
			+ embed.fields!.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
		assert.ok(total <= 6000, `${total}`);
		assert.ok(embed.fields!.length <= 25);
		for (const line of embed.fields!.flatMap(f => f.value.split(/\n|, /))) {
			// A character's line starts with its spec icon; only members who answered without one start with the number
			assert.match(line, /^<:\w+:\d+> `[ \d]+` |^`[ \d]+` Discordname1234$|^\+\d+ more$|^\*\*.+\*\* \(\d+\)$/, line);
		}
	});
});

describe('buildPostButtons', () => {
	it('should offer every answer for a raid, and Withdraw, My sign-up and Manage below', () => {
		const rows = buildPostButtons(raid()).map(r => r.toJSON().components as any[]);
		assert.deepEqual(rows.map(r => r.map(b => b.label)), [['Sign up', 'Late', 'Tentative', 'Absent'], ['Withdraw', 'My sign-up', 'Manage']]);
		assert.equal(rows[0][0].custom_id, 'event:e1:signed');
	});

	it('should offer Attending, Tentative and Absent for an event, with nothing to switch', () => {
		const event = raid();
		event.kind = 'event';
		const rows = buildPostButtons(event).map(r => r.toJSON().components.map((b: any) => b.label));
		assert.deepEqual(rows, [['Attending', 'Tentative', 'Absent'], ['Withdraw', 'Manage']]);
	});

	it('should disable answers once closed, keep Manage, and drop all buttons once cancelled', () => {
		const event = raid();
		event.closed = true;
		const rows = buildPostButtons(event).map(r => r.toJSON().components as any[]);
		assert.ok(rows[0].every(b => b.disabled));
		assert.deepEqual(rows[1].map(b => [b.label, !!b.disabled]), [['Withdraw', true], ['My sign-up', true], ['Manage', false]]);
		event.cancelled = true;
		assert.deepEqual(buildPostButtons(event), []);
	});
});

describe('signupReply', () => {
	it('should say what they signed up as, in the words on the buttons, and offer every other choice', () => {
		const event = raid();
		const store: CharacterStore = {};
		addCharacter(store, 'u1', { game: 'retail', name: 'Thorvik', realm: 'Aggramar', classId: 'DEATHKNIGHT', specId: 'blood', offSpecId: 'frost' }, 'c1');
		const signup = respond(event, 'u1', 'Thor', 'signed', signupChoices(store.u1)[0]);
		const reply = signupReply(event, signup, store.u1, 'u1');
		assert.equal(reply.content, 'Signed up: **Thorvik**, Blood Death Knight (Tank)');
		const menu = reply.components[0].toJSON().components[0] as any;
		assert.deepEqual(menu.options.map((o: any) => [o.label, !!o.default]), [['Thorvik: Blood (Tank)', true], ['Thorvik: Frost (DPS)', false], ['Thorvik: Unholy (DPS)', false]]);
		assert.equal((reply.components[1].toJSON().components[0] as any).custom_id, 'characters:u1:home');
		respond(event, 'u1', 'Thor', 'late');
		assert.equal(signupReply(event, signup, store.u1, 'u1').content, 'Late: **Thorvik**, Blood Death Knight (Tank)');
	});

	it('should offer to sign up with a character when not signed up yet', () => {
		const store: CharacterStore = {};
		addCharacter(store, 'u1', { game: 'retail', name: 'Thorvik', realm: 'Aggramar', classId: 'DEATHKNIGHT', specId: 'blood' }, 'c1');
		const reply = signupReply(raid(), undefined, store.u1, 'u1');
		assert.equal(reply.content, 'Not signed up. Pick a character to sign up with.');
		assert.equal((reply.components[0].toJSON().components[0] as any).options.length, 3);
		assert.equal(signupReply(raid(), undefined, [], 'u1').content, 'Not signed up, and no Retail character saved yet.');
	});
});

describe('Late button', () => {
	it('should turn Late off when clicked again, and leave every other click as it is', () => {
		const event = raid();
		signUp(event, 'u1', 'Thorvik', 'DEATHKNIGHT', 'blood', 'late');
		signUp(event, 'u2', 'Kapi', 'ROGUE', 'subtlety', 'tentative');
		assert.equal(clickedStatus(event, 'u1', 'late'), 'signed');
		assert.equal(clickedStatus(event, 'u1', 'tentative'), 'tentative');
		assert.equal(clickedStatus(event, 'u2', 'late'), 'late');
		assert.equal(clickedStatus(event, 'u3', 'late'), 'late');
	});
});

describe('roleQuestion', () => {
	it('should ask which role a two-role spec signs up as', () => {
		const event = raid('forever');
		const store: CharacterStore = {};
		addCharacter(store, 'u1', { game: 'forever', name: 'Thorvik Stonefist', realm: '', classId: 'DRUID', specId: 'feral' }, 'c1');
		const question = roleQuestion(event, 'late', store.u1[0], 'feral', ['DPS', 'Tank']);
		assert.equal(question.content, '**Thorvik Stonefist**, Feral Druid: which role?');
		assert.deepEqual(question.components[0].toJSON().components.map((b: any) => [b.label, b.custom_id]), [
			['DPS', 'event:e1:role:late:c1:feral:DPS'],
			['Tank', 'event:e1:role:late:c1:feral:Tank'],
		]);
	});
});

describe('buildEventModal', () => {
	it('should ask for title, start, description and whether it repeats', () => {
		const modal = buildEventModal('retail', 'raid').toJSON() as any;
		assert.equal(modal.title, 'New Retail raid');
		assert.equal(modal.custom_id, 'event:new:retail:raid');
		assert.deepEqual(modal.components.map((c: any) => c.label), ['Title', 'Start', 'Repeat', 'Reminder', 'Description']);
		assert.equal(modal.components[1].description, 'Server time (Central European)');
	});

	it('should fill in a saved event when editing', () => {
		const modal = buildEventModal('retail', 'raid', { existing: raid() }).toJSON() as any;
		assert.equal(modal.custom_id, 'event:e1:save');
		assert.equal(modal.components[0].component.value, 'Mythic night');
		assert.equal(modal.components[1].component.value, '18/11/2026 19:30');
		assert.equal(modal.components[2].component.value, 'Bring flasks.');
	});
});

describe('off-spec icon', () => {
	it('should show a Forever DPS whose off-spec can tank, and nothing for an off-spec in the same role', () => {
		const event = raid('forever');
		signUp(event, 'u1', 'Moonkin Starfall', 'DRUID', 'balance', 'signed', 'feral');
		signUp(event, 'u2', 'Shocky Stormcall', 'SHAMAN', 'elemental', 'signed', 'enhancement');
		signUp(event, 'u3', 'Furyboy Ironfist', 'WARRIOR', 'fury', 'signed', 'arms');
		assert.deepEqual(fieldsOf(event)[2], ['**⚔️ DPS** (3)', [
			':balance: `1` **Moonkin Starfall** (🛡️) DiscordMoonkin',
			':elemental: `2` **Shocky Stormcall** (🛡️) DiscordShocky',
			':fury: `3` **Furyboy Ironfist** DiscordFuryboy',
		].join('\n')]);
	});
});

describe('numbers on the post', () => {
	it('should count only the answers on the post, so withdrawing leaves no gap', () => {
		const event = raid('forever');
		signUp(event, 'u1', 'Elto Blackhammer', 'WARRIOR', 'arms');
		withdraw(event, 'u1');
		signUp(event, 'u1', 'Elto Blackhammer', 'WARRIOR', 'arms');
		assert.equal(fieldsOf(event)[2][1], ':arms: `1` **Elto Blackhammer** DiscordElto');
	});

	it('should keep answering order across the roster and the lists below, and move a returning member to the end', () => {
		const event = raid('forever');
		signUp(event, 'u1', 'Elto Blackhammer', 'WARRIOR', 'arms');
		respond(event, 'u2', 'Stylz', 'absence');
		signUp(event, 'u3', 'Nel Frostweave', 'MAGE', 'frost', 'tentative');
		withdraw(event, 'u1');
		signUp(event, 'u1', 'Elto Blackhammer', 'WARRIOR', 'arms');
		assert.deepEqual(fieldsOf(event).slice(2), [
			['**⚔️ DPS** (1)', ':arms: `3` **Elto Blackhammer** DiscordElto'],
			['**❔ Tentative** (1)', ':frost: `2` Nel Frostweave'],
			['**🚫 Absent** (1)', '`1` Stylz'],
		]);
	});

	it('should show no spec icon on Absent, even for a character, but keep it on Tentative', () => {
		const event = raid();
		signUp(event, 'u1', 'Velwyn', 'PALADIN', 'retribution', 'absence');
		signUp(event, 'u2', 'Nel', 'MAGE', 'frost', 'tentative');
		respond(event, 'u3', 'Olaf', 'absence');
		assert.deepEqual(fieldsOf(event).slice(3), [
			['**❔ Tentative** (1)', ':frost: `2` Nel'],
			['**🚫 Absent** (2)', '`1` Velwyn, `3` Olaf'],
		]);
	});

	it('should pad the numbers to the widest one with non-breaking spaces, so the names line up', () => {
		const event = raid();
		for (let i = 1; i <= 9; i++) {
			respond(event, `a${i}`, `Absent${i}`, 'absence');
		}
		signUp(event, 'u1', 'Thorvik', 'DEATHKNIGHT', 'blood');
		signUp(event, 'u2', 'Kapi', 'ROGUE', 'subtlety', 'tentative');
		const fields = fieldsOf(event);
		assert.equal(fields[0][1], ':blood: `10` **Thorvik** DiscordThorvik');
		assert.equal(fields[3][1], ':subtlety: `11` Kapi');
		// The comma lists have no column, so no padding there
		assert.ok(fields[4][1].startsWith('`1` Absent1, `2` Absent2'), fields[4][1]);
	});
});

describe('member names on roster lines', () => {
	function line(character: string, displayName: string) {
		const event = raid();
		signUp(event, 'u1', character, 'WARLOCK', 'demonology', 'signed', undefined, 'Aggramar', displayName);
		return fieldsOf(event)[2][1];
	}

	it('should leave out a member name that only repeats the character', () => {
		assert.equal(line('Mossbeard', 'Mossbeard | Tim'), ':demonology: `1` **Mossbeard**');
		assert.equal(line('Krimdar', 'Krimdar 😈'), ':demonology: `1` **Krimdar**');
		assert.equal(line('Velwyn', 'Velwyn I Oskár'), ':demonology: `1` **Velwyn**');
		assert.equal(line('Thorvaldric', 'Thor | Erik'), ':demonology: `1` **Thorvaldric**');
		assert.equal(line('Lúthien', 'luthien'), ':demonology: `1` **Lúthien**');
		assert.equal(line('Thorvaldric', 'Thor|Erik'), ':demonology: `1` **Thorvaldric**');
		assert.equal(line('Bo', 'Bo | Bob'), ':demonology: `1` **Bo**');
		// A later part of the name can be the character, exactly
		assert.equal(line('Redfox', 'Fox | RedFox'), ':demonology: `1` **Redfox**');
		assert.equal(line('Redfox', 'Fox (Red Fox)'), ':demonology: `1` **Redfox**');
		assert.equal(line('Al', 'Mary | Al'), ':demonology: `1` **Al**');
		// Whatever the separator
		for (const name of ['Fox • RedFox', 'Fox-RedFox', 'Fox – RedFox', 'Fox l RedFox', 'Fox 🦊 Red Fox', 'Fox | Redfox-Aggramar', 'Fox | 𝓡𝓮𝓭𝓕𝓸𝔁']) {
			assert.equal(line('Redfox', name), ':demonology: `1` **Redfox**', name);
		}
	});

	it('should keep the member name for an alt or any other name', () => {
		assert.equal(line('Zorander', 'Zorvex | Emil'), ':demonology: `1` **Zorander** Zorvex | Emil');
		assert.equal(line('Belthalor', 'Belcat | Hugo'), ':demonology: `1` **Belthalor** Belcat | Hugo');
		assert.equal(line('Alor', 'Al'), ':demonology: `1` **Alor** Al');
		assert.equal(line('Arthas', 'Art | Bob'), ':demonology: `1` **Arthas** Art | Bob');
		assert.equal(line('Benbadger', 'Ben | Ben'), ':demonology: `1` **Benbadger** Ben | Ben');
		assert.equal(line('Mossbeard', '😈'), ':demonology: `1` **Mossbeard** 😈');
		assert.equal(line('Renewed', 'Rosie | Rosiestan'), ':demonology: `1` **Renewed** Rosie | Rosiestan');
		assert.equal(line('Arthas', 'Bob | Art'), ':demonology: `1` **Arthas** Bob | Art');
		assert.equal(line('Talvek', 'Pudding | Ida'), ':demonology: `1` **Talvek** Pudding | Ida');
		assert.equal(line('Grumlok', 'Krimdar 😈'), ':demonology: `1` **Grumlok** Krimdar 😈');
		// Class and role words, and a real name an alt starts like, are not the character
		assert.equal(line('Shadowstep', 'Ida | Shadow priest'), ':demonology: `1` **Shadowstep** Ida | Shadow priest');
		assert.equal(line('Holycow', 'Tom (Holy pala)'), ':demonology: `1` **Holycow** Tom (Holy pala)');
		assert.equal(line('Deathgrip', 'Kev | Death Knight'), ':demonology: `1` **Deathgrip** Kev | Death Knight');
		assert.equal(line('Emilie', 'Zorvex | Emil'), ':demonology: `1` **Emilie** Zorvex | Emil');
		assert.equal(line('Pipsqueek', 'Merlot'), ':demonology: `1` **Pipsqueek** Merlot');
	});
});

describe('role and ready check icons', () => {
	const wow: PostContext = { specEmoji: (_classId, specId) => `:${specId}:`, markIcon: icon => `<:${icon}:1>` };

	it('should head the roles and lists with the role and ready check icons once uploaded, and mark off-spec roles with them', () => {
		assert.deepEqual(fieldsOf(filledRaid(), wow), [
			['**<:tank:1> Tanks** (1)', ':blood: `1` **Thorvik** DiscordThorvik'],
			['**<:healer:1> Healers** (1)', ':restoration: `3` **Seru** (<:dps:1>) DiscordSeru'],
			['**<:dps:1> DPS** (2)', ':subtlety: `2` **Kapi** (late) DiscordKapi\n:fury: `6` **Aidan** (<:tank:1>) DiscordAidan'],
			['**<:tentative:1> Tentative** (1)', ':frost: `4` Nel'],
			['**<:absent:1> Absent** (1)', '`5` Stylz'],
		]);
	});

	it('should head an event\'s attending list with the ready check mark', () => {
		const event = createEvent({ game: 'retail', kind: 'event', title: 'Guild meeting', description: '', start, leaderId: 'lead', leaderName: 'Leesha', channelId: 'c' }, 0, 'e2');
		respond(event, 'u1', 'Seru', 'signed');
		assert.deepEqual(fieldsOf(event, wow), [['**<:ready:1> Attending** (1)', '`1` Seru']]);
	});
});

describe('spec icon for a feral tank', () => {
	it('should show the bear for a Forever feral druid signed up as tank, and the cat as DPS', () => {
		const event = raid('forever');
		const store: CharacterStore = {};
		addCharacter(store, 'u1', { game: 'forever', name: 'Bearly Here', realm: '', classId: 'DRUID', specId: 'feral' }, 'c1');
		const [asDps, asTank] = signupChoices(store.u1).filter(c => c.specId === 'feral');
		assert.equal(asTank.role, 'Tank');
		respond(event, 'u1', 'Bearly', 'signed', asTank);
		assert.equal(fieldsOf(event)[0][1], ':guardian: `1` **Bearly Here**');
		respond(event, 'u1', 'Bearly', 'signed', asDps);
		assert.equal(fieldsOf(event)[2][1], ':feral: `1` **Bearly Here**');
	});
});
