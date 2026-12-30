import type { FramedPost } from './frame.js';

// Takes a framed post apart, for the tests

type Block = { type: number; content?: string; label?: string; components?: Block[]; accessory?: Block };

const flat = (blocks: Block[]): Block[] => blocks.flatMap(b => [b, ...flat(b.components ?? []), ...(b.accessory ? flat([b.accessory]) : [])]);

export function readPost(post: FramedPost) {
	const frame = post.components[0].toJSON() as unknown as Block & { accent_color: number };
	const blocks = flat([frame]);
	const texts = blocks.flatMap(b => b.content ?? []);
	const middle = texts.slice(1, -1);
	return {
		color: frame.accent_color,
		// The title line, then what's under it
		title: texts[0].split('\n')[0],
		head: texts[0].split('\n').slice(1).join('\n'),
		// Each heading with the list under it, whether they share a text or not
		lists: middle.join('\n').split(/\n(?=\*\*.+\*\* \(\d+\)(?:\n|$))/).map(list => [list.split('\n')[0], list.split('\n').slice(1).join('\n')]),
		footer: texts.at(-1)!,
		buttons: blocks.filter(b => b.type === 2) as unknown as { label: string; custom_id: string; disabled?: boolean }[],
		blocks: blocks.length,
		characters: texts.reduce((sum, t) => sum + t.length, 0),
	};
}
