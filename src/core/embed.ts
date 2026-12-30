// Discord's limit for a field's text
export const maxField = 1024;
// A field needs some name, so one without gets a zero-width space, which shows as an empty line
export const blank = '​';

// The heading of a list with its count, only the label in bold: "**Tanks** (2)". In an embed it's the
// first line of the field's text, since Discord shows a field's own name all in bold
export function countHeading(label: string, count: number): string {
	return `**${label.replace(/[*\\]/g, '\\$&')}** (${count})`;
}
