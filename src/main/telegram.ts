// A Telegram bot of the user's own, so a question from Claude reaches their
// phone when they are away from the desk, with the answers as buttons. Deck
// long-polls the bot only while a question is open, and only acts on taps
// from the one chat it was connected to.

const API = "https://api.telegram.org";

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

type Fetch = typeof fetch;

interface Update {
  update_id: number;
  message?: { chat: { id: number; first_name?: string; username?: string }; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } };
}

async function call<T>(token: string, method: string, body: Record<string, unknown>, fetcher: Fetch = fetch, signal?: AbortSignal): Promise<T> {
  const response = await fetcher(`${API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const json = (await response.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description ?? response.status}`);
  return json.result as T;
}

/** Telegram allows 64 bytes of callback data; a short key maps back to the answer. */
const pending = new Map<string, { onAnswer: (answer: string) => void; options: string[]; messageId?: number; text: string }>();
let nextKey = 0;

export function telegramReady(config: TelegramConfig | undefined): config is TelegramConfig {
  return Boolean(config?.botToken && config.chatId);
}

/** Sends a question with one button per option. Returns a key to withdraw it. */
export async function askOnTelegram(config: TelegramConfig, text: string, options: string[], onAnswer: (answer: string) => void, fetcher: Fetch = fetch): Promise<string> {
  const key = (++nextKey).toString(36);
  const keyboard = options.map((option, index) => [{ text: option.slice(0, 60), callback_data: `a:${key}:${index}` }]);
  const sent = await call<{ message_id: number }>(config.botToken, "sendMessage", {
    chat_id: config.chatId,
    text,
    ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
  }, fetcher);
  pending.set(key, { onAnswer, options, messageId: sent.message_id, text });
  startPolling(config, fetcher);
  return key;
}

/** A plain message, for a tab waiting on the user (nothing to tap). */
export async function tellOnTelegram(config: TelegramConfig, text: string, fetcher: Fetch = fetch): Promise<void> {
  await call(config.botToken, "sendMessage", { chat_id: config.chatId, text }, fetcher);
}

/** The question was answered elsewhere (in deck): mark it so on the phone. */
export async function withdrawOnTelegram(config: TelegramConfig, key: string, note: string, fetcher: Fetch = fetch): Promise<void> {
  const entry = pending.get(key);
  pending.delete(key);
  if (!entry?.messageId) return;
  await call(config.botToken, "editMessageText", { chat_id: config.chatId, message_id: entry.messageId, text: `${entry.text}\n\n${note}` }, fetcher).catch(() => {});
}

let polling: AbortController | undefined;
let offset = 0;

/** Reads taps while any question is open; stops by itself when none is. */
function startPolling(config: TelegramConfig, fetcher: Fetch): void {
  if (polling) return;
  const controller = new AbortController();
  polling = controller;
  void (async () => {
    let failures = 0;
    while (pending.size && !controller.signal.aborted) {
      try {
        const updates = await call<Update[]>(config.botToken, "getUpdates", { offset, timeout: 25, allowed_updates: ["callback_query"] }, fetcher, controller.signal);
        failures = 0;
        for (const update of updates) {
          offset = update.update_id + 1;
          await handleTap(config, update, fetcher);
        }
      } catch {
        if (controller.signal.aborted) break;
        // Offline or a bad token: back off, keep the question open.
        failures++;
        await new Promise((resolve) => setTimeout(resolve, Math.min(60_000, 2_000 * 2 ** failures)));
      }
    }
    if (polling === controller) polling = undefined;
  })();
}

async function handleTap(config: TelegramConfig, update: Update, fetcher: Fetch): Promise<void> {
  const tap = update.callback_query;
  if (!tap?.data) return;
  // Only the connected chat may answer.
  if (String(tap.message?.chat.id) !== String(config.chatId)) return;
  const [, key, index] = tap.data.split(":");
  const entry = pending.get(key);
  await call(config.botToken, "answerCallbackQuery", { callback_query_id: tap.id, text: entry ? "Sent to Claude" : "Already answered" }, fetcher).catch(() => {});
  if (!entry) return;
  const answer = entry.options[Number(index)];
  if (answer === undefined) return;
  pending.delete(key);
  entry.onAnswer(answer);
  if (entry.messageId) await call(config.botToken, "editMessageText", { chat_id: config.chatId, message_id: entry.messageId, text: `${entry.text}\n\nYou answered: ${answer}` }, fetcher).catch(() => {});
}

/** Connect: the user has just messaged the bot; their chat is the newest one. */
export async function findChat(botToken: string, fetcher: Fetch = fetch): Promise<{ chatId: string; name: string } | undefined> {
  const updates = await call<Update[]>(botToken, "getUpdates", { timeout: 0, allowed_updates: ["message"] }, fetcher);
  const chat = updates.map((u) => u.message?.chat).filter(Boolean).at(-1);
  return chat ? { chatId: String(chat.id), name: chat.username ? `@${chat.username}` : chat.first_name ?? "you" } : undefined;
}

/** Tests start clean. */
export function resetTelegram(): void {
  polling?.abort();
  polling = undefined;
  pending.clear();
  offset = 0;
}
