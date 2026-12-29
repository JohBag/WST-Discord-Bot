import Anthropic from '@anthropic-ai/sdk';
import { secrets } from '../core/config.js';
import { formatMessage } from './conversation.js';
import type { ChatMessage, ChatReply, ReplyRequest } from './conversation.js';
import { selectTools } from './tools.js';

// Replies are kept short by the prompt; this only stops a runaway answer
const maxTokens = 1024;
// Searches allowed per reply, which keeps the cost and the wait down
const maxSearches = 2;

let client: Anthropic | undefined;

// Created on first use, so the bot runs without an Anthropic key as long as no Claude model is configured
function getClient(): Anthropic {
	if (!secrets.keys.anthropic) {
		throw new Error('ANTHROPIC_API_KEY is not set');
	}
	client ??= new Anthropic({ apiKey: secrets.keys.anthropic });
	return client;
}

interface ClaudeMessage {
	role: 'user' | 'assistant';
	// Plain text unless the turn has pictures
	content: string | Anthropic.Messages.ContentBlockParam[];
}

// Claude expects turns that start with someone else's message and end on one to reply to. Several
// people talking in a row become a single turn, one line each, with pictures after the line they came with.
export function toClaudeMessages(conversation: ChatMessage[]): ClaudeMessage[] {
	const turns: { role: ClaudeMessage['role']; blocks: Anthropic.Messages.ContentBlockParam[] }[] = [];
	for (const message of conversation) {
		const role = message.fromBot ? 'assistant' : 'user';
		if (turns.at(-1)?.role !== role) {
			turns.push({ role, blocks: [] });
		}
		const blocks = turns.at(-1)!.blocks;
		const last = blocks.at(-1);
		if (last?.type === 'text') {
			last.text += '\n' + formatMessage(message);
		} else {
			blocks.push({ type: 'text', text: formatMessage(message) });
		}
		for (const image of message.images ?? []) {
			blocks.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } });
		}
	}

	const messages: ClaudeMessage[] = turns.map(({ role, blocks }) => ({
		role,
		content: blocks.length === 1 && blocks[0].type === 'text' ? blocks[0].text : blocks,
	}));

	while (messages[0]?.role === 'assistant') {
		messages.shift();
	}
	while (messages.at(-1)?.role === 'assistant') {
		messages.pop();
	}
	return messages;
}

// Everything up to the marker is cached, which covers the tools too: they come before the system prompt
export function systemBlocks(systemPrompt: string, stablePrompt?: string): string | Anthropic.Messages.TextBlockParam[] {
	if (!stablePrompt || !systemPrompt.startsWith(stablePrompt)) {
		return systemPrompt;
	}
	const rest = systemPrompt.slice(stablePrompt.length).trim();
	return [
		{ type: 'text', text: stablePrompt, cache_control: { type: 'ephemeral' } },
		...rest ? [{ type: 'text' as const, text: rest }] : [],
	];
}

export async function generateClaudeReply(request: ReplyRequest): Promise<ChatReply> {
	const messages = toClaudeMessages(request.conversation);
	if (messages.length === 0) {
		throw new Error('There is no message to reply to');
	}

	const allowedTools: Anthropic.Messages.ToolUnion[] = [];
	if (selectTools(request.tools).length > 0) {
		allowedTools.push(...selectTools(request.tools).map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })));
	}
	if (request.webSearch) {
		allowedTools.push({ type: 'web_search_20250305', name: 'web_search', max_uses: maxSearches });
	}

	const response = await getClient().messages.create({
		model: request.model,
		max_tokens: maxTokens,
		system: systemBlocks(request.systemPrompt, request.stablePrompt),
		messages,
		tools: allowedTools.length > 0 ? allowedTools : undefined,
	});

	// Claude may say something before searching ("Let me check"); the reply is what follows the last search
	const afterSearch = response.content.map(block => block.type).lastIndexOf('web_search_tool_result') + 1;
	return {
		text: response.content.slice(afterSearch).map(block => block.type === 'text' ? block.text : '').join('').trim(),
		toolCalls: response.content.flatMap(block => block.type === 'tool_use'
			? [{ name: block.name, args: block.input as Record<string, any> }]
			: []),
		usage: {
			inputTokens: response.usage.input_tokens,
			cachedTokens: response.usage.cache_read_input_tokens ?? 0,
			cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
			outputTokens: response.usage.output_tokens,
			searches: response.usage.server_tool_use?.web_search_requests ?? 0,
		},
	};
}

// A channel's replies wait for this, so it gives up long before the SDK's 10 minutes
const choiceTimeoutMs = 20 * 1000;

export interface ChoiceRequest {
	model: string;
	systemPrompt: string;
	text: string;
	// JSON Schema of the object to return
	schema: Record<string, unknown>;
	// How long to wait and how often to try again, when the default is too patient
	timeoutMs?: number;
	retries?: number;
}

// Has the model fill in a small form instead of writing a reply. Enum values can come back with other
// capitals, so the caller still checks them. Errors never carry what the model wrote or was told
export async function generateChoice(request: ChoiceRequest): Promise<Record<string, unknown>> {
	const response = await getClient().messages.create({
		model: request.model,
		// Thinking counts towards this
		max_tokens: maxTokens * 2,
		system: request.systemPrompt,
		messages: [{ role: 'user', content: request.text }],
		// Turns thinking off on Sonnet 5.5, the only model that takes it. Low effort keeps it short on the rest
		thinking: request.model === 'claude-sonnet-5-5' ? { type: 'between_tools' } : undefined,
		output_config: { effort: 'low', format: { type: 'json_schema', schema: request.schema } },
	}, { timeout: request.timeoutMs ?? choiceTimeoutMs, maxRetries: request.retries ?? 1 });
	// A refusal or a cut-off answer doesn't follow the schema
	if (response.stop_reason !== 'end_turn') {
		throw new Error(`the model stopped early (${response.stop_reason})`);
	}
	try {
		return JSON.parse(response.content.map(block => block.type === 'text' ? block.text : '').join(''));
	} catch {
		throw new Error('the model returned something else than JSON');
	}
}
