import type { APIEmbedField } from 'discord.js';

// Fitting lists into an embed

// Discord's embed limits: 6000 characters in all, 1024 per field, 25 fields
export const maxTotal = 6000;
export const maxField = 1024;
const maxFields = 25;
// A field needs some value, so an empty list gets a zero-width space
export const blank = '​';

// A heading with its list under it
export interface Section {
	heading: string;
	lines: string[];
	separator: string;
}

// Lines into as many fields as they need, the first under the heading, the rest untitled
function linesToFields(heading: string, lines: string[], separator = '\n'): APIEmbedField[] {
	const fields: APIEmbedField[] = [];
	let value = '';
	for (const line of lines) {
		if (value && value.length + separator.length + line.length > maxField) {
			fields.push({ name: fields.length === 0 ? heading : blank, value });
			value = '';
		}
		value = value ? value + separator + line : line;
	}
	fields.push({ name: fields.length === 0 ? heading : blank, value: value || blank });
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

// The first way of writing the lists that fits as it is, else the last one with its lists cut short.
// room is what the title, description and footer leave of the embed
export function fitSections(ways: Section[][], room: number): APIEmbedField[] {
	for (const list of ways) {
		const fields = list.flatMap(s => linesToFields(s.heading, s.lines, s.separator));
		if (size(fields) <= room && fields.length <= maxFields) {
			return fields;
		}
	}
	return trimmed(ways.at(-1)!, room);
}
