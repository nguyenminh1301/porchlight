export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON text produced by the model. */
  arguments: string;
}

export interface ChatMessage {
  role: ChatRole;
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** `finish` comes last and carries the provider's reason the reply ended, such as "stop" or "length". */
export type StreamEvent = { type: "text"; text: string } | { type: "tool_call"; call: ToolCall } | { type: "finish"; reason: string };

export interface ChatRequest {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  maxTokens?: number;
  /** Ask for a single JSON object as the reply. */
  responseFormat?: "json";
  signal?: AbortSignal;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  streamChat(request: ChatRequest): AsyncIterable<StreamEvent>;
}
