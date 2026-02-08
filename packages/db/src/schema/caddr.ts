import { pgTable, text, timestamp, boolean, index } from "drizzle-orm/pg-core";
import { residents } from "./residents.js";
import { visitors } from "./visitors.js";

export const caddrAddresses = pgTable("caddr_addresses", {
  id: text("id").primaryKey(), // "caddr_{randomUUID12}"
  residentId: text("resident_id").references(() => residents.id).unique(), // one CADDR per resident
  visitorId: text("visitor_id").references(() => visitors.id).unique(), // one CADDR per visitor
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("caddr_addresses_resident_id_idx").on(table.residentId),
  index("caddr_addresses_visitor_id_idx").on(table.visitorId),
]);

export const caddrMessages = pgTable("caddr_messages", {
  id: text("id").primaryKey(), // "caddrm-{randomUUID12}"
  caddrId: text("caddr_id").notNull().references(() => caddrAddresses.id),
  fromId: text("from_id").notNull(), // resident ID or visitor ID
  fromType: text("from_type", { enum: ["resident", "visitor"] }).notNull(),
  replyToCaddr: text("reply_to_caddr"), // sender's CADDR for reply path (nullable)
  content: text("content").notNull(),
  read: boolean("read").notNull().default(false),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("caddr_messages_caddr_id_idx").on(table.caddrId),
  index("caddr_messages_from_id_idx").on(table.fromId),
]);
