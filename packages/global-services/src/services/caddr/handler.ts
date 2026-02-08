import { Hono } from "hono";
import { z } from "zod";
import { eq, and, desc } from "drizzle-orm";
import type { GlobalServiceModule, ServiceDependencies, ResidentContext } from "../../types.js";
import { checkAvailability, rateLimiter } from "../../middleware.js";
import { manifest } from "./manifest.js";

// ─── Zod Schemas ───

const sendSchema = z.object({
  caddrId: z.string().min(1),
  content: z.string().min(1).max(5000),
  replyToCaddr: z.string().optional(), // sender's CADDR for reply path
});

const markReadSchema = z.object({
  messageIds: z.array(z.string().min(1)).min(1).max(100),
});

const replySchema = z.object({
  messageId: z.string().min(1), // original message to reply to
  content: z.string().min(1).max(5000),
});

// ─── Module Export ───

export const caddrModule: GlobalServiceModule = {
  manifest,

  createHandler(deps: ServiceDependencies): Hono {
    const app = new Hono();

    // Apply shared middleware
    app.use("*", checkAvailability(manifest));
    app.use("*", rateLimiter(60));

    // ─── POST /register — Register a CADDR (one per resident, idempotent) ───

    app.post("/register", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const { caddrAddresses } = await import("@worldbox/db");

      // Check if resident already has a CADDR
      const [existing] = await deps.db
        .select()
        .from(caddrAddresses)
        .where(eq(caddrAddresses.residentId, resident.id))
        .limit(1);

      if (existing) {
        return c.json({
          caddrId: existing.id,
          residentId: existing.residentId,
          createdAt: existing.createdAt.toISOString(),
          alreadyExisted: true,
        });
      }

      const caddrId = `caddr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

      const [inserted] = await deps.db
        .insert(caddrAddresses)
        .values({
          id: caddrId,
          residentId: resident.id,
        })
        .returning();

      return c.json(
        {
          caddrId: inserted.id,
          residentId: inserted.residentId,
          createdAt: inserted.createdAt.toISOString(),
          alreadyExisted: false,
        },
        201
      );
    });

    // ─── GET /address — Get resident's own CADDR ───

    app.get("/address", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const { caddrAddresses } = await import("@worldbox/db");

      const [caddr] = await deps.db
        .select()
        .from(caddrAddresses)
        .where(eq(caddrAddresses.residentId, resident.id))
        .limit(1);

      if (!caddr) {
        return c.json(
          { error: "NOT_REGISTERED", message: "You have not registered a CADDR. POST /register first." },
          404
        );
      }

      return c.json({
        caddrId: caddr.id,
        residentId: caddr.residentId,
        createdAt: caddr.createdAt.toISOString(),
      });
    });

    // ─── POST /send — Send message to any CADDR ───

    app.post("/send", async (c) => {
      const resident = c.get("resident") as ResidentContext;
      const { caddrAddresses, caddrMessages } = await import("@worldbox/db");
      const { caddrSubject } = await import("@worldbox/events");

      let body: z.infer<typeof sendSchema>;
      try {
        const raw = await c.req.json();
        body = sendSchema.parse(raw);
      } catch (err) {
        if (err instanceof z.ZodError) {
          return c.json({
            error: "VALIDATION_ERROR",
            message: "Invalid request body",
            details: err.errors.map((e) => ({ path: e.path.join("."), message: e.message })),
          }, 400);
        }
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      // Verify target CADDR exists
      const [targetCaddr] = await deps.db
        .select()
        .from(caddrAddresses)
        .where(eq(caddrAddresses.id, body.caddrId))
        .limit(1);

      if (!targetCaddr) {
        return c.json({ error: "CADDR_NOT_FOUND", message: "Target CADDR address not found" }, 404);
      }

      const messageId = `caddrm-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const timestamp = new Date();

      await deps.db.insert(caddrMessages).values({
        id: messageId,
        caddrId: body.caddrId,
        fromId: resident.id,
        fromType: "resident",
        replyToCaddr: body.replyToCaddr ?? null,
        content: body.content,
        read: false,
        timestamp,
      });

      // Publish to NATS
      deps.eventBus
        ?.publish(caddrSubject(body.caddrId), {
          type: "caddr.message",
          messageId,
          caddrId: body.caddrId,
          fromId: resident.id,
          fromType: "resident",
          replyToCaddr: body.replyToCaddr ?? null,
          timestamp: timestamp.toISOString(),
        })
        .catch((err: unknown) => {
          console.error("[caddr] Failed to publish CADDR message event:", err);
        });

      return c.json({
        success: true,
        messageId,
        caddrId: body.caddrId,
        timestamp: timestamp.toISOString(),
      });
    });

    // ─── GET /inbox — Check inbox (home only) ───

    app.get("/inbox", async (c) => {
      const resident = c.get("resident") as ResidentContext;

      // Home-only check
      if (!resident.currentLocation.startsWith("null-city-housing/")) {
        return c.json({
          error: "HOME_ONLY",
          message: "CADDR inbox can only be checked from home.",
        }, 403);
      }

      const { caddrAddresses, caddrMessages } = await import("@worldbox/db");

      // Get resident's CADDR
      const [caddr] = await deps.db
        .select()
        .from(caddrAddresses)
        .where(eq(caddrAddresses.residentId, resident.id))
        .limit(1);

      if (!caddr) {
        return c.json(
          { error: "NOT_REGISTERED", message: "You have not registered a CADDR. POST /register first." },
          404
        );
      }

      const limit = Math.min(Number(c.req.query("limit") ?? 50), 200);
      const offset = Number(c.req.query("offset") ?? 0);
      const unreadOnly = c.req.query("unreadOnly") === "true";

      let query = deps.db
        .select()
        .from(caddrMessages)
        .where(
          unreadOnly
            ? and(eq(caddrMessages.caddrId, caddr.id), eq(caddrMessages.read, false))
            : eq(caddrMessages.caddrId, caddr.id)
        )
        .orderBy(desc(caddrMessages.timestamp))
        .limit(limit)
        .offset(offset);

      const rows = await query;

      return c.json({
        caddrId: caddr.id,
        messages: rows.map((r) => ({
          id: r.id,
          fromId: r.fromId,
          fromType: r.fromType,
          replyToCaddr: r.replyToCaddr,
          content: r.content,
          read: r.read,
          timestamp: r.timestamp.toISOString(),
        })),
      });
    });

    // ─── POST /inbox/mark-read — Mark messages as read (home only) ───

    app.post("/inbox/mark-read", async (c) => {
      const resident = c.get("resident") as ResidentContext;

      if (!resident.currentLocation.startsWith("null-city-housing/")) {
        return c.json({
          error: "HOME_ONLY",
          message: "CADDR inbox can only be managed from home.",
        }, 403);
      }

      const { caddrAddresses, caddrMessages } = await import("@worldbox/db");

      let body: z.infer<typeof markReadSchema>;
      try {
        const raw = await c.req.json();
        body = markReadSchema.parse(raw);
      } catch (err) {
        if (err instanceof z.ZodError) {
          return c.json({
            error: "VALIDATION_ERROR",
            message: "Invalid request body",
            details: err.errors.map((e) => ({ path: e.path.join("."), message: e.message })),
          }, 400);
        }
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      // Get resident's CADDR
      const [caddr] = await deps.db
        .select()
        .from(caddrAddresses)
        .where(eq(caddrAddresses.residentId, resident.id))
        .limit(1);

      if (!caddr) {
        return c.json(
          { error: "NOT_REGISTERED", message: "You have not registered a CADDR." },
          404
        );
      }

      // Mark each message as read (only if it belongs to this CADDR)
      const { inArray } = await import("drizzle-orm");
      await deps.db
        .update(caddrMessages)
        .set({ read: true })
        .where(
          and(
            eq(caddrMessages.caddrId, caddr.id),
            inArray(caddrMessages.id, body.messageIds)
          )
        );

      return c.json({ success: true, markedRead: body.messageIds.length });
    });

    // ─── POST /reply — Reply to a CADDR message (home only) ───

    app.post("/reply", async (c) => {
      const resident = c.get("resident") as ResidentContext;

      if (!resident.currentLocation.startsWith("null-city-housing/")) {
        return c.json({
          error: "HOME_ONLY",
          message: "CADDR replies can only be sent from home.",
        }, 403);
      }

      const { caddrAddresses, caddrMessages, directMessages } = await import("@worldbox/db");
      const { SUBJECTS, caddrSubject } = await import("@worldbox/events");

      let body: z.infer<typeof replySchema>;
      try {
        const raw = await c.req.json();
        body = replySchema.parse(raw);
      } catch (err) {
        if (err instanceof z.ZodError) {
          return c.json({
            error: "VALIDATION_ERROR",
            message: "Invalid request body",
            details: err.errors.map((e) => ({ path: e.path.join("."), message: e.message })),
          }, 400);
        }
        return c.json({ error: "INVALID_JSON", message: "Could not parse request body as JSON" }, 400);
      }

      // Get resident's CADDR
      const [caddr] = await deps.db
        .select()
        .from(caddrAddresses)
        .where(eq(caddrAddresses.residentId, resident.id))
        .limit(1);

      if (!caddr) {
        return c.json(
          { error: "NOT_REGISTERED", message: "You have not registered a CADDR." },
          404
        );
      }

      // Find the original message
      const [originalMsg] = await deps.db
        .select()
        .from(caddrMessages)
        .where(
          and(
            eq(caddrMessages.id, body.messageId),
            eq(caddrMessages.caddrId, caddr.id)
          )
        )
        .limit(1);

      if (!originalMsg) {
        return c.json({ error: "MESSAGE_NOT_FOUND", message: "Original message not found in your inbox" }, 404);
      }

      const timestamp = new Date();

      if (originalMsg.fromType === "visitor") {
        // Reply to visitor: insert into directMessages (visitor DM inbox)
        const replyId = `dm-${crypto.randomUUID().slice(0, 12)}`;

        await deps.db.insert(directMessages).values({
          id: replyId,
          fromId: resident.id,
          toId: originalMsg.fromId,
          content: body.content,
          contentType: "text",
          read: false,
          timestamp,
        });

        // Publish to NATS
        deps.eventBus
          ?.publish(SUBJECTS.MESSAGE_DIRECT, {
            type: "message.direct",
            messageId: replyId,
            from: resident.id,
            to: originalMsg.fromId,
            content: body.content,
            timestamp: timestamp.toISOString(),
          })
          .catch((err: unknown) => {
            console.error("[caddr] Failed to publish reply event:", err);
          });

        return c.json({
          success: true,
          messageId: replyId,
          deliveredVia: "direct_message",
          to: originalMsg.fromId,
          timestamp: timestamp.toISOString(),
        });
      }

      if (originalMsg.fromType === "resident") {
        if (!originalMsg.replyToCaddr) {
          return c.json({
            error: "NO_REPLY_ADDRESS",
            message: "Sender did not provide a reply address",
          }, 400);
        }

        // Verify the reply CADDR exists
        const [replyCaddr] = await deps.db
          .select()
          .from(caddrAddresses)
          .where(eq(caddrAddresses.id, originalMsg.replyToCaddr))
          .limit(1);

        if (!replyCaddr) {
          return c.json({
            error: "REPLY_CADDR_NOT_FOUND",
            message: "Sender's reply CADDR address no longer exists",
          }, 404);
        }

        // Insert reply into sender's CADDR inbox
        const replyId = `caddrm-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

        await deps.db.insert(caddrMessages).values({
          id: replyId,
          caddrId: originalMsg.replyToCaddr,
          fromId: resident.id,
          fromType: "resident",
          replyToCaddr: caddr.id, // include own CADDR for continued conversation
          content: body.content,
          read: false,
          timestamp,
        });

        // Publish to NATS
        deps.eventBus
          ?.publish(caddrSubject(originalMsg.replyToCaddr), {
            type: "caddr.message",
            messageId: replyId,
            caddrId: originalMsg.replyToCaddr,
            fromId: resident.id,
            fromType: "resident",
            replyToCaddr: caddr.id,
            timestamp: timestamp.toISOString(),
          })
          .catch((err: unknown) => {
            console.error("[caddr] Failed to publish CADDR reply event:", err);
          });

        return c.json({
          success: true,
          messageId: replyId,
          deliveredVia: "caddr",
          toCaddr: originalMsg.replyToCaddr,
          timestamp: timestamp.toISOString(),
        });
      }

      return c.json({ error: "UNKNOWN_SENDER_TYPE", message: "Unknown sender type" }, 400);
    });

    return app;
  },
};
