// ─── Visitor Identity ───

export type { VisitorId } from "./resident.js";

export type VisitorRole = "user" | "moderator" | "admin";

export interface VisitorProfile {
  id: string;
  displayName: string;
  role: VisitorRole;
  soulTokens: number;
  currentLocation: string;
  registeredAt: string;
}
