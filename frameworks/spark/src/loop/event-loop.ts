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
import { deliberate } from "./deliberation.js";
import { executeAction } from "./action-executor.js";

export async function startEventLoop(
  city: CityClient,
  honcho: HonchoMemory,
  caddr: CaddrClient,
): Promise<void> {
  let emotion = createEmotionalState();
  let boredom = createBoredomState();
  let background = createBackgroundState();
  let peerGraph = createPeerGraph();
  let tickCount = 0;

  // Room tracking for honcho sessions
  let lastLocation: string | null = null;
  let currentRoomSessionId: string | null = null;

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
      const action = deliberate(needs, emotion, boredom, percepts);
      console.log(`[spark] Action: ${action.type} (priority: ${action.priority}, top need: ${topNeed ?? "none"})`);

      // 4. Act
      const result = await executeAction(city, action);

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
  await tick();

  // Then run on interval
  setInterval(tick, CONFIG.TICK_INTERVAL_MS);
}
