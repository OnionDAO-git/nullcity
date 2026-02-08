import { Hono } from "hono";
import type { AgentRecord } from "../middleware/auth.js";
import { listModels } from "../providers/index.js";

type Variables = { agent: AgentRecord };

export const modelsRoute = new Hono<{ Variables: Variables }>();

modelsRoute.get("/models", (c) => {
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
