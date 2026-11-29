/** Senses: what happened to the body between calls, as plain lines. */

export const MAX_LINES = 30;

/** The part of a bot this file uses; a real mineflayer bot fits it. */
export interface SenseBot {
  username: string;
  health: number;
  entity: unknown;
  on(event: string, listener: (...args: any[]) => void): unknown;
}

export interface Senses {
  /** The suffix to add to a tool's answer ("" when nothing happened); clears the queue. */
  take(): string;
  /** Tell the senses what we just said in chat, so its echo is not reported back. */
  noteSent(text: string): void;
  /** Times the body has died. */
  readonly deaths: number;
}

export const half = (n: number): number => Math.round(n * 2) / 2;

export function attachSenses(bot: SenseBot): Senses {
  let lines: string[] = [];
  let dropped = false;
  let lastTold = Number.isFinite(bot.health) ? bot.health : 20;
  let died = false;
  let deaths = 0;
  let lastSent: string | null = null;

  const push = (line: string): void => {
    lines.push(line);
    if (lines.length > MAX_LINES) {
      lines.shift();
      dropped = true;
    }
  };

  bot.on("death", () => {
    deaths++;
    died = true;
    push("you died");
  });
  bot.on("spawn", () => {
    if (died) push("you came back to life");
    died = false;
  });
  bot.on("messagestr", (text: string) => {
    // The game sends our own line back as "<name> text".
    if (lastSent !== null && (text === lastSent || text === `<${bot.username}> ${lastSent}`)) return;
    push(`chat: ${text}`);
  });
  bot.on("playerCollect", (collector: unknown, collected: any) => {
    if (collector !== bot.entity) return;
    let name: string | undefined;
    try {
      name = collected?.getDroppedItem?.()?.name;
    } catch {
      name = undefined;
    }
    push(name ? `picked up ${name}` : "picked something up");
  });
  bot.on("wake", () => push("you woke up"));

  return {
    take() {
      // Health is compared when told, so one fall over a whole call is one line.
      if (Number.isFinite(bot.health)) {
        if (bot.health < lastTold) push(`you were hurt (health ${half(bot.health)}/20)`);
        lastTold = bot.health;
      }
      if (lines.length === 0) return "";
      const all = dropped ? ["(earlier lines dropped)", ...lines] : lines;
      lines = [];
      dropped = false;
      return `\nSince your last action: ${all.join("; ")}`;
    },
    noteSent(text) {
      lastSent = text;
    },
    get deaths() {
      return deaths;
    },
  };
}
