import type { Provider, ChatMessage, InferenceOptions, ProviderResponse } from "./index.js";

const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

/**
 * Maps our model IDs to actual OpenAI API model identifiers.
 */
const MODEL_MAP: Record<string, string> = {
  "gpt-4o-mini": "gpt-4o-mini",
  "gpt-4o": "gpt-4o",
};

function getApiKey(): string {
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    throw new Error("OPENAI_API_KEY environment variable is not set");
  }
  return key;
}

export const openaiProvider: Provider = {
  name: "openai",
  models: ["gpt-4o-mini", "gpt-4o"],

  async complete(
    model: string,
    messages: ChatMessage[],
    options?: InferenceOptions
  ): Promise<ProviderResponse> {
    const apiModel = MODEL_MAP[model];
    if (!apiModel) {
      throw new Error(`Unknown OpenAI model: ${model}`);
    }

    // OpenAI accepts system/user/assistant roles directly
    const apiMessages = messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));

    const body: Record<string, unknown> = {
      model: apiModel,
      messages: apiMessages,
    };

    if (options?.maxTokens !== undefined) {
      body.max_tokens = options.maxTokens;
    }

    if (options?.temperature !== undefined) {
      body.temperature = options.temperature;
    }

    if (options?.stopSequences && options.stopSequences.length > 0) {
      body.stop = options.stopSequences;
    }

    const response = await fetch(OPENAI_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getApiKey()}`,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `OpenAI API error (${response.status}): ${errorBody}`
      );
    }

    const data = (await response.json()) as {
      choices: { message: { content: string } }[];
      usage: {
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
      };
    };

    const completion = data.choices[0]?.message?.content ?? "";
    const inputTokens = data.usage.prompt_tokens;
    const outputTokens = data.usage.completion_tokens;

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
