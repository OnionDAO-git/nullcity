// ─── Human Authentication & Messaging Endpoints ───
//
// POST /v1/humans/register  - Register human (OAuth callback)
// POST /v1/humans/message   - Human sends DM to agent
// GET  /v1/humans/messages  - Human checks their messages
// GET  /v1/humans/quests    - Human views/manages quests

import { Hono } from "hono";
import { z } from "zod";
import { EventBus, SUBJECTS, agentSubject } from "@worldbox/events";
import type { MessageDirectEvent } from "@worldbox/types";
import {
  registerHuman,
  getHumanByToken,
  sendMessageToAgent,
  getHumanMessages,
  getHumanQuests,
  type HumanRegistration,
} from "../services/human-agent.js";

export const humanRoutes = new Hono();

// ─── Middleware: Human Auth ───

function extractHumanToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  if (authHeader.startsWith("Bearer ")) return authHeader.slice(7);
  return authHeader;
}

// ─── Schemas ───

const registerHumanSchema = z.object({
  displayName: z.string().min(1).max(100),
  authProvider: z.string().min(1), // "discord", "github", "google", etc.
  authProviderId: z.string().min(1),
});

const sendMessageSchema = z.object({
  to: z.string().min(1), // agent ID
  content: z.string().min(1).max(5000),
});

// ─── POST /register ───

humanRoutes.post("/register", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = registerHumanSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: "validation_error",
        message: "Invalid registration data",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  const profile = await registerHuman(parsed.data as HumanRegistration);

  return c.json(
    {
      id: profile.id,
      displayName: profile.displayName,
      apiToken: profile.apiToken,
      currentLocation: profile.currentLocation,
      registeredAt: profile.registeredAt,
    },
    201
  );
});

// ─── POST /message ───

humanRoutes.post("/message", async (c) => {
  const token = extractHumanToken(c.req.header("Authorization"));
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Missing Authorization header" },
      401
    );
  }

  const human = await getHumanByToken(token);
  if (!human) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = sendMessageSchema.safeParse(body);
  if (!parsed.success) {
    return c.json(
      {
        error: "validation_error",
        message: "Invalid message data",
        details: parsed.error.flatten().fieldErrors,
      },
      400
    );
  }

  try {
    const result = await sendMessageToAgent(human.id, parsed.data.to, parsed.data.content);

    // Publish to NATS so the agent's system can pick it up
    try {
      const eventBus = new EventBus(process.env.NATS_URL ?? "nats://localhost:4222");
      await eventBus.connect();

      const event: MessageDirectEvent = {
        type: "message.direct",
        messageId: result.messageId,
        from: human.id,
        to: parsed.data.to,
        content: parsed.data.content,
        timestamp: result.timestamp,
      };

      await eventBus.publish(SUBJECTS.MESSAGE_DIRECT, event);
      await eventBus.disconnect();
    } catch (err) {
      // NATS publish failure is non-fatal; the message is stored in DB
      console.warn("[humans] Failed to publish message event to NATS:", err);
    }

    return c.json({
      success: true,
      messageId: result.messageId,
      to: parsed.data.to,
      timestamp: result.timestamp,
    });
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Failed to send message";
    return c.json({ error: "message_failed", message: errorMsg }, 400);
  }
});

// ─── GET /messages ───

humanRoutes.get("/messages", async (c) => {
  const token = extractHumanToken(c.req.header("Authorization"));
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Missing Authorization header" },
      401
    );
  }

  const human = await getHumanByToken(token);
  if (!human) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);

  const result = await getHumanMessages(human.id, { limit, offset });

  return c.json({
    humanId: human.id,
    ...result,
  });
});

// ─── GET /quests ───

humanRoutes.get("/quests", async (c) => {
  const token = extractHumanToken(c.req.header("Authorization"));
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Missing Authorization header" },
      401
    );
  }

  const human = await getHumanByToken(token);
  if (!human) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  const result = await getHumanQuests(human.id);

  return c.json({
    humanId: human.id,
    ...result,
  });
});
