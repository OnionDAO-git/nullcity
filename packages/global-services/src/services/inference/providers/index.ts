import { anthropicProvider } from "./anthropic.js";
import { openaiProvider } from "./openai.js";
import { localProvider } from "./local.js";

// ─── Types ───

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface InferenceOptions {
  temperature?: number;
  maxTokens?: number;
  stopSequences?: string[];
}

export interface ProviderResponse {
  completion: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
}

export interface Provider {
  name: string;
  models: string[];
  complete(
    model: string,
    messages: ChatMessage[],
    options?: InferenceOptions
  ): Promise<ProviderResponse>;
}

// ─── Model Catalog ───

export interface ModelCatalogEntry {
  id: string;
  provider: string;
  inputCostPer1M: number; // credits per 1M input tokens
  outputCostPer1M: number; // credits per 1M output tokens
}

export const DEFAULT_LOCAL_MODEL = "hermes-4.3-36b@q8_0";

const BASE_MODEL_CATALOG: ModelCatalogEntry[] = [
  { id: DEFAULT_LOCAL_MODEL, provider: "local", inputCostPer1M: 1, outputCostPer1M: 3 },
  { id: "claude-3-haiku", provider: "anthropic", inputCostPer1M: 2, outputCostPer1M: 10 },
  { id: "claude-sonnet-4-5", provider: "anthropic", inputCostPer1M: 30, outputCostPer1M: 150 },
  { id: "claude-opus-4", provider: "anthropic", inputCostPer1M: 150, outputCostPer1M: 750 },
  { id: "gpt-4o-mini", provider: "openai", inputCostPer1M: 1.5, outputCostPer1M: 6 },
  { id: "gpt-4o", provider: "openai", inputCostPer1M: 25, outputCostPer1M: 100 },
];

export function getConfiguredLocalModel(): string {
  const localModel = process.env.LOCAL_INFERENCE_MODEL?.trim();
  if (localModel) return localModel;

  const inferenceModel = process.env.INFERENCE_MODEL?.trim();
  if (process.env.LOCAL_INFERENCE_URL && inferenceModel) return inferenceModel;

  return DEFAULT_LOCAL_MODEL;
}

export function buildModelCatalog(localModelId = getConfiguredLocalModel()): ModelCatalogEntry[] {
  const catalog = [...BASE_MODEL_CATALOG];
  const normalizedLocalModel = localModelId.trim() || DEFAULT_LOCAL_MODEL;

  if (!catalog.some((model) => model.id === normalizedLocalModel)) {
    catalog.unshift({
      id: normalizedLocalModel,
      provider: "local",
      inputCostPer1M: 1,
      outputCostPer1M: 3,
    });
  }

  return catalog;
}

export const MODEL_CATALOG: ModelCatalogEntry[] = buildModelCatalog();
export const DEFAULT_MODEL = process.env.INFERENCE_MODEL?.trim() || getConfiguredLocalModel();

// ─── Provider Registry ───

const providers: Record<string, Provider> = {
  anthropic: anthropicProvider,
  openai: openaiProvider,
  local: localProvider,
};

/**
 * Look up a model by ID and return its catalog info.
 */
export function getModelInfo(modelId: string): ModelCatalogEntry | undefined {
  return MODEL_CATALOG.find((m) => m.id === modelId);
}

/**
 * Get the provider instance that serves a given model.
 */
export function getProviderForModel(modelId: string): Provider | undefined {
  const info = getModelInfo(modelId);
  if (!info) return undefined;
  return providers[info.provider];
}

/**
 * List all available models with their pricing.
 */
export function listModels(): ModelCatalogEntry[] {
  return MODEL_CATALOG;
}
