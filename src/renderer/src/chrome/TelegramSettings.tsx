import { useState } from "react";
import type { DeckSettings } from "../../../shared/settings.js";
import { Card, control, Toggle } from "./settingsUi.js";

// Where "Claude needs you" reaches the phone. The user makes a bot of their
// own (it is theirs, not deck's), messages it once, and deck finds the chat.

export function TelegramSettings({ settings, update }: { settings: DeckSettings; update: (patch: Partial<DeckSettings>) => Promise<void> }) {
  const telegram = settings.telegram;
  const [token, setToken] = useState(telegram.botToken);
  const [status, setStatus] = useState<string>();
  const connected = Boolean(telegram.botToken && telegram.chatId);
  const connect = async () => {
    setStatus("Looking for your message…");
    const result = await window.deck.telegram.connect(token);
    setStatus(result.ok ? `Connected to ${result.name}. A hello is on its way.` : result.error);
    if (result.ok) await update({});
  };
  const test = async () => {
    const result = await window.deck.telegram.test();
    setStatus(result.ok ? "Sent. Check your phone." : result.error);
  };
  return (
    <Card title="Claude needs you, on your phone" description="When an agent asks you something (or a manager wants to stop a worker), deck flashes and shows a banner. Connect a Telegram bot and the question also reaches your phone, with the answers as buttons you can tap.">
      <ol className="mb-2 list-decimal space-y-1 pl-5 text-[11.5px] leading-relaxed text-mut">
        <li>In Telegram, message <span className="text-soft">@BotFather</span>, send <span className="font-mono text-soft">/newbot</span>, and copy the token it gives you.</li>
        <li>Open your new bot and send it any message (say, hi).</li>
        <li>Paste the token here and press Connect.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Telegram bot token" type="password" placeholder="123456:ABC-…" value={token} onChange={(e) => setToken(e.target.value)} className={`min-w-60 flex-1 font-mono text-[11px] ${control}`} />
        <button onClick={() => void connect()} disabled={!token.trim()} className="rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-bg disabled:opacity-40">Connect</button>
        {connected && <button onClick={() => void test()} className="rounded-md border border-edge2 px-3 py-1 text-[12px] text-soft hover:text-ink">Send a test</button>}
        {connected && <button onClick={() => { setToken(""); void update({ telegram: { botToken: "", chatId: "", tabsWaiting: false } }); setStatus("Disconnected."); }} className="text-[11px] text-mut hover:text-red">Disconnect</button>}
      </div>
      {status && <div className="mt-1.5 text-[11.5px] text-soft">{status}</div>}
      {connected && <div className="mt-2"><Toggle checked={telegram.tabsWaiting} onChange={(tabsWaiting) => void update({ telegram: { ...telegram, tabsWaiting } })}>Also tell me when a tab waits on a permission prompt (at most every 5 minutes per tab)</Toggle></div>}
    </Card>
  );
}
