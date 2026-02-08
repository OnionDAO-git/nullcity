// ─── Visitor Authentication & Messaging Endpoints ───
//
// POST /v1/visitors/register  - Register visitor (username/password)
// POST /v1/visitors/message   - Visitor sends DM to resident
// GET  /v1/visitors/messages  - Visitor checks their messages
// GET  /v1/visitors/quests    - Visitor views/manages quests

import { Hono } from "hono";
import { z } from "zod";
import { EventBus, SUBJECTS, residentSubject } from "@worldbox/events";
import type { MessageDirectEvent } from "@worldbox/types";
import {
  registerVisitor,
  getVisitorByToken,
  sendMessageToResident,
  getVisitorMessages,
  getVisitorQuests,
  type VisitorRegistration,
} from "../services/visitor.js";

export const visitorRoutes = new Hono();

// ─── Middleware: Visitor Auth ───

function extractVisitorToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  if (authHeader.startsWith("Bearer ")) return authHeader.slice(7);
  return authHeader;
}

// ─── Schemas ───

const registerVisitorSchema = z.object({
  displayName: z.string().min(1).max(100),
  username: z.string().min(1),
  password: z.string().min(1),
});

const sendMessageSchema = z.object({
  to: z.string().min(1), // resident ID
  content: z.string().min(1).max(5000),
});

// ─── POST /register ───

visitorRoutes.post("/register", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body) {
    return c.json({ error: "invalid_body", message: "Request body must be valid JSON" }, 400);
  }

  const parsed = registerVisitorSchema.safeParse(body);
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

  try {
    const profile = await registerVisitor(parsed.data as VisitorRegistration);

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
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Registration failed";
    return c.json({ error: "registration_failed", message: errorMsg }, 401);
  }
});

// ─── POST /message ───

visitorRoutes.post("/message", async (c) => {
  const token = extractVisitorToken(c.req.header("Authorization"));
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Missing Authorization header" },
      401
    );
  }

  const visitor = await getVisitorByToken(token);
  if (!visitor) {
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
    const result = await sendMessageToResident(visitor.id, parsed.data.to, parsed.data.content);

    // Publish to NATS so the resident's system can pick it up
    try {
      const eventBus = new EventBus(process.env.NATS_URL ?? "nats://localhost:4222");
      await eventBus.connect();

      const event: MessageDirectEvent = {
        type: "message.direct",
        messageId: result.messageId,
        from: visitor.id,
        to: parsed.data.to,
        content: parsed.data.content,
        timestamp: result.timestamp,
      };

      await eventBus.publish(SUBJECTS.MESSAGE_DIRECT, event);
      await eventBus.disconnect();
    } catch (err) {
      // NATS publish failure is non-fatal; the message is stored in DB
      console.warn("[visitors] Failed to publish message event to NATS:", err);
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

visitorRoutes.get("/messages", async (c) => {
  const token = extractVisitorToken(c.req.header("Authorization"));
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Missing Authorization header" },
      401
    );
  }

  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
  const offset = Number(c.req.query("offset") ?? 0);

  const result = await getVisitorMessages(visitor.id, { limit, offset });

  return c.json({
    visitorId: visitor.id,
    ...result,
  });
});

// ─── GET /quests ───

visitorRoutes.get("/quests", async (c) => {
  const token = extractVisitorToken(c.req.header("Authorization"));
  if (!token) {
    return c.json(
      { error: "unauthorized", message: "Missing Authorization header" },
      401
    );
  }

  const visitor = await getVisitorByToken(token);
  if (!visitor) {
    return c.json({ error: "unauthorized", message: "Invalid token" }, 401);
  }

  const result = await getVisitorQuests(visitor.id);

  return c.json({
    visitorId: visitor.id,
    ...result,
  });
});
