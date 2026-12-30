import type { FramedPost } from './frame.js';
import log from './log.js';
import type { SendableChannels, EmbedBuilder, ActionRowBuilder, Message as DiscordMessage, MessageMentionOptions } from 'discord.js';

interface FileAttachment {
	attachment: string;
	name: string;
}

interface MessageChunk {
	content: string;
	allowedMentions?: MessageMentionOptions;
	files?: FileAttachment[];
	embeds?: EmbedBuilder[];
	components?: ActionRowBuilder[];
}

const messageCharLimit = 2000;

export default class Message {
	text: string = '';
	files: FileAttachment[] = [];
	embeds: EmbedBuilder[] = [];
	components: ActionRowBuilder[] = [];
	onSend: ((sentMessage: DiscordMessage, message: Message) => Promise<void>) | null = null;
	// Who may be pinged. Left out, Discord's default: everyone mentioned
	allowedMentions?: MessageMentionOptions;
	// A post in the newer layout (frame.ts), sent as it is instead of the text and embeds
	post?: FramedPost;
	channel: SendableChannels | null = null;
	success: boolean = true;

	setText(text: string): this {
		this.text = text;
		return this;
	}

	addText(text: string): this {
		this.text += text;
		return this;
	}

	addFile(file: string): this {
		this.files.push({
			attachment: file,
			name: file.split('/').pop()!,
		});
		return this;
	}

	addEmbed(embed: EmbedBuilder): this {
		this.embeds.push(embed);
		return this;
	}

	setPost(post: FramedPost): this {
		this.post = post;
		return this;
	}

	addComponents(components: ActionRowBuilder[]): this {
		this.components = components;
		return this;
	}

	// The text split over as many messages as it needs, the last with the files, embeds and components
	private chunks(): MessageChunk[] {
		let chunks: MessageChunk[] = splitResponse(this.text).map(chunk => ({
			content: chunk,
			allowedMentions: this.allowedMentions,
		}));

		// Filter out chunks with only empty content (unless it's the only chunk with embeds/components)
		chunks = chunks.filter((chunk, idx) => {
			const hasContent = chunk.content.trim().length > 0;
			const isLastChunk = idx === chunks.length - 1;
			const hasEmbeds = this.embeds.length > 0;
			const hasComponents = this.components.length > 0;

			return hasContent || (isLastChunk && (hasEmbeds || hasComponents));
		});

		// If no chunks remain, create one with just embeds/components
		if (chunks.length === 0) {
			chunks = [{ content: '' }];
		}

		const lastChunk = chunks[chunks.length - 1];
		lastChunk.files = this.files;
		lastChunk.embeds = this.embeds;
		lastChunk.components = this.components;
		return chunks;
	}

	// Returns every message sent, since long text is split over several
	async send(channel?: SendableChannels): Promise<DiscordMessage[]> {
		if (channel) {
			this.channel = channel;
		}

		const chunks: (MessageChunk | FramedPost)[] = this.post ? [this.post] : this.chunks();

		const sent: DiscordMessage[] = [];
		for (const chunk of chunks) {
			try {
				const sentMessage = await this.channel!.send(chunk as any);
				sent.push(sentMessage);
				log('Message sent, ID: ' + sentMessage.id);
			} catch (error) {
				log.error('Failed to send message: ' + error);
				throw error;
			}
		}

		if (this.onSend) {
			await this.onSend(sent.at(-1)!, this);
		}

		return sent;
	}
}

export function splitResponse(response: string): string[] {
	const chunks: string[] = [];

	if (response.length <= messageCharLimit) {
		chunks.push(response);
		return chunks;
	}

	while (response.length) {
		const splitIndex = response.length <= messageCharLimit ? response.length : findSplitIndex(response);
		chunks.push(response.substring(0, splitIndex));
		response = response.substring(splitIndex).trim();
	}

	return chunks;
}

function findSplitIndex(response: string): number {
	const lastNewLine = response.lastIndexOf('\n', messageCharLimit);
	const lastCodeBlock = response.lastIndexOf('```', messageCharLimit);

	const splitIndex = Math.min(
		lastNewLine > -1 ? lastNewLine : messageCharLimit,
		lastCodeBlock > -1 ? lastCodeBlock : messageCharLimit
	);

	return splitIndex || messageCharLimit;
}
