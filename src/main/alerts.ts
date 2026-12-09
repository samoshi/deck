import { answerItem, getBoard, onBoardChanged } from "./canvasBoard.js";
import { getSettings } from "./settings.js";
import { askOnTelegram, telegramReady, tellOnTelegram, withdrawOnTelegram } from "./telegram.js";

// "Claude needs you": a question or a ping from an agent, raised on every
// channel the user might be looking at: a banner across deck, a flashing
// taskbar button, a desktop notification, and a Telegram message with the
// answers as buttons when a bot is connected. Answering on any one of them
// answers the decision on the canvas board, and every other channel clears.

export interface Alert {
  id: string;
  termId: string;
  /** The board decision this alert asks; absent for a plain ping. */
  itemId?: string;
  /** Who is asking: the manager's or worker's name. */
  who: string;
  question: string;
  options: string[];
  urgent: boolean;
  at: number;
}

interface Channels {
  notify: (alert: Alert) => void;
  flash: (on: boolean) => void;
  changed: (alerts: Alert[]) => void;
}

let channels: Channels = { notify: () => {}, flash: () => {}, changed: () => {} };
const alerts = new Map<string, Alert>();
const telegramKeys = new Map<string, string>();
let nextId = 0;

/** index.ts plugs in the Electron side (notifications, windows, IPC). */
export function configureAlerts(next: Partial<Channels>): void {
  channels = { ...channels, ...next };
}

export function listAlerts(): Alert[] {
  return [...alerts.values()].sort((a, b) => b.at - a.at);
}

function changed(): void {
  channels.changed(listAlerts());
  channels.flash(alerts.size > 0);
}

const telegram = () => getSettings().telegram;

function raise(alert: Alert): Alert {
  alerts.set(alert.id, alert);
  changed();
  channels.notify(alert);
  const config = telegram();
  if (telegramReady(config)) {
    const text = `${alert.urgent ? "‼️ " : "❗ "}Claude needs you\n${alert.who}: ${alert.question}`;
    if (alert.itemId && alert.options.length) {
      void askOnTelegram(config, text, alert.options, (answer) => answerAlert(alert.id, answer))
        .then((key) => telegramKeys.set(alert.id, key))
        .catch((error) => console.error("deck: telegram", error));
    } else {
      void tellOnTelegram(config, text).catch((error) => console.error("deck: telegram", error));
    }
  }
  return alert;
}

/** A decision on the asking tab's board, raised as an alert. */
export function raiseQuestion(opts: { termId: string; itemId: string; who: string; question: string; options: string[]; urgent?: boolean }): Alert {
  return raise({ id: `q${++nextId}`, termId: opts.termId, itemId: opts.itemId, who: opts.who, question: opts.question, options: opts.options, urgent: Boolean(opts.urgent), at: Date.now() });
}

/** A tab that needs the user (ping_session): nothing to answer, only to look. */
export function raisePing(opts: { termId: string; who: string; reason: string }): Alert {
  for (const alert of alerts.values()) if (alert.termId === opts.termId && !alert.itemId) alerts.delete(alert.id);
  return raise({ id: `p${++nextId}`, termId: opts.termId, who: opts.who, question: opts.reason, options: [], urgent: false, at: Date.now() });
}

function resolve(id: string, note: string): void {
  if (!alerts.delete(id)) return;
  const key = telegramKeys.get(id);
  telegramKeys.delete(id);
  const config = telegram();
  if (key && telegramReady(config)) void withdrawOnTelegram(config, key, note);
  changed();
}

/** The user picked an answer (in the banner or on the phone). */
export function answerAlert(id: string, answer: string): boolean {
  const alert = alerts.get(id);
  if (!alert) return false;
  if (alert.itemId) answerItem(alert.termId, alert.itemId, answer);
  resolve(id, `Answered: ${answer}`);
  return true;
}

export function dismissAlert(id: string): void {
  resolve(id, "Dismissed in deck");
}

/** A ping clears when the user looks at the tab, as the sidebar ping does. */
export function clearPings(termId: string): void {
  for (const alert of [...alerts.values()]) if (alert.termId === termId && !alert.itemId) resolve(alert.id, "Seen in deck");
}

// A decision answered on the board itself (the canvas panel) or dropped
// clears its alert everywhere.
onBoardChanged((termId) => {
  for (const alert of [...alerts.values()]) {
    if (alert.termId !== termId || !alert.itemId) continue;
    const item = getBoard(termId).items.find((i) => i.id === alert.itemId);
    if (!item || item.status === "done" || item.status === "dropped") resolve(alert.id, item?.answer ? `Answered: ${item.answer}` : "Answered in deck");
  }
});

const lastWaitingNote = new Map<string, number>();

/** A tab waits on a permission prompt: Telegram only, and only when asked
 *  for, at most once per tab every five minutes. Deck itself shows it already. */
export function noteTabWaiting(termId: string, who: string, message: string, now = Date.now()): void {
  const config = telegram();
  if (!telegramReady(config) || !config.tabsWaiting) return;
  if (now - (lastWaitingNote.get(termId) ?? 0) < 5 * 60_000) return;
  lastWaitingNote.set(termId, now);
  void tellOnTelegram(config, `⏸ ${who} is waiting on you: ${message}`).catch((error) => console.error("deck: telegram", error));
}

/** Tests start clean. */
export function resetAlerts(): void {
  alerts.clear();
  telegramKeys.clear();
  lastWaitingNote.clear();
  channels = { notify: () => {}, flash: () => {}, changed: () => {} };
}
