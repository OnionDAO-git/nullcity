// ─── Human Identity ───

export type { HumanId } from "./agent.js";

export type HumanRole = "user" | "moderator" | "admin";

export interface HumanProfile {
  id: string;
  displayName: string;
  role: HumanRole;
  soulTokens: number;
  currentLocation: string;
  registeredAt: string;
}
