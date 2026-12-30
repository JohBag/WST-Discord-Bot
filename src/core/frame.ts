import { ActionRowBuilder, ButtonBuilder, ContainerBuilder, MessageFlags, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from 'discord.js';
import type { BaseMessageOptions, MessageActionRowComponentBuilder } from 'discord.js';

// Posts in Discord's newer layout (Components V2): a frame with a coloured edge, holding texts with a
// small gap between them, divider lines, and buttons in rows or beside a text. Sign-ups and votes use
// it. Log posts stay embeds, for their columns

// Discord's limits: 40 blocks in a message, buttons included, and 4000 characters
export const maxBlocks = 40;
const maxText = 4000;

export type FramePart = TextDisplayBuilder | SectionBuilder | SeparatorBuilder | ActionRowBuilder<MessageActionRowComponentBuilder>;

export interface FramedPost extends Pick<BaseMessageOptions, 'components' | 'embeds' | 'allowedMentions'> {
	flags: MessageFlags.IsComponentsV2;
	components: ContainerBuilder[];
}

export function text(content: string): TextDisplayBuilder {
	return new TextDisplayBuilder().setContent(content);
}

// A text with a button beside it
export function textWithButton(content: string, button: ButtonBuilder): SectionBuilder {
	return new SectionBuilder().addTextDisplayComponents(text(content)).setButtonAccessory(button);
}

export function divider(): SeparatorBuilder {
	return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

// A little more room between two lists, without a line
export function gap(): SeparatorBuilder {
	return new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small);
}

// The large title, a link when there is one
export function titleLine(title: string, url?: string): string {
	return `## ${url ? `[${title.replace(/[[\]]/g, '\\$&')}](${url})` : title}`;
}

export function smallLine(content: string): string {
	return `-# ${content}`;
}

export function framedPost(color: number, parts: FramePart[]): FramedPost {
	const frame = new ContainerBuilder().setAccentColor(color);
	for (const part of parts) {
		if (part instanceof TextDisplayBuilder) {
			frame.addTextDisplayComponents(part);
		} else if (part instanceof SectionBuilder) {
			frame.addSectionComponents(part);
		} else if (part instanceof SeparatorBuilder) {
			frame.addSeparatorComponents(part);
		} else {
			frame.addActionRowComponents(part);
		}
	}
	// A post from before was an embed, and Discord only switches it when that's cleared
	return { flags: MessageFlags.IsComponentsV2, components: [frame], embeds: [], allowedMentions: { parse: [] } };
}

// ---- Lists ----

// A heading with its list under it
export interface Section {
	heading: string;
	lines: string[];
	separator: string;
}

export function listText(section: Section): string {
	return section.lines.join(section.separator);
}

const lengthOf = (sections: Section[]) => sections.reduce((sum, s) => sum + s.heading.length + 1 + listText(s).length, 0);

// The first way of writing the lists that fits, else the last one with its lists cut short, each saying
// how many more there are. used is how many characters the rest of the post takes
export function fitLists(ways: Section[][], used: number): Section[] {
	const room = maxText - used;
	const fitting = ways.find(way => lengthOf(way) <= room);
	if (fitting) {
		return fitting;
	}
	const last = ways.at(-1)!;
	const cut = (keep: number) => last.map(s => s.lines.length <= keep ? s : { ...s, lines: [...s.lines.slice(0, keep), `+${s.lines.length - keep} more`] });
	for (let keep = Math.max(...last.map(s => s.lines.length)) - 1; keep > 0; keep--) {
		if (lengthOf(cut(keep)) <= room) {
			return cut(keep);
		}
	}
	return cut(0);
}
