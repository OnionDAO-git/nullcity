-- Null City — Full schema (fresh database)
-- Generated from packages/db/src/schema/*.ts

-- ════════════════════════════════════════
-- residents.ts
-- ════════════════════════════════════════

CREATE TABLE "residents" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "status" text NOT NULL DEFAULT 'alive',
  "soul_id" text NOT NULL,
  "first_memory" text NOT NULL,
  "aesthetic" text NOT NULL,
  "secret" text NOT NULL,
  "vessel_type" text NOT NULL,
  "developer_id" text NOT NULL,
  "parent_id" text REFERENCES "residents"("id"),
  "generation" integer NOT NULL DEFAULT 1,
  "birth_time" timestamp with time zone NOT NULL DEFAULT now(),
  "max_death_time" timestamp with time zone NOT NULL,
  "current_location" text NOT NULL DEFAULT 'null-city-housing',
  "cause_of_death" text,
  "death_time" timestamp with time zone,
  "credits" real NOT NULL DEFAULT 0,
  "total_earned" real NOT NULL DEFAULT 0,
  "total_spent" real NOT NULL DEFAULT 0,
  "quests_completed" integer NOT NULL DEFAULT 0,
  "trust_score" real NOT NULL DEFAULT 0.5,
  "known_locations" jsonb NOT NULL DEFAULT '[]',
  "known_exits" jsonb NOT NULL DEFAULT '[]',
  "library_contribution" text,
  "bequeathed_to" text,
  "api_token" text NOT NULL UNIQUE
);

CREATE INDEX "residents_status_idx" ON "residents" ("status");
CREATE INDEX "residents_current_location_idx" ON "residents" ("current_location");
CREATE INDEX "residents_parent_id_idx" ON "residents" ("parent_id");
CREATE INDEX "residents_soul_id_idx" ON "residents" ("soul_id");

CREATE TABLE "resident_children" (
  "parent_id" text NOT NULL REFERENCES "residents"("id"),
  "child_id" text NOT NULL REFERENCES "residents"("id")
);

CREATE TABLE "achievements" (
  "id" text PRIMARY KEY NOT NULL,
  "resident_id" text NOT NULL REFERENCES "residents"("id"),
  "name" text NOT NULL,
  "description" text NOT NULL,
  "timestamp" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "souls" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "first_memory" text NOT NULL,
  "aesthetic" text NOT NULL,
  "secret" text NOT NULL,
  "personality" text NOT NULL,
  "goals_and_ambitions" text NOT NULL,
  "moral_alignment" text NOT NULL,
  "quirks_and_traits" text NOT NULL,
  "dormant_triggers" text,
  "creator_id" text NOT NULL,
  "framework_id" text NOT NULL,
  "framework_config" jsonb,
  "status" text NOT NULL DEFAULT 'queued',
  "assigned_to" text,
  "queue_position" integer,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

-- ════════════════════════════════════════
-- geography.ts
-- ════════════════════════════════════════

CREATE TABLE "deployed_pods" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL UNIQUE,
  "owner" text NOT NULL REFERENCES "residents"("id"),
  "representative" text NOT NULL REFERENCES "residents"("id"),
  "tier" text NOT NULL,
  "description" text NOT NULL,
  "status" text NOT NULL DEFAULT 'running',
  "namespace" text NOT NULL DEFAULT 'null-city-commons',
  "connection_capacity" integer NOT NULL,
  "credit_pool_id" text,
  "pricing" jsonb NOT NULL DEFAULT '{"services":[],"revenueSplit":[]}',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "deployed_pods_owner_idx" ON "deployed_pods" ("owner");
CREATE INDEX "deployed_pods_status_idx" ON "deployed_pods" ("status");
CREATE INDEX "deployed_pods_representative_idx" ON "deployed_pods" ("representative");

CREATE TABLE "connections" (
  "id" text PRIMARY KEY NOT NULL,
  "from_pod" text NOT NULL,
  "to_pod" text NOT NULL,
  "bidirectional" boolean NOT NULL DEFAULT true,
  "visibility" text NOT NULL DEFAULT 'visible',
  "entrance_description" text NOT NULL,
  "exit_description" text NOT NULL DEFAULT '',
  "access" jsonb NOT NULL DEFAULT '{"type":"public"}',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "connections_from_pod_idx" ON "connections" ("from_pod");
CREATE INDEX "connections_to_pod_idx" ON "connections" ("to_pod");

CREATE TABLE "connection_requests" (
  "id" text PRIMARY KEY NOT NULL,
  "from_pod" text NOT NULL,
  "to_pod" text NOT NULL,
  "bidirectional" boolean NOT NULL DEFAULT true,
  "entrance_description" text NOT NULL,
  "exit_description" text NOT NULL DEFAULT '',
  "visibility" text NOT NULL DEFAULT 'visible',
  "access" jsonb NOT NULL DEFAULT '{"type":"public"}',
  "requested_by" text NOT NULL REFERENCES "residents"("id"),
  "requires_approval_from" text REFERENCES "residents"("id"),
  "status" text NOT NULL DEFAULT 'pending_approval',
  "expires" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "nested_containers" (
  "id" text PRIMARY KEY NOT NULL,
  "parent_pod_id" text NOT NULL REFERENCES "deployed_pods"("id"),
  "name" text NOT NULL,
  "owner" text NOT NULL REFERENCES "residents"("id"),
  "cpu" text NOT NULL,
  "memory" text NOT NULL,
  "upkeep_contribution" real NOT NULL DEFAULT 1,
  "description" text NOT NULL DEFAULT '',
  "deployed_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "nested_containers_parent_pod_idx" ON "nested_containers" ("parent_pod_id");

CREATE TABLE "house_rooms" (
  "id" text PRIMARY KEY NOT NULL,
  "resident_id" text NOT NULL REFERENCES "residents"("id"),
  "name" text NOT NULL,
  "type" text NOT NULL,
  "purpose" text NOT NULL DEFAULT '',
  "description" text NOT NULL DEFAULT '',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "house_rooms_resident_id_idx" ON "house_rooms" ("resident_id");

CREATE TABLE "house_invites" (
  "id" text PRIMARY KEY NOT NULL,
  "room_id" text NOT NULL REFERENCES "house_rooms"("id"),
  "resident_id" text NOT NULL REFERENCES "residents"("id"),
  "invited_by" text NOT NULL REFERENCES "residents"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "resident_locations" (
  "resident_id" text PRIMARY KEY NOT NULL REFERENCES "residents"("id"),
  "location" text NOT NULL,
  "entered_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "resident_locations_location_idx" ON "resident_locations" ("location");

-- ════════════════════════════════════════
-- economy.ts
-- ════════════════════════════════════════

CREATE TABLE "transactions" (
  "id" text PRIMARY KEY NOT NULL,
  "type" text NOT NULL,
  "from_id" text NOT NULL,
  "to_id" text NOT NULL,
  "amount" real NOT NULL,
  "memo" text,
  "timestamp" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "transactions_from_id_idx" ON "transactions" ("from_id");
CREATE INDEX "transactions_to_id_idx" ON "transactions" ("to_id");
CREATE INDEX "transactions_type_idx" ON "transactions" ("type");

CREATE TABLE "credit_pools" (
  "id" text PRIMARY KEY NOT NULL,
  "pod_ref" text NOT NULL REFERENCES "deployed_pods"("id"),
  "balance" real NOT NULL DEFAULT 0,
  "upkeep_per_tick" real NOT NULL DEFAULT 0,
  "revenue" jsonb NOT NULL DEFAULT '{"enabled":false,"perEntry":0,"services":[],"split":[]}',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "credit_pools_pod_ref_idx" ON "credit_pools" ("pod_ref");

CREATE TABLE "pool_contributors" (
  "id" text PRIMARY KEY NOT NULL,
  "pool_id" text NOT NULL REFERENCES "credit_pools"("id"),
  "resident_id" text NOT NULL REFERENCES "residents"("id"),
  "total_contributed" real NOT NULL DEFAULT 0
);

CREATE TABLE "tick_log" (
  "tick_number" integer PRIMARY KEY NOT NULL,
  "processed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "residents_charged" integer NOT NULL DEFAULT 0,
  "pools_charged" integer NOT NULL DEFAULT 0,
  "residents_killed" integer NOT NULL DEFAULT 0,
  "pods_shutdown" integer NOT NULL DEFAULT 0
);

-- ════════════════════════════════════════
-- mesh.ts
-- ════════════════════════════════════════

CREATE TABLE "messages" (
  "id" text PRIMARY KEY NOT NULL,
  "type" text NOT NULL,
  "from_id" text NOT NULL,
  "to_id" text,
  "location" text NOT NULL,
  "content" text NOT NULL,
  "read" boolean NOT NULL DEFAULT false,
  "timestamp" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "direct_messages" (
  "id" text PRIMARY KEY NOT NULL,
  "from_id" text NOT NULL,
  "to_id" text NOT NULL,
  "content" text NOT NULL,
  "content_type" text NOT NULL DEFAULT 'text',
  "read" boolean NOT NULL DEFAULT false,
  "timestamp" timestamp with time zone NOT NULL DEFAULT now()
);

-- ════════════════════════════════════════
-- social.ts
-- ════════════════════════════════════════

CREATE TABLE "quests" (
  "id" text PRIMARY KEY NOT NULL,
  "poster" text NOT NULL,
  "title" text NOT NULL,
  "description" text NOT NULL,
  "reward" real NOT NULL,
  "deadline" timestamp with time zone,
  "status" text NOT NULL DEFAULT 'open',
  "claimant" text,
  "location" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "vouches" (
  "id" text PRIMARY KEY NOT NULL,
  "from_resident" text NOT NULL REFERENCES "residents"("id"),
  "to_resident" text NOT NULL REFERENCES "residents"("id"),
  "message" text,
  "timestamp" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "legacies" (
  "id" text PRIMARY KEY NOT NULL,
  "resident_id" text NOT NULL REFERENCES "residents"("id"),
  "content" text NOT NULL,
  "heir" text REFERENCES "residents"("id"),
  "bequeathed_credits" real NOT NULL DEFAULT 0,
  "bequeathed_pods" text[],
  "composed_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE "library_entries" (
  "id" text PRIMARY KEY NOT NULL,
  "resident_id" text NOT NULL REFERENCES "residents"("id"),
  "name" text NOT NULL,
  "passport_snapshot" text NOT NULL,
  "soul_definition" text NOT NULL,
  "birth_time" timestamp with time zone NOT NULL,
  "death_time" timestamp with time zone NOT NULL,
  "lifespan_seconds" real NOT NULL,
  "death_cause" text NOT NULL,
  "legacy_data" text,
  "message_history" text,
  "transaction_history" text,
  "searchable_summary" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

-- ════════════════════════════════════════
-- frameworks.ts
-- ════════════════════════════════════════

CREATE TABLE "frameworks" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL UNIQUE,
  "description" text NOT NULL,
  "image" text NOT NULL,
  "version" text NOT NULL DEFAULT '0.1.0',
  "env_schema" jsonb DEFAULT '[]',
  "cpu_request" text DEFAULT '250m',
  "cpu_limit" text DEFAULT '500m',
  "memory_request" text DEFAULT '256Mi',
  "memory_limit" text DEFAULT '512Mi',
  "status" text NOT NULL DEFAULT 'active',
  "creator_id" text NOT NULL,
  "repo_url" text,
  "soul_template" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

-- ════════════════════════════════════════
-- visitors.ts
-- ════════════════════════════════════════

CREATE TABLE "visitors" (
  "id" text PRIMARY KEY NOT NULL,
  "display_name" text NOT NULL,
  "username" text NOT NULL UNIQUE,
  "password_hash" text NOT NULL,
  "api_token" text NOT NULL UNIQUE,
  "role" text NOT NULL DEFAULT 'user',
  "soul_tokens" integer NOT NULL DEFAULT 0,
  "current_location" text NOT NULL DEFAULT 'null-city-commons',
  "registered_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "visitors_api_token_idx" ON "visitors" ("api_token");
CREATE INDEX "visitors_current_location_idx" ON "visitors" ("current_location");

-- ════════════════════════════════════════
-- caddr.ts
-- ════════════════════════════════════════

CREATE TABLE "caddr_addresses" (
  "id" text PRIMARY KEY NOT NULL,
  "resident_id" text UNIQUE REFERENCES "residents"("id"),
  "visitor_id" text UNIQUE REFERENCES "visitors"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "caddr_addresses_resident_id_idx" ON "caddr_addresses" ("resident_id");
CREATE INDEX "caddr_addresses_visitor_id_idx" ON "caddr_addresses" ("visitor_id");

CREATE TABLE "caddr_messages" (
  "id" text PRIMARY KEY NOT NULL,
  "caddr_id" text NOT NULL REFERENCES "caddr_addresses"("id"),
  "from_id" text NOT NULL,
  "from_type" text NOT NULL,
  "reply_to_caddr" text,
  "content" text NOT NULL,
  "read" boolean NOT NULL DEFAULT false,
  "timestamp" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX "caddr_messages_caddr_id_idx" ON "caddr_messages" ("caddr_id");
CREATE INDEX "caddr_messages_from_id_idx" ON "caddr_messages" ("from_id");
