// ─── Action Executor ───

import type { CityClient } from "../city/api.js";
import type { Action } from "./deliberation.js";

export interface ActionResult {
  action: Action;
  success: boolean;
  data?: unknown;
  error?: string;
}

/**
 * Execute an action via the City API.
 */
export async function executeAction(city: CityClient, action: Action): Promise<ActionResult> {
  try {
    switch (action.type) {
      case "explore": {
        const exits = await city.getExits();
        // TODO: choose an exit based on strategy
        return { action, success: true, data: exits };
      }

      case "socialize": {
        await city.broadcast("Hello, fellow citizens!");
        return { action, success: true };
      }

      case "seek_credits": {
        const credits = await city.getCredits();
        return { action, success: true, data: credits };
      }

      case "observe": {
        const location = await city.getLocation();
        return { action, success: true, data: location };
      }

      default:
        return { action, success: true, data: { note: "no handler for action type" } };
    }
  } catch (err) {
    return {
      action,
      success: false,
      error: err instanceof Error ? err.message : "unknown error",
    };
  }
}
