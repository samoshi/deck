import { beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => new Map<string, string>());
vi.mock("../src/main/db.js", () => ({
  kvGet: (key: string) => (kv.has(key) ? JSON.parse(kv.get(key)!) : undefined),
  kvSet: (key: string, value: unknown) => kv.set(key, JSON.stringify(value)),
}));
const telegram = vi.hoisted(() => ({ botToken: "", chatId: "", tabsWaiting: false }));
vi.mock("../src/main/settings.js", async () => {
  const { defaultSettings } = await import("../src/shared/settings.js");
  return { getSettings: () => ({ ...defaultSettings, telegram }) };
});
const tg = vi.hoisted(() => ({ asked: [] as { text: string; options: string[]; onAnswer: (a: string) => void }[], told: [] as string[], withdrawn: [] as string[] }));
vi.mock("../src/main/telegram.js", () => ({
  telegramReady: (c: { botToken: string; chatId: string }) => Boolean(c?.botToken && c.chatId),
  askOnTelegram: async (_c: unknown, text: string, options: string[], onAnswer: (a: string) => void) => { tg.asked.push({ text, options, onAnswer }); return `k${tg.asked.length}`; },
  tellOnTelegram: async (_c: unknown, text: string) => { tg.told.push(text); },
  withdrawOnTelegram: async (_c: unknown, key: string, note: string) => { tg.withdrawn.push(`${key} ${note}`); },
}));

const alerts = await import("../src/main/alerts.js");
const board = await import("../src/main/canvasBoard.js");

const decision = (term: string, id: string) => board.postBoard(term, { items: [{ id, kind: "decision", text: "Restart?", options: ["No", "Yes"] }] }, { replace: false });
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("Claude needs you", () => {
  const seen = { notified: 0, flash: [] as boolean[], lists: [] as number[] };
  beforeEach(() => {
    kv.clear();
    alerts.resetAlerts();
    Object.assign(telegram, { botToken: "", chatId: "", tabsWaiting: false });
    tg.asked.length = 0; tg.told.length = 0; tg.withdrawn.length = 0;
    seen.notified = 0; seen.flash = []; seen.lists = [];
    alerts.configureAlerts({ notify: () => seen.notified++, flash: (on) => seen.flash.push(on), changed: (list) => seen.lists.push(list.length) });
  });

  it("raises a question on every deck channel and answers the board decision", () => {
    decision("t1", "q");
    const alert = alerts.raiseQuestion({ termId: "t1", itemId: "q", who: "Unasked", question: "Restart?", options: ["No", "Yes"] });
    expect(seen).toMatchObject({ notified: 1, flash: [true], lists: [1] });
    expect(alerts.answerAlert(alert.id, "No")).toBe(true);
    expect(board.getBoard("t1").items[0]).toMatchObject({ answer: "No", status: "done" });
    expect(alerts.listAlerts()).toEqual([]);
    expect(seen.flash.at(-1)).toBe(false);
    expect(alerts.answerAlert(alert.id, "Yes")).toBe(false);
  });

  it("clears when the decision is answered on the canvas board instead", () => {
    decision("t1", "q");
    alerts.raiseQuestion({ termId: "t1", itemId: "q", who: "Unasked", question: "Restart?", options: ["No", "Yes"] });
    board.answerItem("t1", "q", "Yes");
    expect(alerts.listAlerts()).toEqual([]);
  });

  it("asks on Telegram when connected, takes a tap as the answer, and withdraws when answered in deck", async () => {
    Object.assign(telegram, { botToken: "123:abc", chatId: "42" });
    decision("t1", "q");
    decision("t2", "r");
    alerts.raiseQuestion({ termId: "t1", itemId: "q", who: "Unasked", question: "Restart?", options: ["No", "Yes"], urgent: true });
    const second = alerts.raiseQuestion({ termId: "t2", itemId: "r", who: "Other", question: "Rerun?", options: ["No", "Yes"] });
    await flush();
    expect(tg.asked[0].text).toContain("Claude needs you");
    expect(tg.asked[0].text).toContain("Unasked: Restart?");
    tg.asked[0].onAnswer("Yes");
    expect(board.getBoard("t1").items[0]).toMatchObject({ answer: "Yes", status: "done" });
    alerts.answerAlert(second.id, "No");
    expect(tg.withdrawn).toContain("k2 Answered: No");
  });

  it("pings are look-only, one per tab, and clear when the tab is focused", () => {
    alerts.raisePing({ termId: "t1", who: "w", reason: "accept the trust prompt" });
    alerts.raisePing({ termId: "t1", who: "w", reason: "again" });
    expect(alerts.listAlerts()).toHaveLength(1);
    expect(alerts.listAlerts()[0]).toMatchObject({ options: [], question: "again" });
    alerts.clearPings("t1");
    expect(alerts.listAlerts()).toEqual([]);
  });

  it("tells the phone about permission prompts only when asked, at most every five minutes per tab", () => {
    Object.assign(telegram, { botToken: "123:abc", chatId: "42" });
    alerts.noteTabWaiting("t1", "w", "Allow Bash?", 0);
    expect(tg.told).toEqual([]);
    telegram.tabsWaiting = true;
    alerts.noteTabWaiting("t1", "w", "Allow Bash?", 1_000_000);
    alerts.noteTabWaiting("t1", "w", "Allow Bash?", 1_060_000);
    alerts.noteTabWaiting("t1", "w", "Allow Bash?", 1_400_000);
    expect(tg.told).toHaveLength(2);
  });
});
