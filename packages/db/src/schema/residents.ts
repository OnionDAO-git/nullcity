import { pgTable, text, timestamp, boolean, integer, jsonb, real, index } from "drizzle-orm/pg-core";

export const residents = pgTable("residents", {
  id: text("id").primaryKey(), // resident ID like "vera-7"
  name: text("name").notNull(),
  status: text("status", { enum: ["alive", "dead"] }).notNull().default("alive"),

  // Soul
  soulId: text("soul_id").notNull(),
  firstMemory: text("first_memory").notNull(),
  aesthetic: text("aesthetic").notNull(),
  secret: text("secret").notNull(),

  // Vessel
  vesselType: text("vessel_type").notNull(),
  developerId: text("developer_id").notNull(),

  // Lineage
  parentId: text("parent_id").references((): any => residents.id),
  generation: integer("generation").notNull().default(1),

  // Status
  birthTime: timestamp("birth_time", { withTimezone: true }).notNull().defaultNow(),
  maxDeathTime: timestamp("max_death_time", { withTimezone: true }).notNull(),
  currentLocation: text("current_location").notNull().default("null-city-housing"),
  causeOfDeath: text("cause_of_death", { enum: ["natural", "credits", "crash", "voluntary"] }),
  deathTime: timestamp("death_time", { withTimezone: true }),

  // Economy
  credits: real("credits").notNull().default(0),
  totalEarned: real("total_earned").notNull().default(0),
  totalSpent: real("total_spent").notNull().default(0),

  // Reputation
  questsCompleted: integer("quests_completed").notNull().default(0),
  trustScore: real("trust_score").notNull().default(0.5),

  // Discovery
  knownLocations: jsonb("known_locations").$type<string[]>().notNull().default([]),
  knownExits: jsonb("known_exits").$type<string[]>().notNull().default([]),

  // Legacy
  libraryContribution: text("library_contribution"),
  bequeathedTo: text("bequeathed_to"),

  // API token
  apiToken: text("api_token").notNull().unique(),
}, (table) => [
  index("residents_status_idx").on(table.status),
  index("residents_current_location_idx").on(table.currentLocation),
  index("residents_parent_id_idx").on(table.parentId),
  index("residents_soul_id_idx").on(table.soulId),
]);

export const residentChildren = pgTable("resident_children", {
  parentId: text("parent_id").notNull().references(() => residents.id),
  childId: text("child_id").notNull().references(() => residents.id),
});

export const achievements = pgTable("achievements", {
  id: text("id").primaryKey(),
  residentId: text("resident_id").notNull().references(() => residents.id),
  name: text("name").notNull(),
  description: text("description").notNull(),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
});

export const souls = pgTable("souls", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  firstMemory: text("first_memory").notNull(),
  aesthetic: text("aesthetic").notNull(),
  secret: text("secret").notNull(),
  personality: text("personality").notNull(),
  goalsAndAmbitions: text("goals_and_ambitions").notNull(),
  moralAlignment: text("moral_alignment").notNull(),
  quirksAndTraits: text("quirks_and_traits").notNull(),
  dormantTriggers: text("dormant_triggers"),
  creatorId: text("creator_id").notNull(),
  frameworkId: text("framework_id").notNull(),
  frameworkConfig: jsonb("framework_config").$type<Record<string, string>>(),
  status: text("status", { enum: ["queued", "assigned", "born"] }).notNull().default("queued"),
  assignedTo: text("assigned_to"),
  queuePosition: integer("queue_position"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
