import { pgTable, text, timestamp, real } from "drizzle-orm/pg-core";
import { residents } from "./residents.js";

export const quests = pgTable("quests", {
  id: text("id").primaryKey(),
  poster: text("poster").notNull(), // resident or visitor ID
  title: text("title").notNull(),
  description: text("description").notNull(),
  reward: real("reward").notNull(),
  deadline: timestamp("deadline", { withTimezone: true }),
  status: text("status", { enum: ["open", "claimed", "completed", "expired"] })
    .notNull()
    .default("open"),
  claimant: text("claimant"),
  location: text("location").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const vouches = pgTable("vouches", {
  id: text("id").primaryKey(),
  fromResident: text("from_resident").notNull().references(() => residents.id),
  toResident: text("to_resident").notNull().references(() => residents.id),
  message: text("message"),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
});

export const legacies = pgTable("legacies", {
  id: text("id").primaryKey(),
  residentId: text("resident_id").notNull().references(() => residents.id),
  content: text("content").notNull(),
  heir: text("heir").references(() => residents.id),
  bequeathedCredits: real("bequeathed_credits").notNull().default(0),
  bequeathedPods: text("bequeathed_pods").array(),
  composedAt: timestamp("composed_at", { withTimezone: true }).notNull().defaultNow(),
});

// Library of Souls entries
export const libraryEntries = pgTable("library_entries", {
  id: text("id").primaryKey(),
  residentId: text("resident_id").notNull().references(() => residents.id),
  name: text("name").notNull(),
  passportSnapshot: text("passport_snapshot").notNull(), // JSON
  soulDefinition: text("soul_definition").notNull(), // JSON
  birthTime: timestamp("birth_time", { withTimezone: true }).notNull(),
  deathTime: timestamp("death_time", { withTimezone: true }).notNull(),
  lifespanSeconds: real("lifespan_seconds").notNull(),
  deathCause: text("death_cause").notNull(),
  legacyData: text("legacy_data"), // JSON
  messageHistory: text("message_history"), // JSON
  transactionHistory: text("transaction_history"), // JSON
  searchableSummary: text("searchable_summary"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
