import { Hono } from "hono";
import { z } from "zod";
import type { AgentRecord } from "../middleware/auth.js";
import { getProviderForModel, getModelInfo } from "../providers/index.js";
import {
  estimateCost,
  checkCredits,
  calculateCost,
  deductCredits,
} from "../billing.js";

// ─── Request Validation Schema ───

const completeRequestSchema = z.object({
  model: z.string().min(1),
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

// ─── Route ───

type Variables = { agent: AgentRecord };

export const completeRoute = new Hono<{ Variables: Variables }>();

completeRoute.post("/complete", async (c) => {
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

  // Check that model exists in catalog
  const modelInfo = getModelInfo(model);
  if (!modelInfo) {
    return c.json(
      {
        error: "unknown_model",
        message: `Model "${model}" is not available. Use GET /v1/models to see available models.`,
      },
      400
    );
  }

  // Get the provider for this model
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

  // Get agent from context
  const agent = c.get("agent");

  // Estimate cost before making the call
  const allMessageText = messages.map((m) => m.content).join(" ");
  const estimate = estimateCost(model, allMessageText, options?.maxTokens ?? 4096);
  const creditCheck = checkCredits(agent.credits, estimate.totalCost);

  if (!creditCheck.sufficient) {
    return c.json(
      {
        error: "insufficient_credits",
        balance: creditCheck.balance,
        estimatedCost: creditCheck.estimatedCost,
      },
      402
    );
  }

  // Make the inference call
  let providerResponse;
  try {
    providerResponse = await provider.complete(model, messages, options);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown provider error";
    console.error(`[complete] Provider error for agent ${agent.id}:`, message);
    return c.json(
      {
        error: "provider_error",
        message: `Inference call failed: ${message}`,
      },
      502
    );
  }

  // Calculate actual cost based on real token usage
  const actualCost = calculateCost(
    model,
    providerResponse.usage.inputTokens,
    providerResponse.usage.outputTokens
  );

  // Deduct credits
  try {
    await deductCredits(
      agent.id,
      actualCost.totalCost,
      model,
      providerResponse.usage.inputTokens,
      providerResponse.usage.outputTokens
    );
  } catch (err) {
    // Billing failure after successful inference: log but still return the result
    // The agent already consumed the provider resources
    console.error(`[complete] Billing error for agent ${agent.id}:`, err);
  }

  // Return response
  return c.json({
    completion: providerResponse.completion,
    usage: providerResponse.usage,
    cost: actualCost.totalCost,
    model,
  });
});
