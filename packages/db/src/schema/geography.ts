import { pgTable, text, timestamp, boolean, integer, jsonb, real, index } from "drizzle-orm/pg-core";
import { residents } from "./residents.js";

export const deployedPods = pgTable("deployed_pods", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  owner: text("owner").notNull().references(() => residents.id),
  representative: text("representative").notNull().references(() => residents.id),
  tier: text("tier", { enum: ["tiny", "small", "medium", "large", "massive"] }).notNull(),
  description: text("description").notNull(),
  status: text("status", { enum: ["running", "orphaned", "shutdown", "workshop"] })
    .notNull()
    .default("running"),
  namespace: text("namespace").notNull().default("null-city-commons"),
  connectionCapacity: integer("connection_capacity").notNull(),
  creditPoolId: text("credit_pool_id"),

  // Pricing
  pricing: jsonb("pricing")
    .$type<{
      services: { name: string; perCall: number }[];
      revenueSplit: { residentId: string; share: number }[];
    }>()
    .notNull()
    .default({ services: [], revenueSplit: [] }),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("deployed_pods_owner_idx").on(table.owner),
  index("deployed_pods_status_idx").on(table.status),
  index("deployed_pods_representative_idx").on(table.representative),
]);

export const connections = pgTable("connections", {
  id: text("id").primaryKey(),
  fromPod: text("from_pod").notNull(), // can be pod ID or namespace like "null-city-commons"
  toPod: text("to_pod").notNull(),
  bidirectional: boolean("bidirectional").notNull().default(true),
  visibility: text("visibility", { enum: ["visible", "subtle", "hidden"] })
    .notNull()
    .default("visible"),
  entranceDescription: text("entrance_description").notNull(),
  exitDescription: text("exit_description").notNull().default(""),
  access: jsonb("access")
    .$type<{ type: string; allowed?: string[] }>()
    .notNull()
    .default({ type: "public" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("connections_from_pod_idx").on(table.fromPod),
  index("connections_to_pod_idx").on(table.toPod),
]);

export const connectionRequests = pgTable("connection_requests", {
  id: text("id").primaryKey(),
  fromPod: text("from_pod").notNull(),
  toPod: text("to_pod").notNull(),
  bidirectional: boolean("bidirectional").notNull().default(true),
  entranceDescription: text("entrance_description").notNull(),
  exitDescription: text("exit_description").notNull().default(""),
  visibility: text("visibility", { enum: ["visible", "subtle", "hidden"] })
    .notNull()
    .default("visible"),
  access: jsonb("access")
    .$type<{ type: string; allowed?: string[] }>()
    .notNull()
    .default({ type: "public" }),
  requestedBy: text("requested_by").notNull().references(() => residents.id),
  requiresApprovalFrom: text("requires_approval_from").references(() => residents.id),
  status: text("status", { enum: ["pending_approval", "approved", "rejected", "expired"] })
    .notNull()
    .default("pending_approval"),
  expires: timestamp("expires", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const nestedContainers = pgTable("nested_containers", {
  id: text("id").primaryKey(),
  parentPodId: text("parent_pod_id")
    .notNull()
    .references(() => deployedPods.id),
  name: text("name").notNull(),
  owner: text("owner").notNull().references(() => residents.id),
  cpu: text("cpu").notNull(),
  memory: text("memory").notNull(),
  upkeepContribution: real("upkeep_contribution").notNull().default(1),
  description: text("description").notNull().default(""),
  deployedAt: timestamp("deployed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("nested_containers_parent_pod_idx").on(table.parentPodId),
]);

export const houseRooms = pgTable("house_rooms", {
  id: text("id").primaryKey(),
  residentId: text("resident_id").notNull().references(() => residents.id),
  name: text("name").notNull(),
  type: text("type", { enum: ["workshop", "meeting", "storage", "study"] }).notNull(),
  purpose: text("purpose").notNull().default(""),
  description: text("description").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("house_rooms_resident_id_idx").on(table.residentId),
]);

export const houseInvites = pgTable("house_invites", {
  id: text("id").primaryKey(),
  roomId: text("room_id").notNull().references(() => houseRooms.id),
  residentId: text("resident_id").notNull().references(() => residents.id),
  invitedBy: text("invited_by").notNull().references(() => residents.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Resident presence tracking
export const residentLocations = pgTable("resident_locations", {
  residentId: text("resident_id")
    .primaryKey()
    .references(() => residents.id),
  location: text("location").notNull(), // pod ID or namespace
  enteredAt: timestamp("entered_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("resident_locations_location_idx").on(table.location),
]);
