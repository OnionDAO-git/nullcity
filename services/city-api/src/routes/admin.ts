import { Hono } from "hono";
import { adminMiddleware } from "../middleware/admin.js";
import { loadGraph } from "../services/geography.js";

export const adminGeographyRouter = new Hono();

adminGeographyRouter.use("*", adminMiddleware);

adminGeographyRouter.post("/reload", async (c) => {
  const connectionCount = await loadGraph();

  return c.json({
    success: true,
    message: "Geography graph reloaded",
    connections: connectionCount,
  });
});
