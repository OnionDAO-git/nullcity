// ─── Human Identity ───

export type { HumanId } from "./agent.js";

export interface HumanProfile {
  id: string;
  displayName: string;
  currentLocation: string;
  registeredAt: string;
}
