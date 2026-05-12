// ─── Core Event Loop ───

import { CONFIG } from "../config.js";
import { CityClient } from "../city/api.js";
import { HonchoMemory } from "../memory/honcho.js";
import { CaddrClient } from "../comms/caddr.js";
import { evaluateNeeds, getTopNeed, type NeedContext } from "../needs/engine.js";
import { createEmotionalState, updateEmotion } from "../inner-life/emotion.js";
import { createBoredomState, tickBoredom } from "../inner-life/boredom.js";
import { createBackgroundState, tickThoughts } from "../inner-life/background.js";
import { createPeerGraph } from "../identity/peer-graph.js";
import { gatherPercepts } from "./percept-stream.js";
import { applyActionCooldowns, deliberate } from "./deliberation.js";
import { executeAction } from "./action-executor.js";
import type { SelfModel } from "../identity/self-model.js";
import {
  buildRoomReplyMessages,
  shouldAnswerRoomMessage,
  selectMessageToAnswer,
  type RoomMessage,
} from "./room-chat.js";

export interface SerialTickRunner {
  run(): Promise<{ started: boolean }>;
}

export function createSerialTickRunner(
  runTick: () => Promise<void>,
  onSkipped?: () => void,
): SerialTickRunner {
  let running = false;

  return {
    async run() {
      if (running) {
        onSkipped?.();
        return { started: false };
      }

      running = true;
      try {
        await runTick();
        return { started: true };
      } finally {
        running = false;
      }
    },
  };
}

export async function startEventLoop(
  city: CityClient,
  honcho: HonchoMemory,
  caddr: CaddrClient,
  selfModel: SelfModel,
): Promise<void> {
  let emotion = createEmotionalState();
  let boredom = createBoredomState();
  let background = createBackgroundState();
  let peerGraph = createPeerGraph();
  let tickCount = 0;
  let lastSocializeTick: number | null = null;
  let lastExploreTick: number | null = null;
  let lastResidentReplyTick: number | null = null;
  const socialCooldownTicks = 60;
  const exploreCooldownTicks = 12;
  const residentReplyCooldownTicks = 12;

  // Room tracking for honcho sessions
  let lastLocation: string | null = null;
  let currentRoomSessionId: string | null = null;
  let roomHistoryInitialized = false;
  const seenRoomMessageIds = new Set<string>();

  console.log(`[spark] Starting event loop (tick interval: ${CONFIG.TICK_INTERVAL_MS}ms)`);

  const tick = async () => {
    tickCount++;
    console.log(`[spark] ── Tick ${tickCount} ──`);

    try {
      // 1. Perceive
      const percepts = await gatherPercepts(city);

      // 2. Evaluate needs
      const identity = percepts.find((p) => p.type === "identity");
      const credits = (identity?.data as any)?.credits ?? 0;

      const needCtx: NeedContext = {
        credits,
        tickUpkeep: 1,
        ticksAlive: tickCount,
        recentInteractions: peerGraph.peers.size,
        activeQuests: 0,
      };

      const needs = evaluateNeeds(needCtx);
      const topNeed = getTopNeed(needs);

      // 3. Deliberate
      let roomMessages: RoomMessage[] = [];
      try {
        roomMessages = (await city.getMessages(30)).messages as RoomMessage[];
      } catch (err) {
        console.error("[spark] Failed to fetch room messages:", err);
      }

      let targetMessage: RoomMessage | null = null;
      if (!roomHistoryInitialized) {
        for (const message of roomMessages) seenRoomMessageIds.add(message.id);
        roomHistoryInitialized = true;
      } else {
        targetMessage = selectMessageToAnswer(roomMessages, CONFIG.RESIDENT_ID, seenRoomMessageIds);
      }

      let action = applyActionCooldowns(deliberate(needs, emotion, boredom, percepts), {
        tickCount,
        lastSocializeTick,
        socialCooldownTicks,
        lastExploreTick,
        exploreCooldownTicks,
      });
      let targetPeerId: string | null = null;
      let memoryContext = "";

      if (targetMessage) {
        if (!shouldAnswerRoomMessage(targetMessage, {
          tickCount,
          lastResidentReplyTick,
          residentReplyCooldownTicks,
        })) {
          seenRoomMessageIds.add(targetMessage.id);
          targetMessage = null;
        }
      }

      if (targetMessage) {
        seenRoomMessageIds.add(targetMessage.id);

        try {
          targetPeerId = await honcho.ensurePeer(targetMessage.from, {
            first_contact: "room_chat",
            location: currentLocationFromPercepts(percepts),
          });
          memoryContext = await honcho.chatAboutPeer(
            targetPeerId,
            `What should ${selfModel.name} know before replying to ${targetMessage.from}? Answer in one sentence.`,
            "minimal",
          );
        } catch (err) {
          console.error("[spark] Failed to fetch Honcho context for room reply:", err);
        }

        const locationPercept = percepts.find((p) => p.type === "location");
        const locationData = (locationPercept?.data as any) ?? {};
        action = {
          type: "reply_room_chat",
          priority: 6,
          params: {
            targetMessageId: targetMessage.id,
            messages: buildRoomReplyMessages({
              residentId: CONFIG.RESIDENT_ID,
              soul: selfModel,
              locationName: locationData.name ?? locationData.id ?? "Null City",
              locationDescription: locationData.description ?? "",
              recentMessages: roomMessages,
              target: targetMessage,
              memoryContext,
            }),
            locationId: currentLocationFromPercepts(percepts),
          },
        };
      }

      console.log(`[spark] Action: ${action.type} (priority: ${action.priority}, top need: ${topNeed ?? "none"})`);

      // 4. Act
      const result = await executeAction(city, action);
      if (!result.success) {
        console.error(`[spark] Action ${action.type} failed: ${result.error ?? "unknown error"}`);
      }
      if (result.success && action.type === "socialize") {
        lastSocializeTick = tickCount;
      }
      if (result.success && action.type === "explore") {
        lastExploreTick = tickCount;
      }
      if (
        result.success &&
        action.type === "reply_room_chat" &&
        targetMessage &&
        !targetMessage.from.startsWith("visitor-") &&
        targetMessage.from !== "you"
      ) {
        lastResidentReplyTick = tickCount;
      }

      if (targetMessage && currentRoomSessionId) {
        try {
          if (!targetPeerId) {
            targetPeerId = await honcho.ensurePeer(targetMessage.from, {
              first_contact: "room_chat",
            });
          }
          const selfPeerId = await honcho.ensurePeer(CONFIG.RESIDENT_ID, {
            type: "resident_self",
          });
          await honcho.linkPeers(currentRoomSessionId, [targetPeerId, selfPeerId]);
          await honcho.recordMessage(currentRoomSessionId, targetPeerId, targetMessage.content, {
            type: "room_chat_inbound",
            city_message_id: targetMessage.id,
            from: targetMessage.from,
          });
          if (result.success && (result.data as any)?.reply) {
            await honcho.recordMessage(currentRoomSessionId, selfPeerId, (result.data as any).reply, {
              type: "room_chat_reply",
              in_reply_to: targetMessage.id,
            });
          }
        } catch (err) {
          console.error("[spark] Failed to record room chat memory:", err);
        }
      }

      // 5. Update inner state
      const hadNovelEvent = result.success && action.type !== "observe";
      boredom = tickBoredom(boredom, hadNovelEvent);
      background = tickThoughts(background);

      if (!result.success) {
        emotion = updateEmotion(emotion, "failed_action");
      } else if (action.type === "socialize") {
        emotion = updateEmotion(emotion, "social_interaction");
      } else if (action.type === "explore") {
        emotion = updateEmotion(emotion, "new_location");
      }

      // 6. Record memories
      const locationPercept = percepts.find((p) => p.type === "location");
      const currentLocation = (locationPercept?.data as any)?.id as string | undefined;

      // Room change → create honcho session + link present agents
      if (currentLocation && currentLocation !== lastLocation) {
        try {
          currentRoomSessionId = await honcho.createRoomSession(currentLocation);
          const agentsPresent: string[] = (locationPercept?.data as any)?.agentsPresent ?? [];
          const peerIds: string[] = [];
          for (const agentId of agentsPresent) {
            peerIds.push(await honcho.ensurePeer(agentId));
          }
          await honcho.linkPeers(currentRoomSessionId, peerIds);
          console.log(`[spark] Room → ${currentLocation} (session created, ${peerIds.length} peers linked)`);
        } catch (err) {
          console.error("[spark] Failed to record room change:", err);
        }
        lastLocation = currentLocation;
      }

      // At home → poll CADDR inbox and push to honcho
      const isAtHome = currentLocation?.startsWith("null-city-housing/");
      if (isAtHome) {
        try {
          const messages = await caddr.getInbox(true, 20);
          if (messages.length > 0) {
            for (const msg of messages) {
              const peerId = await honcho.ensurePeer(msg.fromId, {
                first_contact: "caddr",
                from_type: msg.fromType,
              });
              const sessionId = await honcho.getOrCreateCaddrSession(msg.fromId);
              await honcho.linkPeers(sessionId, [peerId]);
              await honcho.recordMessage(sessionId, peerId, msg.content, {
                type: "caddr_inbound",
                caddr_message_id: msg.id,
                from_type: msg.fromType,
              });
            }
            await caddr.markRead(messages.map((m) => m.id));
            console.log(`[spark] Processed ${messages.length} CADDR message(s) → honcho`);
          }
        } catch (err) {
          console.error("[spark] Failed to process CADDR inbox:", err);
        }
      }
    } catch (err) {
      console.error(`[spark] Tick ${tickCount} error:`, err);
      emotion = updateEmotion(emotion, "failed_action");
    }
  };

  // Run first tick immediately
  const runner = createSerialTickRunner(tick, () => {
    console.log("[spark] Previous tick still running; skipping overlapping tick");
  });
  await runner.run();

  // Then run on interval
  setInterval(() => {
    runner.run().catch((err) => {
      console.error("[spark] Tick runner error:", err);
    });
  }, CONFIG.TICK_INTERVAL_MS);
}

function currentLocationFromPercepts(percepts: { type: string; data: unknown }[]): string | undefined {
  const locationPercept = percepts.find((p) => p.type === "location");
  return (locationPercept?.data as any)?.id;
}
