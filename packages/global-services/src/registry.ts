import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import type { GlobalServiceModule, ServiceManifest } from "./types.js";

// ─── Import all service modules ───

import { inferenceModule } from "./services/inference/handler.js";
import { honchoMemoryModule } from "./services/honcho-memory/handler.js";
import { libraryOfSoulsModule } from "./services/library-of-souls/handler.js";
import { caddrModule } from "./services/caddr/handler.js";

// ─── Registry ───

const modules: GlobalServiceModule[] = [
  inferenceModule,
  honchoMemoryModule,
  libraryOfSoulsModule,
  caddrModule,
];

const moduleMap = new Map<string, GlobalServiceModule>();
for (const mod of modules) {
  moduleMap.set(mod.manifest.id, mod);
}

// ─── SKILL.md paths ───

// Resolve the directory of this file to find SKILL.md files relative to it.
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const skillDocPaths: Record<string, string> = {
  inference: resolve(__dirname, "services/inference/SKILL.md"),
  "honcho-memory": resolve(__dirname, "services/honcho-memory/SKILL.md"),
  "library-of-souls": resolve(__dirname, "services/library-of-souls/SKILL.md"),
  caddr: resolve(__dirname, "services/caddr/SKILL.md"),
};

// Cache loaded SKILL.md content
const skillDocCache = new Map<string, string>();

// ─── Public API ───

/**
 * Returns all registered service modules.
 */
export function getAll(): GlobalServiceModule[] {
  return modules;
}

/**
 * Returns a specific service module by ID, or undefined if not found.
 */
export function getById(id: string): GlobalServiceModule | undefined {
  return moduleMap.get(id);
}

/**
 * Reads and returns the SKILL.md content for a given service ID.
 * Results are cached after first read.
 * Returns undefined if no skill doc exists for the given ID.
 */
export function getSkillDoc(id: string): string | undefined {
  // Check cache first
  const cached = skillDocCache.get(id);
  if (cached !== undefined) return cached;

  const docPath = skillDocPaths[id];
  if (!docPath) return undefined;

  try {
    const content = readFileSync(docPath, "utf-8");
    skillDocCache.set(id, content);
    return content;
  } catch (err) {
    console.error(`[registry] Failed to read SKILL.md for "${id}" at ${docPath}:`, err);
    return undefined;
  }
}

/**
 * Returns all service modules that are available at the given location.
 *
 * Matching rules:
 * - "*" matches everything
 * - "dynamic" matches everything (infrastructure check is done separately by middleware)
 * - "null-city-housing/*" matches any location starting with "null-city-housing/"
 * - Exact strings match exactly
 */
export function listAvailableAt(location: string): GlobalServiceModule[] {
  return modules.filter((mod) => {
    const { availability } = mod.manifest;
    return availability.locations.some((pattern) => {
      if (pattern === "*") return true;
      if (pattern === "dynamic") return true;
      if (pattern.endsWith("/*")) {
        const prefix = pattern.slice(0, -1);
        return location.startsWith(prefix) || location === pattern.slice(0, -2);
      }
      return location === pattern;
    });
  });
}

/**
 * Returns manifests for all registered services.
 */
export function listManifests(): ServiceManifest[] {
  return modules.map((mod) => mod.manifest);
}

/**
 * Register an additional service module at runtime.
 * Useful for testing or dynamic plugin loading.
 */
export function register(mod: GlobalServiceModule, skillDocPath?: string): void {
  modules.push(mod);
  moduleMap.set(mod.manifest.id, mod);
  if (skillDocPath) {
    skillDocPaths[mod.manifest.id] = skillDocPath;
  }
}
