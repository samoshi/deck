import { useEffect, useState } from "react";
import type { Alert } from "../../../main/alerts.js";
import { useTabs } from "../store.js";

// "Claude needs you": a band across the top of deck while an agent waits on
// the user, with the answers as buttons. It is the loudest thing deck shows,
// because the cost of missing it is an agent that guesses, or idles.

export function NeedsYou({ onOpen }: { onOpen: () => void }) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<string>();
  const { focusTab } = useTabs();
  useEffect(() => {
    void window.deck.alerts.list().then(setAlerts);
    return window.deck.alerts.onChanged(setAlerts);
  }, []);
  // The window title carries it too, for a taskbar or a screen share.
  useEffect(() => {
    const base = document.title.replace(/^\(!\) /, "");
    document.title = alerts.length ? `(!) ${base}` : base;
  }, [alerts.length]);
  if (!alerts.length) return null;

  const shown = expanded ? alerts : alerts.slice(0, 1);
  const open = (alert: Alert) => { onOpen(); focusTab(alert.termId); };
  const answer = async (alert: Alert, option: string) => {
    setBusy(alert.id);
    try { await window.deck.alerts.answer(alert.id, option); } finally { setBusy(undefined); }
  };

  return (
    <section role="alert" aria-label="Claude needs you" className="workbench-chrome z-30 shrink-0 border-b border-orange/40 bg-orange/10 font-sans">
      {shown.map((alert) => (
        <div key={alert.id} data-alert={alert.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[14px] font-black text-bg ${alert.urgent ? "animate-pulse bg-red" : "bg-orange"}`}>!</span>
          <span className={`shrink-0 text-[11px] font-black tracking-[0.14em] ${alert.urgent ? "text-red" : "text-orange"}`}>CLAUDE NEEDS YOU</span>
          <span className="min-w-0 flex-1 text-[12.5px] text-ink">
            <span className="font-semibold">{alert.who}:</span> {alert.question}
          </span>
          <span className="flex shrink-0 flex-wrap items-center gap-1.5">
            {alert.options.map((option, index) => (
              <button key={option} disabled={busy === alert.id} onClick={() => void answer(alert, option)} aria-label={`Answer: ${option}`}
                className={`rounded-md px-2.5 py-1 text-[12px] disabled:opacity-50 ${index === 0 ? "bg-orange font-semibold text-bg hover:brightness-110" : "border border-edge3 text-soft hover:border-orange hover:text-ink"}`}>
                {option}
              </button>
            ))}
            <button onClick={() => open(alert)} className="rounded-md px-2 py-1 text-[12px] text-mut hover:text-ink">Open tab</button>
            <button onClick={() => window.deck.alerts.dismiss(alert.id)} aria-label="Dismiss" title="Dismiss (the agent still waits for an answer on the board)" className="rounded px-1.5 py-1 text-[12px] text-dim hover:text-ink">×</button>
          </span>
        </div>
      ))}
      {alerts.length > 1 && (
        <button onClick={() => setExpanded(!expanded)} className="w-full border-t border-orange/20 py-0.5 text-[11px] text-orange hover:bg-orange/10">
          {expanded ? "Show one" : `${alerts.length - 1} more waiting on you`}
        </button>
      )}
    </section>
  );
}
