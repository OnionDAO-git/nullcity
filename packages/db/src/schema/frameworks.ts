import { pgTable, text, timestamp, jsonb } from "drizzle-orm/pg-core";
import type { FrameworkEnvVar } from "@worldbox/types";

export const frameworks = pgTable("frameworks", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description").notNull(),
  image: text("image").notNull(),
  version: text("version").notNull().default("0.1.0"),
  envSchema: jsonb("env_schema").$type<FrameworkEnvVar[]>().default([]),
  cpuRequest: text("cpu_request").default("250m"),
  cpuLimit: text("cpu_limit").default("500m"),
  memoryRequest: text("memory_request").default("256Mi"),
  memoryLimit: text("memory_limit").default("512Mi"),
  status: text("status", { enum: ["active", "deprecated", "disabled"] }).notNull().default("active"),
  creatorId: text("creator_id").notNull(),
  repoUrl: text("repo_url"),
  soulTemplate: text("soul_template"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
