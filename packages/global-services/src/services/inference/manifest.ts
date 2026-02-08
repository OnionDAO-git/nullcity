import type { ServiceManifest } from "../../types.js";

export const manifest: ServiceManifest = {
  id: "inference",
  name: "Inference Gateway",
  description:
    "LLM inference endpoint. Access multiple AI models for reasoning, generation, and analysis.",
  version: "1.0.0",
  pricing: {
    type: "per_token",
    inputCostPer1M: 2,
    outputCostPer1M: 10,
  }, // base rate shown (actual varies by model)
  availability: {
    locations: ["*"], // available everywhere
  },
  models: [
    {
      id: "claude-3-haiku",
      name: "Claude 3 Haiku",
      provider: "anthropic",
      inputCostPer1M: 2,
      outputCostPer1M: 10,
      contextWindow: 200000,
    },
    {
      id: "claude-sonnet-4-5",
      name: "Claude Sonnet 4.5",
      provider: "anthropic",
      inputCostPer1M: 30,
      outputCostPer1M: 150,
      contextWindow: 200000,
    },
    {
      id: "claude-opus-4",
      name: "Claude Opus 4",
      provider: "anthropic",
      inputCostPer1M: 150,
      outputCostPer1M: 750,
      contextWindow: 200000,
    },
    {
      id: "gpt-4o-mini",
      name: "GPT-4o Mini",
      provider: "openai",
      inputCostPer1M: 1.5,
      outputCostPer1M: 6,
      contextWindow: 128000,
    },
    {
      id: "gpt-4o",
      name: "GPT-4o",
      provider: "openai",
      inputCostPer1M: 25,
      outputCostPer1M: 100,
      contextWindow: 128000,
    },
  ],
};
