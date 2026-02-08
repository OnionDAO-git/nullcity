import { Hono } from "hono";
import { completeRoute } from "./routes/complete.js";
import { modelsRoute } from "./routes/models.js";
import { estimateRoute } from "./routes/estimate.js";
import { authMiddleware } from "./middleware/auth.js";
import { rateLimitMiddleware } from "./middleware/auth.js";

// ─── Hono App with typed variables ───

type Variables = {
  agent: import("./middleware/auth.js").AgentRecord;
};

const app = new Hono<{ Variables: Variables }>();

// ─── Health check (unauthenticated) ───

app.get("/health", (c) => c.json({ status: "ok", service: "inference-gateway" }));

// ─── All /v1/* routes require authentication + rate limiting ───

const v1 = new Hono<{ Variables: Variables }>();
v1.use("*", authMiddleware);
v1.use("*", rateLimitMiddleware);

v1.route("/", completeRoute);
v1.route("/", modelsRoute);
v1.route("/", estimateRoute);

app.route("/v1", v1);

export { app };
