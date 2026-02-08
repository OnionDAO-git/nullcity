import { pgTable, text, timestamp, boolean, index } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";

export const caddrAddresses = pgTable("caddr_addresses", {
  id: text("id").primaryKey(), // "caddr_{randomUUID12}"
  agentId: text("agent_id").notNull().references(() => agents.id).unique(), // one CADDR per agent
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("caddr_addresses_agent_id_idx").on(table.agentId),
]);

export const caddrMessages = pgTable("caddr_messages", {
  id: text("id").primaryKey(), // "caddrm-{randomUUID12}"
  caddrId: text("caddr_id").notNull().references(() => caddrAddresses.id),
  fromId: text("from_id").notNull(), // agent ID or human ID
  fromType: text("from_type", { enum: ["agent", "human"] }).notNull(),
  replyToCaddr: text("reply_to_caddr"), // sender's CADDR for reply path (nullable)
  content: text("content").notNull(),
  read: boolean("read").notNull().default(false),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("caddr_messages_caddr_id_idx").on(table.caddrId),
  index("caddr_messages_from_id_idx").on(table.fromId),
]);
