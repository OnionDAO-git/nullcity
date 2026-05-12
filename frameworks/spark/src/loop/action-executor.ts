// ─── Action Executor ───

import type { CityClient } from "../city/api.js";
import type { Action } from "./deliberation.js";
import { CONFIG } from "../config.js";
import { cleanRoomReply } from "./room-chat.js";

export interface ExitInfo {
  id: string;
  targetPod?: string;
  description?: string;
  access?: string | { type?: string };
}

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
        const exitsResponse = await city.getExits();
        const exits = getExits(exitsResponse);
        const exit = choosePublicExit(exits);

        if (!exit) {
          return { action, success: true, data: { moved: false, exits } };
        }

        const moveResult = await city.move(exit.id);
        return {
          action,
          success: true,
          data: {
            moved: true,
            exitId: exit.id,
            targetPod: exit.targetPod,
            moveResult,
          },
        };
      }

      case "socialize": {
        await city.broadcast("I'm taking in this place and listening for what needs doing.");
        return { action, success: true };
      }

      case "reply_room_chat": {
        const messages = action.params.messages as Parameters<CityClient["complete"]>[0];
        const expectedLocationId = typeof action.params.locationId === "string"
          ? action.params.locationId
          : null;
        const completion = await city.complete(messages, {
          model: CONFIG.INFERENCE_MODEL,
          temperature: 0.8,
          maxTokens: 120,
        });
        const reply = cleanRoomReply(completion.completion);
        if (!reply) {
          return { action, success: false, error: "empty inference reply" };
        }

        if (expectedLocationId) {
          const location = await city.getLocation() as { id?: string; location?: string };
          const currentLocationId = location.id ?? location.location;
          if (currentLocationId && currentLocationId !== expectedLocationId) {
            return {
              action,
              success: false,
              error: `location changed during room reply (${expectedLocationId} -> ${currentLocationId})`,
              data: {
                reply,
                expectedLocationId,
                currentLocationId,
              },
            };
          }
        }

        await city.broadcast(reply);
        return { action, success: true, data: { reply } };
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

function getExits(response: unknown): ExitInfo[] {
  const exits = (response as { exits?: unknown })?.exits;
  if (!Array.isArray(exits)) return [];
  return exits.filter((exit): exit is ExitInfo => {
    return Boolean(exit && typeof exit === "object" && typeof (exit as ExitInfo).id === "string");
  });
}

export function choosePublicExit(
  exits: ExitInfo[],
  random: () => number = Math.random,
): ExitInfo | null {
  const publicExits = exits.filter(isPublicExit);
  if (publicExits.length === 0) return null;

  const index = Math.min(Math.floor(random() * publicExits.length), publicExits.length - 1);
  return publicExits[index];
}

function isPublicExit(exit: ExitInfo): boolean {
  if (exit.access === "public") return true;
  if (typeof exit.access === "object" && exit.access?.type === "public") return true;
  return false;
}
