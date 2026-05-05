import { afterEach, describe, expect, test } from 'bun:test';

const originalFetch = globalThis.fetch;
const originalLocalInferenceModel = process.env.LOCAL_INFERENCE_MODEL;
const originalLocalInferenceUrl = process.env.LOCAL_INFERENCE_URL;
const originalLocalReasoningEffort = process.env.LOCAL_REASONING_EFFORT;
const originalLocalInferenceEnableThinking = process.env.LOCAL_INFERENCE_ENABLE_THINKING;

afterEach(() => {
  globalThis.fetch = originalFetch;

  if (originalLocalInferenceModel === undefined) {
    delete process.env.LOCAL_INFERENCE_MODEL;
  } else {
    process.env.LOCAL_INFERENCE_MODEL = originalLocalInferenceModel;
  }

  if (originalLocalInferenceUrl === undefined) {
    delete process.env.LOCAL_INFERENCE_URL;
  } else {
    process.env.LOCAL_INFERENCE_URL = originalLocalInferenceUrl;
  }

  if (originalLocalReasoningEffort === undefined) {
    delete process.env.LOCAL_REASONING_EFFORT;
  } else {
    process.env.LOCAL_REASONING_EFFORT = originalLocalReasoningEffort;
  }

  if (originalLocalInferenceEnableThinking === undefined) {
    delete process.env.LOCAL_INFERENCE_ENABLE_THINKING;
  } else {
    process.env.LOCAL_INFERENCE_ENABLE_THINKING = originalLocalInferenceEnableThinking;
  }
});

describe('local inference provider configuration', () => {
  test('adds the configured LM Studio model to the local catalog', async () => {
    const { buildModelCatalog } = await import(
      '../../packages/global-services/src/services/inference/providers/index'
    );

    const models = buildModelCatalog('qwen/qwen3.5-9b');

    expect(models).toContainEqual({
      id: 'qwen/qwen3.5-9b',
      provider: 'local',
      inputCostPer1M: 1,
      outputCostPer1M: 3,
    });
  });

  test('normalizes an LM Studio base URL into the chat completions endpoint', async () => {
    const { normalizeLocalInferenceUrl } = await import(
      '../../packages/global-services/src/services/inference/providers/local'
    );

    expect(normalizeLocalInferenceUrl('http://127.0.0.1:1234')).toBe(
      'http://127.0.0.1:1234/v1/chat/completions',
    );
    expect(normalizeLocalInferenceUrl('http://127.0.0.1:1234/v1')).toBe(
      'http://127.0.0.1:1234/v1/chat/completions',
    );
    expect(normalizeLocalInferenceUrl('http://127.0.0.1:1234/v1/chat/completions')).toBe(
      'http://127.0.0.1:1234/v1/chat/completions',
    );
  });

  test('passes local reasoning effort through to LM Studio requests', async () => {
    process.env.LOCAL_INFERENCE_URL = 'http://127.0.0.1:1234';
    process.env.LOCAL_REASONING_EFFORT = 'none';

    const { localProvider } = await import(
      '../../packages/global-services/src/services/inference/providers/local'
    );

    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_url, init) => {
      requestBody = JSON.parse(init?.body as string);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Hello from Vera.' } }],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }) as typeof fetch;

    await localProvider.complete('qwen/qwen3.5-9b', [
      { role: 'user', content: 'hello' },
    ]);

    expect(requestBody?.reasoning_effort).toBe('none');
  });

  test('disables local model thinking by default for Qwen-compatible servers', async () => {
    process.env.LOCAL_INFERENCE_URL = 'http://127.0.0.1:1234';
    delete process.env.LOCAL_INFERENCE_ENABLE_THINKING;

    const { localProvider } = await import(
      '../../packages/global-services/src/services/inference/providers/local'
    );

    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_url, init) => {
      requestBody = JSON.parse(init?.body as string);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Hello from Vera.' } }],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }) as typeof fetch;

    await localProvider.complete('qwen3.6', [
      { role: 'user', content: 'hello' },
    ]);

    expect(requestBody?.chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  test('allows local model thinking to be enabled explicitly', async () => {
    process.env.LOCAL_INFERENCE_URL = 'http://127.0.0.1:1234';
    process.env.LOCAL_INFERENCE_ENABLE_THINKING = 'true';

    const { localProvider } = await import(
      '../../packages/global-services/src/services/inference/providers/local'
    );

    let requestBody: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_url, init) => {
      requestBody = JSON.parse(init?.body as string);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Hello from Vera.' } }],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }) as typeof fetch;

    await localProvider.complete('qwen3.6', [
      { role: 'user', content: 'hello' },
    ]);

    expect(requestBody?.chat_template_kwargs).toEqual({ enable_thinking: true });
  });
});
