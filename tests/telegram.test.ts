import { afterEach, describe, expect, it } from "vitest";
import { askOnTelegram, findChat, resetTelegram } from "../src/main/telegram.js";

type Call = { method: string; body: Record<string, unknown> };

function fakeBot(updates: () => unknown[]) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: { body: string }) => {
    const method = url.split("/").pop()!;
    const body = JSON.parse(init.body);
    calls.push({ method, body });
    const result = method === "sendMessage" ? { message_id: 7 } : method === "getUpdates" ? updates() : true;
    if (method === "getUpdates") await new Promise((r) => setTimeout(r, 5));
    return { status: 200, json: async () => ({ ok: true, result }) };
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

afterEach(() => resetTelegram());

describe("telegram", () => {
  it("sends the options as buttons and only accepts a tap from the connected chat", async () => {
    let served = false;
    const taps = [
      { update_id: 1, callback_query: { id: "a", data: "a:1:1", message: { chat: { id: 666 }, message_id: 7 } } },
      { update_id: 2, callback_query: { id: "b", data: "a:1:0", message: { chat: { id: 42 }, message_id: 7 } } },
    ];
    const bot = fakeBot(() => (served ? [] : ((served = true), taps)));
    const answers: string[] = [];
    await askOnTelegram({ botToken: "t", chatId: "42" }, "Claude needs you", ["Keep Fable", "Restart on Opus"], (a) => answers.push(a), bot.fetcher);
    expect(bot.calls[0].body).toMatchObject({ chat_id: "42", reply_markup: { inline_keyboard: [[{ text: "Keep Fable" }], [{ text: "Restart on Opus" }]] } });
    await new Promise((r) => setTimeout(r, 50));
    expect(answers).toEqual(["Keep Fable"]);
    expect(bot.calls.some((c) => c.method === "editMessageText" && String(c.body.text).includes("You answered: Keep Fable"))).toBe(true);
  });

  it("finds the chat the user just messaged", async () => {
    const bot = fakeBot(() => [{ update_id: 3, message: { chat: { id: 42, username: "sam" }, text: "hi" } }]);
    expect(await findChat("t", bot.fetcher)).toEqual({ chatId: "42", name: "@sam" });
  });
});
