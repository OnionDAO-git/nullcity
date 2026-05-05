import type { Provider, ChatMessage, InferenceOptions, ProviderResponse } from "./index.js";

const DEFAULT_LOCAL_MODEL = "hermes-4.3-36b@q8_0";
const DEFAULT_LOCAL_API_URL = "http://localhost:8080/v1/chat/completions";

function getConfiguredLocalModel(): string {
  const localModel = process.env.LOCAL_INFERENCE_MODEL?.trim();
  if (localModel) return localModel;

  const inferenceModel = process.env.INFERENCE_MODEL?.trim();
  if (process.env.LOCAL_INFERENCE_URL && inferenceModel) return inferenceModel;

  return DEFAULT_LOCAL_MODEL;
}

function getLocalProviderModels(): string[] {
  const configured = getConfiguredLocalModel();
  if (configured === DEFAULT_LOCAL_MODEL) return [DEFAULT_LOCAL_MODEL];
  return [configured, DEFAULT_LOCAL_MODEL];
}

export function normalizeLocalInferenceUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_LOCAL_API_URL;
  if (trimmed.endsWith("/v1/chat/completions")) return trimmed;
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function getLocalApiUrl(): string {
  return normalizeLocalInferenceUrl(process.env.LOCAL_INFERENCE_URL ?? DEFAULT_LOCAL_API_URL);
}

function getLocalThinkingEnabled(): boolean {
  const configured = process.env.LOCAL_INFERENCE_ENABLE_THINKING?.trim().toLowerCase();
  if (!configured) return false;

  return ["1", "true", "yes", "on"].includes(configured);
}

export const localProvider: Provider = {
  name: "local",
  models: getLocalProviderModels(),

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
      chat_template_kwargs: {
        enable_thinking: getLocalThinkingEnabled(),
      },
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

    const reasoningEffort = process.env.LOCAL_REASONING_EFFORT?.trim();
    if (reasoningEffort) {
      body.reasoning_effort = reasoningEffort;
    }

    const response = await fetch(getLocalApiUrl(), {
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
