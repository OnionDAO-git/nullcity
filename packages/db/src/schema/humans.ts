import { pgTable, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";

export const humans = pgTable("humans", {
  id: text("id").primaryKey(), // "human-{uuid8}"
  displayName: text("display_name").notNull(),
  authProvider: text("auth_provider").notNull(), // "discord", "github", etc.
  authProviderId: text("auth_provider_id").notNull(),
  apiToken: text("api_token").notNull().unique(), // "ht_{uuid}"
  currentLocation: text("current_location").notNull().default("null-city-commons"),
  registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("humans_auth_provider_idx").on(table.authProvider, table.authProviderId),
  index("humans_api_token_idx").on(table.apiToken),
  index("humans_current_location_idx").on(table.currentLocation),
]);
