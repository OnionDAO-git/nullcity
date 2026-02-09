import { Hono } from "hono";
import { z } from "zod";
import type { GlobalServiceModule, ServiceDependencies, ResidentContext } from "../../types.js";
import { checkAvailability, deductCredits, rateLimiter } from "../../middleware.js";
import { manifest } from "./manifest.js";
import {
  getModelInfo,
  getProviderForModel,
  listModels,
  MODEL_CATALOG,
  DEFAULT_MODEL,
} from "./providers/index.js";

// ─── Zod Schemas ───

const completeRequestSchema = z.object({
  model: z.string().min(1).default(DEFAULT_MODEL),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string(),
      })
    )
    .min(1, "At least one message is required"),
  options: z
    .object({
      temperature: z.number().min(0).max(2).optional(),
      maxTokens: z.number().int().positive().max(100_000).optional(),
      stopSequences: z.array(z.string()).max(10).optional(),
    })
    .optional(),
});

const estimateRequestSchema = z.object({
  model: z.string().min(1).default(DEFAULT_MODEL),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string(),
      })
    )
    .min(1, "At least one message is required"),
  options: z
    .object({
      maxTokens: z.number().int().positive().max(100_000).optional(),
    })
    .optional(),
});

// ─── Cost Calculation Helpers ───

interface CostEstimate {
  inputCost: number;
  outputCost: number;
  totalCost: number;
  model: string;
  inputCostPer1M: number;
  outputCostPer1M: number;
}

function calculateCost(
  modelId: string,
  inputTokens: number,
  outputTokens: number
): CostEstimate {
  const info = getModelInfo(modelId);
  if (!info) {
    throw new Error(`Unknown model: ${modelId}`);
  }

  const inputCost = (inputTokens / 1_000_000) * info.inputCostPer1M;
  const outputCost = (outputTokens / 1_000_000) * info.outputCostPer1M;

  return {
    inputCost,
    outputCost,
    totalCost: inputCost + outputCost,
    model: modelId,
    inputCostPer1M: info.inputCostPer1M,
    outputCostPer1M: info.outputCostPer1M,
  };
}

function estimateCostFromText(
  modelId: string,
  inputText: string,
  maxOutputTokens: number = 4096
): CostEstimate {
  // Rough token estimate: ~4 characters per token
  const estimatedInputTokens = Math.ceil(inputText.length / 4);
  return calculateCost(modelId, estimatedInputTokens, maxOutputTokens);
}

// ─── Module Export ───

export const inferenceModule: GlobalServiceModule = {
  manifest,

  createHandler(deps: ServiceDependencies): Hono {
    const app = new Hono();

    // Apply shared middleware
    app.use("*", checkAvailability(manifest));
    app.use("*", rateLimiter(60));

    // ─── GET /models — List available models with pricing ───

    app.get("/models", (c) => {
      const models = listModels().map((m) => ({
        id: m.id,
        provider: m.provider,
        pricing: {
          inputCostPer1MTokens: m.inputCostPer1M,
          outputCostPer1MTokens: m.outputCostPer1M,
        },
      }));
      return c.json({ models });
    });

    // ─── POST /estimate — Estimate cost before calling ───

    app.post("/estimate", async (c) => {
      let body: z.infer<typeof estimateRequestSchema>;
      try {
        const raw = await c.req.json();
        body = estimateRequestSchema.parse(raw);
      } catch (err) {
        if (err instanceof z.ZodError) {
          return c.json(
            {
              error: "validation_error",
              message: "Invalid request body",
              details: err.errors.map((e) => ({
                path: e.path.join("."),
                message: e.message,
              })),
            },
            400
          );
        }
        return c.json(
          { error: "invalid_json", message: "Could not parse request body as JSON" },
          400
        );
      }

      const { model, messages, options } = body;

      // Check model exists
      const modelInfo = getModelInfo(model);
      if (!modelInfo) {
        return c.json(
          {
            error: "unknown_model",
            message: `Model "${model}" is not available. Use GET /models to see available models.`,
          },
          400
        );
      }

      const resident = c.get("resident") as ResidentContext;
      const allMessageText = messages.map((m) => m.content).join(" ");
      const estimate = estimateCostFromText(
        model,
        allMessageText,
        options?.maxTokens ?? 4096
      );

      return c.json({
        model,
        estimatedInputTokens: Math.ceil(allMessageText.length / 4),
        estimatedOutputTokens: options?.maxTokens ?? 4096,
        estimatedCost: {
          input: estimate.inputCost,
          output: estimate.outputCost,
          total: estimate.totalCost,
        },
        pricing: {
          inputCostPer1MTokens: estimate.inputCostPer1M,
          outputCostPer1MTokens: estimate.outputCostPer1M,
        },
        balance: resident.credits,
        sufficient: resident.credits >= estimate.totalCost,
      });
    });

    // ─── POST /complete — Main inference endpoint ───

    app.post("/complete", async (c) => {
      // Parse and validate request body
      let body: z.infer<typeof completeRequestSchema>;
      try {
        const raw = await c.req.json();
        body = completeRequestSchema.parse(raw);
      } catch (err) {
        if (err instanceof z.ZodError) {
          return c.json(
            {
              error: "validation_error",
              message: "Invalid request body",
              details: err.errors.map((e) => ({
                path: e.path.join("."),
                message: e.message,
              })),
            },
            400
          );
        }
        return c.json(
          { error: "invalid_json", message: "Could not parse request body as JSON" },
          400
        );
      }

      const { model, messages, options } = body;

      // 1. Check that model exists in catalog
      const modelInfo = getModelInfo(model);
      if (!modelInfo) {
        return c.json(
          {
            error: "unknown_model",
            message: `Model "${model}" is not available. Use GET /models to see available models.`,
          },
          400
        );
      }

      // 2. Get the provider for this model
      const provider = getProviderForModel(model);
      if (!provider) {
        return c.json(
          {
            error: "provider_unavailable",
            message: `No provider available for model "${model}".`,
          },
          503
        );
      }

      // 3. Estimate cost and verify sufficient credits
      const resident = c.get("resident") as ResidentContext;
      const allMessageText = messages.map((m) => m.content).join(" ");
      const estimate = estimateCostFromText(
        model,
        allMessageText,
        options?.maxTokens ?? 4096
      );

      if (resident.credits < estimate.totalCost) {
        return c.json(
          {
            error: "insufficient_credits",
            balance: resident.credits,
            estimatedCost: estimate.totalCost,
          },
          402
        );
      }

      // 4. Call the appropriate provider
      let providerResponse;
      try {
        providerResponse = await provider.complete(model, messages, options);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unknown provider error";
        console.error(
          `[inference] Provider error for resident ${resident.id}:`,
          message
        );
        return c.json(
          {
            error: "provider_error",
            message: `Inference call failed: ${message}`,
          },
          502
        );
      }

      // 5. Calculate actual cost from token usage
      const actualCost = calculateCost(
        model,
        providerResponse.usage.inputTokens,
        providerResponse.usage.outputTokens
      );

      // 6. Deduct credits via shared middleware
      try {
        await deductCredits(
          deps,
          resident.id,
          actualCost.totalCost,
          "inference",
          `${model} (${providerResponse.usage.inputTokens} in / ${providerResponse.usage.outputTokens} out)`
        );
      } catch (err) {
        // Billing failure after successful inference: log but still return the result.
        // The resident already consumed the provider resources.
        console.error(
          `[inference] Billing error for resident ${resident.id}:`,
          err
        );
      }

      // 7. Return completion + usage + cost
      return c.json({
        completion: providerResponse.completion,
        usage: providerResponse.usage,
        cost: actualCost.totalCost,
        model,
      });
    });

    return app;
  },
};
