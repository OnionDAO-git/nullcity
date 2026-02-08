import { pgTable, text, timestamp, integer, index, uniqueIndex } from "drizzle-orm/pg-core";

export const visitors = pgTable("visitors", {
  id: text("id").primaryKey(), // "visitor-{uuid8}"
  displayName: text("display_name").notNull(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  apiToken: text("api_token").notNull().unique(), // "vt_{uuid}"
  role: text("role", { enum: ["user", "moderator", "admin"] }).notNull().default("user"),
  soulTokens: integer("soul_tokens").notNull().default(0),
  currentLocation: text("current_location").notNull().default("null-city-commons"),
  registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("visitors_api_token_idx").on(table.apiToken),
  index("visitors_current_location_idx").on(table.currentLocation),
]);
