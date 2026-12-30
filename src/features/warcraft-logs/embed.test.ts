import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../../core/config.js';
import { bossFields, getBestPulls, raidersOf, reportEmbed, roleFields } from './embed.js';
import type { PlayerDetails } from './embed.js';
import type { Fight, Report } from './raids.js';

function fight(name: string, kill: boolean, fightPercentage: number, difficulty = 4): Fight {
	return { id: 1, name, difficulty, kill, fightPercentage, startTime: 0 };
}

describe('getBestPulls', () => {
	it('should keep the lowest boss health per boss', () => {
		const pulls = getBestPulls([fight('Boss', false, 40), fight('Boss', false, 12.5), fight('Boss', false, 30)]);
		assert.deepEqual(pulls, { 4: { Boss: 12.5 } });
	});

	it('should record a kill as 0 even after later wipes', () => {
		const pulls = getBestPulls([fight('Boss', true, 0), fight('Boss', false, 20)]);
		assert.equal(pulls[4].Boss, 0);
	});

	it('should separate difficulties', () => {
		const pulls = getBestPulls([fight('Boss', true, 0, 4), fight('Boss', false, 60, 5)]);
		assert.deepEqual(pulls, { 4: { Boss: 0 }, 5: { Boss: 60 } });
	});
});

const start = Date.UTC(2026, 10, 8, 19, 25);
const report: Report = {
	code: 'abc', startTime: start, endTime: start + 2 * 60 * 60 * 1000,
	zone: { id: 53, name: 'The Venomous Abyss' }, owner: { id: 1, name: 'Tovi' }, guild: null,
	fights: [fight("Ula'tek", true, 0), fight("Kith'ix", false, 23.76)],
};

const details: PlayerDetails = {
	dps: [
		{ name: 'Brakka', type: 'Hunter', specs: [{ spec: 'BeastMastery', count: 9 }] },
		{ name: 'Anwen', type: 'DeathKnight', specs: [{ spec: 'Frost', count: 2 }, { spec: 'Unholy', count: 7 }] },
		{ name: 'Kelda', type: 'Evoker', specs: [{ spec: 'Devastation', count: 8 }] },
	],
	healers: [{ name: 'Kelda', type: 'Evoker', specs: [{ spec: 'Preservation', count: 1 }] }],
	tanks: [{ name: 'Tovi', type: 'Warrior', specs: [{ spec: 'Protection', count: 9 }] }],
};

const emoji = (classId: string, specId: string) => `[${classId} ${specId}]`;

describe('raidersOf', () => {
	it('should list everyone once, in the role and spec they played the most', () => {
		assert.deepEqual(raidersOf(details), [
			{ name: 'Anwen', role: 'DPS', classId: 'DEATHKNIGHT', specId: 'unholy' },
			{ name: 'Brakka', role: 'DPS', classId: 'HUNTER', specId: 'beast-mastery' },
			{ name: 'Kelda', role: 'DPS', classId: 'EVOKER', specId: 'devastation' },
			{ name: 'Tovi', role: 'Tank', classId: 'WARRIOR', specId: 'protection' },
		]);
	});
});

describe('roleFields', () => {
	it('should go DPS, Healers, Tanks with counts and spec icons', () => {
		const fields = roleFields(raidersOf(details), emoji, () => undefined);
		assert.deepEqual(fields.map(f => f.value.split('\n')[0]), ['**⚔️ DPS** (3)', '**💚 Healers** (0)', '**🛡️ Tanks** (1)']);
		assert.equal(fields[0].value, '**⚔️ DPS** (3)\n[DEATHKNIGHT unholy] Anwen\n[HUNTER beast-mastery] Brakka\n[EVOKER devastation] Kelda');
		assert.equal(fields[1].value, '**💚 Healers** (0)');
	});

	it('should leave out the icons when the list would be too long for Discord', () => {
		const raiders = Array.from({ length: 30 }, (_, i) => ({ name: `Abcdefghij${String.fromCharCode(97 + i % 26)}`, role: 'DPS' as const, classId: 'MAGE', specId: 'fire' }));
		const [dps] = roleFields(raiders, () => '<:mag_fir:1234567890123456789>', () => undefined);
		assert.ok(dps.value.length <= 1024);
		assert.equal(dps.value.split('\n').length, 31);
		assert.ok(!dps.value.includes('mag_fir'));
	});
});

describe('reportEmbed', () => {
	it('should mark kills and wipes', () => {
		assert.deepEqual(bossFields(report, () => undefined), [{ name: 'Heroic', value: "✅ Ula'tek\n❌ Kith'ix (23.76%)" }]);
		assert.equal(bossFields(report, icon => `:${icon}:`)[0].value, ":ready: Ula'tek\n:absent: Kith'ix (23.76%)");
	});

	it('should say when it was, who logged it and whether it is live', () => {
		config.warcraftLogs.autoPost = true;
		const embed = reportEmbed(report, [], report.endTime + 2 * 60 * 60 * 1000).toJSON();
		assert.equal(embed.description, '<t:1794165900:F> (<t:1794165900:R>)');
		assert.equal(embed.footer!.text, 'Retail raid logged by Tovi');
		assert.equal(embed.color, 0xF1C40F);
		assert.equal(reportEmbed(report, [], report.endTime).toJSON().footer!.text, 'Retail raid logged by Tovi\n🔴 Live: updates as the raid is logged');
		// A dungeon isn't kept up to date
		const dungeon = { ...report, fights: [fight('Boss', true, 0, 10)] };
		assert.equal(reportEmbed(dungeon, [], report.endTime).toJSON().footer!.text, 'Logged by Tovi');
	});
});
