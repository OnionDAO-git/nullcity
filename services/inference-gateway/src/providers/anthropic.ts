import type { Provider, ChatMessage, InferenceOptions, ProviderResponse } from "./index.js";

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_API_VERSION = "2023-06-01";

/**
 * Maps our model IDs to actual Anthropic API model identifiers.
 */
const MODEL_MAP: Record<string, string> = {
  "claude-3-haiku": "claude-3-haiku-20240307",
  "claude-sonnet-4-5": "claude-sonnet-4-5-20250514",
  "claude-opus-4": "claude-opus-4-20250514",
};

function getApiKey(): string {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    throw new Error("ANTHROPIC_API_KEY environment variable is not set");
  }
  return key;
}

export const anthropicProvider: Provider = {
  name: "anthropic",
  models: ["claude-3-haiku", "claude-sonnet-4-5", "claude-opus-4"],

  async complete(
    model: string,
    messages: ChatMessage[],
    options?: InferenceOptions
  ): Promise<ProviderResponse> {
    const apiModel = MODEL_MAP[model];
    if (!apiModel) {
      throw new Error(`Unknown Anthropic model: ${model}`);
    }

    // Anthropic's API separates system messages from the messages array
    let systemPrompt: string | undefined;
    const apiMessages: { role: "user" | "assistant"; content: string }[] = [];

    for (const msg of messages) {
      if (msg.role === "system") {
        // Concatenate multiple system messages if present
        systemPrompt = systemPrompt ? `${systemPrompt}\n\n${msg.content}` : msg.content;
      } else {
        apiMessages.push({ role: msg.role, content: msg.content });
      }
    }

    // Build request body
    const body: Record<string, unknown> = {
      model: apiModel,
      messages: apiMessages,
      max_tokens: options?.maxTokens ?? 4096,
    };

    if (systemPrompt) {
      body.system = systemPrompt;
    }

    if (options?.temperature !== undefined) {
      body.temperature = options.temperature;
    }

    if (options?.stopSequences && options.stopSequences.length > 0) {
      body.stop_sequences = options.stopSequences;
    }

    const response = await fetch(ANTHROPIC_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": getApiKey(),
        "anthropic-version": ANTHROPIC_API_VERSION,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `Anthropic API error (${response.status}): ${errorBody}`
      );
    }

    const data = (await response.json()) as {
      content: { type: string; text: string }[];
      usage: { input_tokens: number; output_tokens: number };
    };

    // Extract text from content blocks
    const completion = data.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");

    const inputTokens = data.usage.input_tokens;
    const outputTokens = data.usage.output_tokens;

    return {
      completion,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
      },
    };
  },
};
