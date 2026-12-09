/**
 * Durable webhook delivery worker. Safe to run many copies: deliveries are claimed with SKIP LOCKED.
 *   pnpm worker
 */
import { config } from "dotenv";

config({ path: process.env.ENV_FILE ?? ".env.local" });

async function main() {
  const { processDueDeliveries } = await import("../src/server/modules/webhooks/dispatcher");
  const { pg } = await import("../src/server/db/client");
  let running = true;
  const stop = () => {
    running = false;
    console.log("[worker] shutting down after current batch");
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.log("[worker] webhook delivery worker started");
  while (running) {
    const n = await processDueDeliveries(100, 20).catch((e) => {
      console.error("[worker] batch failed", e);
      return 0;
    });
    if (n) console.log(`[worker] processed ${n} deliveries`);
    if (n < 100) await new Promise((r) => setTimeout(r, 1000));
  }
  await pg.end();
}

main();
