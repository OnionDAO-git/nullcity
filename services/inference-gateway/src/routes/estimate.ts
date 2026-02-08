import { Hono } from "hono";
import { z } from "zod";
import type { AgentRecord } from "../middleware/auth.js";
import { getModelInfo } from "../providers/index.js";
import { estimateCost, checkCredits } from "../billing.js";

// ─── Request Validation Schema ───

const estimateRequestSchema = z.object({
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
      maxTokens: z.number().int().positive().max(100_000).optional(),
    })
    .optional(),
});

// ─── Route ───

type Variables = { agent: AgentRecord };

export const estimateRoute = new Hono<{ Variables: Variables }>();

estimateRoute.post("/estimate", async (c) => {
  // Parse and validate request body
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
        message: `Model "${model}" is not available. Use GET /v1/models to see available models.`,
      },
      400
    );
  }

  const agent = c.get("agent");

  // Calculate estimate
  const allMessageText = messages.map((m) => m.content).join(" ");
  const estimate = estimateCost(model, allMessageText, options?.maxTokens ?? 4096);
  const creditCheck = checkCredits(agent.credits, estimate.totalCost);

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
    balance: creditCheck.balance,
    sufficient: creditCheck.sufficient,
  });
});
