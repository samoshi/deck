import ReactDOM from "react-dom/client";
import "@fontsource/space-mono/400.css";
import "@fontsource/space-mono/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/400-italic.css";
import "@fontsource/jetbrains-mono/700.css";
import "@fontsource/jetbrains-mono/700-italic.css";
import { isMac, isWindows } from "../../shared/platform.js";
import App from "./App.js";
import { Popout, popoutKind } from "./chrome/Popout.js";
import "./index.css";

// Platform-specific chrome (caption buttons, titlebar padding) keys off this.
document.documentElement.dataset.platform = isMac ? "darwin" : isWindows ? "win32" : "linux";

// Load the bundled terminal font before xterm measures cells and caches glyphs.
void Promise.all([
  document.fonts.load('400 13px "JetBrains Mono"'),
  document.fonts.load('italic 400 13px "JetBrains Mono"'),
  document.fonts.load('700 13px "JetBrains Mono"'),
  document.fonts.load('italic 700 13px "JetBrains Mono"'),
]).catch((error) => console.error("Could not load JetBrains Mono:", error)).finally(() => {
  // No StrictMode: its double-mounted effects would spawn duplicate ptys.
  // A pop-out window shows one view and never mounts the terminals.
  ReactDOM.createRoot(document.getElementById("root")!).render(popoutKind() ? <Popout /> : <App />);
});
