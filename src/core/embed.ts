import type { APIEmbedField } from 'discord.js';

// Fitting lists into an embed

// Discord's embed limits: 6000 characters in all, 4096 in the description, 1024 per field, 25 fields
const maxDescription = 4096;
const maxTotal = 6000;
export const maxField = 1024;
const maxFields = 25;
// A field needs some name, so one without gets a zero-width space, which shows as an empty line
export const blank = '​';

// A heading with its list under it
export interface Section {
	heading: string;
	lines: string[];
	separator: string;
}

// The heading of a list with its count: "**Tanks** (2)". It's the first line of the field's text, since
// Discord shows a field's own name all in bold, the count too (2026-12-30)
export function countHeading(label: string, count: number): string {
	return `**${label.replace(/\*/g, '\\*')}** (${count})`;
}

// Lines into as many fields as they need, under the heading
function linesToFields(heading: string, lines: string[], separator = '\n'): APIEmbedField[] {
	const fields: APIEmbedField[] = [];
	let value = heading;
	lines.forEach((line, i) => {
		const before = i === 0 ? '\n' : separator;
		if (value.length + before.length + line.length > maxField) {
			fields.push({ name: blank, value });
			value = line;
		} else {
			value += before + line;
		}
	});
	fields.push({ name: blank, value });
	return fields;
}

function size(fields: APIEmbedField[]): number {
	return fields.reduce((sum, f) => sum + f.name.length + f.value.length, 0);
}

// Keeps the first lines of each section that fit, and says how many more there are
function trimmed(list: Section[], room: number): APIEmbedField[] {
	const total = list.reduce((sum, s) => sum + s.lines.length, 0);
	for (let keep = Math.max(...list.map(s => s.lines.length)); keep >= 0; keep--) {
		const fields = list.flatMap(s => {
			const shown = s.lines.slice(0, keep);
			if (shown.length < s.lines.length) {
				shown.push(`+${s.lines.length - shown.length} more`);
			}
			return linesToFields(s.heading, shown, s.separator);
		});
		if (size(fields) <= room && fields.length <= maxFields) {
			return fields;
		}
	}
	return [{ name: blank, value: `${total} answers` }];
}

// The text at the top of a post and the lists under it. used is what the title and footer take.
// The lists go in the description, an empty line apart. Fields hold more in all but leave a wider gap,
// so they're for when that's too long: then the first way of writing the lists that fits as it is, else
// the last one with its lists cut short
export function withSections(head: string, ways: Section[][], used: number): { description: string; fields: APIEmbedField[] } {
	const text = [head, ...ways[0].map(s => [s.heading, s.lines.join(s.separator)].filter(Boolean).join('\n'))].join('\n\n');
	if (text.length <= maxDescription) {
		return { description: text, fields: [] };
	}
	const room = maxTotal - used - head.length;
	for (const list of ways) {
		const fields = list.flatMap(s => linesToFields(s.heading, s.lines, s.separator));
		if (size(fields) <= room && fields.length <= maxFields) {
			return { description: head, fields };
		}
	}
	return { description: head, fields: trimmed(ways.at(-1)!, room) };
}
