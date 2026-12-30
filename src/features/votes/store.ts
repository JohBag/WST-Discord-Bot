import { load, save } from '../../core/storage.js';

export interface Voter {
	userId: string;
	// Their server name when they voted, shown as plain text
	name: string;
}

export interface VoteOption {
	// Kept when options are added, removed, renamed or moved, so a button on a post not redrawn yet
	// still means the same option
	id: number;
	label: string;
	// In the order they voted
	voters: Voter[];
	// Votes from before Botty stored who picked what in votes with hidden names
	unnamed?: number;
}

export interface Vote {
	title: string;
	options: VoteOption[];
	nextOption: number;
	// Members can pick several options, or one
	multiple: boolean;
	// The post shows counts but no names
	hidden: boolean;
	closed: boolean;
	// Missing on the oldest votes
	creatorId?: string;
	creatorName?: string;
	channelId?: string;
	// Who voted in a vote with hidden names before Botty stored who picked what. They can't vote again
	unnamedVoters?: string[];
}

// By the ID of the vote's message
export type VoteStore = Record<string, Vote>;

// Discord allows 25 buttons on a message, and Manage takes one
export const maxOptions = 24;
// What a button's text can hold
export const maxOptionLength = 80;
// What an embed's title can hold
export const maxTitleLength = 256;

const storeFile = 'votes';

// How votes were saved until 2026-12-30: options by their text, with the voters' names by user ID, or
// a count when names were hidden
interface OldVote {
	title: string;
	options: Record<string, number | Record<string, string>>;
	voters?: string[];
	anonymity?: boolean;
	creatorId?: string;
}

export function fromOldVote(old: OldVote): Vote {
	const options = Object.entries(old.options).map(([label, votes], i): VoteOption => typeof votes === 'number'
		? { id: i + 1, label, voters: [], ...(votes > 0 && { unnamed: votes }) }
		: { id: i + 1, label, voters: Object.entries(votes).map(([userId, name]) => ({ userId, name })) });
	return {
		title: old.title,
		options,
		nextOption: options.length + 1,
		multiple: !old.anonymity,
		hidden: !!old.anonymity,
		closed: false,
		creatorId: old.creatorId,
		...(old.voters?.length && { unnamedVoters: old.voters }),
	};
}

// Saved in the git-ignored config/votes.json
export function loadVotes(): VoteStore {
	const saved = load<Record<string, Vote | OldVote>>(storeFile);
	return Object.fromEntries(Object.entries(saved).map(([id, vote]) => [id, Array.isArray(vote.options) ? vote as Vote : fromOldVote(vote as OldVote)]));
}

export function saveVotes(store: VoteStore): void {
	save(storeFile, store);
}

export function createVote(fields: Pick<Vote, 'title' | 'multiple' | 'hidden' | 'creatorId' | 'creatorName'>, labels: string[]): Vote {
	return {
		...fields,
		options: labels.map((label, i) => ({ id: i + 1, label, voters: [] })),
		nextOption: labels.length + 1,
		closed: false,
	};
}

export function countOf(option: VoteOption): number {
	return option.voters.length + (option.unnamed ?? 0);
}

// How many people voted, however many options they picked
export function voterCount(vote: Vote): number {
	return new Set([...vote.options.flatMap(o => o.voters.map(v => v.userId)), ...vote.unnamedVoters ?? []]).size;
}

export function picksOf(vote: Vote, userId: string): VoteOption[] {
	return vote.options.filter(o => o.voters.some(v => v.userId === userId));
}

// Picks an option, or takes the pick back when it was already theirs. With one pick each, another
// option moves it
export function pick(vote: Vote, option: VoteOption, userId: string, name: string): void {
	const had = option.voters.some(v => v.userId === userId);
	for (const other of vote.multiple ? [option] : vote.options) {
		other.voters = other.voters.filter(v => v.userId !== userId);
	}
	if (!had) {
		option.voters.push({ userId, name });
	}
}

// The first custom emoji in an option, shown as its button's icon
const customEmoji = /<a?:\w+:\d+>/;

export function splitEmoji(label: string): { emoji?: string; text: string } {
	const emoji = label.match(customEmoji)?.[0];
	return { emoji, text: emoji ? label.replace(emoji, '').trim() : label };
}

// The options as typed, one per line, or what's wrong with them. The same option twice counts once
export function parseOptions(lines: string[]): string[] | { error: string } {
	const labels = [...new Set(lines.map(line => line.trim()).filter(Boolean))];
	if (labels.length === 0) {
		return { error: 'A vote needs at least one option.' };
	}
	if (labels.length > maxOptions) {
		return { error: `A vote can have ${maxOptions} options. That's ${labels.length}.` };
	}
	const long = labels.find(label => splitEmoji(label).text.length > maxOptionLength);
	if (long) {
		return { error: `An option can have ${maxOptionLength} characters. This one is longer: ${long.slice(0, 60)}...` };
	}
	return labels;
}

// Options with votes whose line was changed where it stood. It may be the same option spelled better or
// a different one, so whoever edits the vote is asked
export function changedInPlace(vote: Vote, labels: string[]): { option: VoteOption; label: string }[] {
	if (labels.length !== vote.options.length) {
		return [];
	}
	return vote.options.flatMap((option, i) =>
		countOf(option) > 0 && !labels.includes(option.label) && !vote.options.some(o => o.label === labels[i]) ? [{ option, label: labels[i] }] : []);
}

// The new list of options. One still in it keeps its votes, and so do the renamed ones. The rest lose them
export function setOptions(vote: Vote, labels: string[], renamed: { option: VoteOption; label: string }[] = []): void {
	vote.options = labels.map(label => {
		const kept = vote.options.find(o => o.label === label);
		const was = renamed.find(r => r.label === label);
		return kept ?? (was ? { ...was.option, label } : { id: vote.nextOption++, label, voters: [] });
	});
	// Someone whose only vote went with its option can vote again
	if (vote.unnamedVoters && !vote.options.some(o => o.unnamed)) {
		delete vote.unnamedVoters;
	}
}
