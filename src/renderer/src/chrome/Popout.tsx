import { useEffect, useLayoutEffect, useState } from "react";
import { builtInThemes } from "../../../shared/themes.js";
import { SettingsProvider, useSettings } from "../lib/useSettings.js";
import { ClaudeView } from "../watch/ClaudeView.js";

// The Claude view in a window of its own. It follows every tab (it has none
// of its own to follow), titles come from the agent tree, and picking an
// agent brings the main window forward on that tab.

function PopoutClaude() {
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const load = () => void window.deck.activity.tree().then((tree) => setTitles(new Map(tree.map((node) => [node.termId, node.title])))).catch(() => {});
    load();
    return window.deck.activity.onChanged(load);
  }, []);
  return (
    <div className="flex h-full flex-col bg-bg">
      <div className="drag-region flex h-9 shrink-0 items-center justify-center border-b border-edge font-sans text-[11px] text-mut">Deck · Claude view</div>
      <div className="min-h-0 flex-1">
        <ClaudeView focusTermId={null} onFocusTerm={(termId) => window.deck.popout.focusTab(termId)} tabTitle={(termId) => titles.get(termId) ?? `Tab ${termId}`} />
      </div>
    </div>
  );
}

export function popoutKind(): string | undefined {
  return /^#popout=(\w+)/.exec(location.hash)?.[1];
}

/** The main window's theme, without the plugin host (which needs the tabs a
 *  pop-out does not have): same palette, same light or dark. */
function useTheme(): void {
  const selected = useSettings()?.theme ?? "dark";
  const [themes, setThemes] = useState(builtInThemes);
  useEffect(() => {
    const load = () => void window.deck.extensions.get().then((catalog) => setThemes(catalog.themes)).catch(() => {});
    load();
    return window.deck.extensions.onChanged(load);
  }, []);
  const theme = themes.find((t) => t.id === selected) ?? builtInThemes[0];
  useLayoutEffect(() => {
    for (const [key, value] of Object.entries(theme.colors)) document.documentElement.style.setProperty(`--color-${key}`, value);
    document.documentElement.style.colorScheme = theme.appearance;
    document.documentElement.dataset.theme = theme.id;
    document.documentElement.dataset.appearance = theme.appearance;
  }, [theme]);
}

function Themed() {
  useTheme();
  return <PopoutClaude />;
}

export function Popout() {
  return <SettingsProvider><Themed /></SettingsProvider>;
}
