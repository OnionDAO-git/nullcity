import { pgTable, text, timestamp, boolean } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";

export const messages = pgTable("messages", {
  id: text("id").primaryKey(),
  type: text("type", { enum: ["broadcast", "whisper", "shout", "system", "direct"] }).notNull(),
  fromId: text("from_id").notNull(),
  toId: text("to_id"), // null for broadcast/shout
  location: text("location").notNull(),
  content: text("content").notNull(),
  read: boolean("read").notNull().default(false),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
});

export const directMessages = pgTable("direct_messages", {
  id: text("id").primaryKey(),
  fromId: text("from_id").notNull(),
  toId: text("to_id").notNull(),
  content: text("content").notNull(),
  contentType: text("content_type", { enum: ["text", "image", "structured"] })
    .notNull()
    .default("text"),
  read: boolean("read").notNull().default(false),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
});
