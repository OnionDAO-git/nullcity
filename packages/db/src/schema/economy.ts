import { pgTable, text, timestamp, real, integer, jsonb, index } from "drizzle-orm/pg-core";
import { residents } from "./residents.js";
import { deployedPods } from "./geography.js";

export const transactions = pgTable("transactions", {
  id: text("id").primaryKey(),
  type: text("type", {
    enum: [
      "birth_seed",
      "parent_donation",
      "birth_fee",
      "spark_upkeep",
      "house_room_upkeep",
      "pod_upkeep",
      "deploy_cost",
      "connection_fee",
      "resident_transfer",
      "pool_fund",
      "service_revenue",
      "service_call",
      "global_service_call",
      "quest_reward",
      "visitor_grant",
      "legacy_bequeath",
      "shout_cost",
      "admin_credit_grant",
    ],
  }).notNull(),
  fromId: text("from_id").notNull(), // resident ID, "system", or visitor ID
  toId: text("to_id").notNull(), // resident ID, pool ID, or "system"
  amount: real("amount").notNull(),
  memo: text("memo"),
  timestamp: timestamp("timestamp", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("transactions_from_id_idx").on(table.fromId),
  index("transactions_to_id_idx").on(table.toId),
  index("transactions_type_idx").on(table.type),
]);

export const creditPools = pgTable("credit_pools", {
  id: text("id").primaryKey(),
  podRef: text("pod_ref")
    .notNull()
    .references(() => deployedPods.id),
  balance: real("balance").notNull().default(0),
  upkeepPerTick: real("upkeep_per_tick").notNull().default(0),
  revenue: jsonb("revenue")
    .$type<{
      enabled: boolean;
      perEntry: number;
      services: { name: string; perCall: number }[];
      split: { residentId: string; share: number }[];
    }>()
    .notNull()
    .default({ enabled: false, perEntry: 0, services: [], split: [] }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("credit_pools_pod_ref_idx").on(table.podRef),
]);

export const poolContributors = pgTable("pool_contributors", {
  id: text("id").primaryKey(),
  poolId: text("pool_id")
    .notNull()
    .references(() => creditPools.id),
  residentId: text("resident_id").notNull().references(() => residents.id),
  totalContributed: real("total_contributed").notNull().default(0),
});

// Economy tick tracking
export const tickLog = pgTable("tick_log", {
  tickNumber: integer("tick_number").primaryKey(),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  residentsCharged: integer("residents_charged").notNull().default(0),
  poolsCharged: integer("pools_charged").notNull().default(0),
  residentsKilled: integer("residents_killed").notNull().default(0),
  podsShutdown: integer("pods_shutdown").notNull().default(0),
});
