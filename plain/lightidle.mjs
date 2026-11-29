// An idle tour for the light-versus-game comparison: the stagehand only sets the body at TOUR_SPOT, then nothing is
// changed. Run with RUN_MODE=tour TOUR_FILE=lightidle.mjs PLAIN_LIGHT_COMPARE=1. Waits 40 s and stops.
import { appendFileSync } from "node:fs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BOT = process.env.BOT_NAME ?? "MineAI";
const SPOT = (process.env.TOUR_SPOT ?? "").trim();
if (SPOT) {
  console.log(`STAGE tp ${BOT} ${SPOT}`);
  appendFileSync("/tmp/minecraft-input", `tp ${BOT} ${SPOT}\n`);
}
await sleep(Number(process.env.IDLE_MS ?? 40000));
console.log("idle done");
process.exit(0);
