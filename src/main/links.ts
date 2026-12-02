import { shell, type WebContents, type WebFrameMain } from "electron";

// Every link deck shows (terminal output, OSC 8 hyperlinks, board markdown,
// canvas frames) goes to the system's default browser, never into deck's own
// window. The OS picks the browser: on Windows that is the http UserChoice.

/** Schemes handed to the OS. Anything else, file: and app protocols included,
 *  would run whatever handler is registered for it on a click, and a terminal
 *  or an agent's page decides what it links to. */
const BROWSER_SCHEMES = new Set(["http:", "https:", "mailto:"]);

export function isBrowserUrl(url: string): boolean {
  try {
    return BROWSER_SCHEMES.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** Opaque origins (file:, about:srcdoc, mailto:) all print as "null", so they
 *  never count as the same place. */
function sameOrigin(a: string, b: string): boolean {
  try {
    const origin = new URL(a).origin;
    return origin !== "null" && origin === new URL(b).origin;
  } catch {
    return false;
  }
}

export interface Navigation {
  url: string;
  /** Where the navigating frame is now. */
  from: string;
  isMainFrame: boolean;
  /** The frame navigates itself, a click on a link inside it, rather than deck
   *  setting its src. */
  selfInitiated: boolean;
  /** The frame sits directly in deck's page (a canvas frame), rather than
   *  inside a page deck shows. */
  childOfDeck: boolean;
}

/** Whether a navigation should be stopped and sent to the browser. Deck's own
 *  window never leaves deck. A canvas frame keeps moving around the site it
 *  previews, so a same-site link or redirect stays put, but a link that leaves
 *  it goes out. Frames nested in a previewed page are left to that page, so an
 *  ad refreshing itself cannot open browser tabs. */
export function opensInBrowser(nav: Navigation): boolean {
  if (!isBrowserUrl(nav.url) || sameOrigin(nav.url, nav.from)) return false;
  return nav.isMainFrame || (nav.selfInitiated && nav.childOfDeck);
}

export function openInBrowser(url: string): void {
  // A failure lands in deck-main.log through the unhandledRejection logger.
  if (isBrowserUrl(url)) void shell.openExternal(url);
}

const sameFrame = (a?: WebFrameMain | null, b?: WebFrameMain | null) =>
  Boolean(a && b && a.frameTreeNodeId === b.frameTreeNodeId);

/** Sends a window's links to the browser: new-window requests (window.open,
 *  target=_blank) and navigations that would carry deck or a canvas frame
 *  off to another site. */
export function sendLinksToBrowser(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: "deny" };
  });
  contents.on("will-frame-navigate", (event) => {
    const { url, isMainFrame, frame, initiator } = event;
    const from = frame?.url ?? contents.getURL();
    const childOfDeck = sameFrame(frame?.parent, contents.mainFrame);
    const selfInitiated = sameFrame(initiator, frame);
    if (!opensInBrowser({ url, from, isMainFrame, selfInitiated, childOfDeck })) return;
    event.preventDefault();
    openInBrowser(url);
  });
}
