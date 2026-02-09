import type { Provider, ChatMessage, InferenceOptions, ProviderResponse } from "./index.js";

const LOCAL_API_URL = process.env.LOCAL_INFERENCE_URL ?? "http://localhost:8080/v1/chat/completions";

export const localProvider: Provider = {
  name: "local",
  models: ["hermes-4.3-36b@q8_0"],

  async complete(
    model: string,
    messages: ChatMessage[],
    options?: InferenceOptions
  ): Promise<ProviderResponse> {
    const apiMessages = messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));

    const body: Record<string, unknown> = {
      model,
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

    const response = await fetch(LOCAL_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `Local inference error (${response.status}): ${errorBody}`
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
