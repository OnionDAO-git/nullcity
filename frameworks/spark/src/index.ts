// ─── Spark Framework Entry Point ───

import { bootstrap } from "./bootstrap.js";
import { startEventLoop } from "./loop/event-loop.js";

async function main() {
  console.log("[spark] ═══════════════════════════════════");
  console.log("[spark]  Spark Framework v0.1.0");
  console.log("[spark] ═══════════════════════════════════");

  const { city, caddr, honcho, selfModel } = await bootstrap();
  await startEventLoop(city, honcho, caddr, selfModel);
}

main().catch((err) => {
  console.error("[spark] Fatal error:", err);
  process.exit(1);
});
