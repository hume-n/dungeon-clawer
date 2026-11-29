import { EventEmitter } from "node:events";
import { expect, test } from "bun:test";
import { attachSenses, MAX_LINES } from "./senses.js";

function setup() {
  const bot: any = new EventEmitter();
  bot.username = "MineAI";
  bot.health = 20;
  bot.entity = { id: 1 };
  return { bot, senses: attachSenses(bot) };
}

test("nothing happened: no suffix", () => {
  expect(setup().senses.take()).toBe("");
});

test("a fall in health is told once; a rise is not told", () => {
  const { bot, senses } = setup();
  bot.health = 14.2;
  expect(senses.take()).toBe("\nSince your last action: you were hurt (health 14/20)");
  expect(senses.take()).toBe("");
  bot.health = 18;
  expect(senses.take()).toBe("");
  bot.health = 17;
  expect(senses.take()).toBe("\nSince your last action: you were hurt (health 17/20)");
});

test("death, coming back, chat, pickup, waking, in order, joined by semicolons; queue clears", () => {
  const { bot, senses } = setup();
  bot.emit("death");
  bot.emit("spawn");
  bot.emit("messagestr", "<Steve> hello");
  bot.emit("playerCollect", bot.entity, { getDroppedItem: () => ({ name: "oak_log" }) });
  bot.emit("playerCollect", bot.entity, {});
  bot.emit("playerCollect", { id: 2 }, { getDroppedItem: () => ({ name: "dirt" }) });
  bot.emit("wake");
  expect(senses.take()).toBe(
    "\nSince your last action: you died; you came back to life; chat: <Steve> hello; picked up oak_log; picked something up; you woke up",
  );
  expect(senses.take()).toBe("");
  expect(senses.deaths).toBe(1);
});

test("a spawn with no death before it says nothing", () => {
  const { bot, senses } = setup();
  bot.emit("spawn");
  expect(senses.take()).toBe("");
});

test("our own chat line is not told back to us, as the game echoes it; another speaker's same words are", () => {
  const { bot, senses } = setup();
  senses.noteSent("hi there");
  bot.emit("messagestr", "<MineAI> hi there");
  bot.emit("messagestr", "<Steve> hi there");
  expect(senses.take()).toBe("\nSince your last action: chat: <Steve> hi there");
});

test("the queue is capped at 30 lines, oldest dropped, with a marker first", () => {
  const { bot, senses } = setup();
  for (let i = 0; i < 40; i++) bot.emit("messagestr", `m${i}`);
  const parts = senses.take().replace("\nSince your last action: ", "").split("; ");
  expect(parts.length).toBe(MAX_LINES + 1);
  expect(parts[0]).toBe("(earlier lines dropped)");
  expect(parts[1]).toBe("chat: m10");
  expect(parts[30]).toBe("chat: m39");
});
