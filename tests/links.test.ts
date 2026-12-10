import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const openExternal = vi.hoisted(() => vi.fn(async (_url: string) => {}));
vi.mock("electron", () => ({ shell: { openExternal } }));
const { isBrowserUrl, isRefused, opensInBrowser, sendLinksToBrowser } = await import("../src/main/links.js");
const { withLinksOut } = await import("../src/shared/pageLinks.js");

const DECK = "file:///C:/Users/me/AppData/Local/Programs/Deck/resources/app.asar/out/renderer/index.html";

describe("which links go to the browser", () => {
  it("hands over web and mail links only", () => {
    for (const url of ["https://example.com/a?b=1", "http://localhost:3000", "mailto:someone@example.com"]) expect(isBrowserUrl(url)).toBe(true);
    for (const url of ["about:blank", "file:///C:/Windows/notepad.exe", "javascript:alert(1)", "ms-settings:display", "not a url", ""]) expect(isBrowserUrl(url)).toBe(false);
  });

  it("never lets deck's own window leave deck, but leaves a dev reload alone", () => {
    const main = { from: DECK, isMainFrame: true, selfInitiated: true, childOfDeck: false };
    expect(opensInBrowser({ ...main, url: "https://github.com/" })).toBe(true);
    expect(opensInBrowser({ ...main, url: "mailto:a@b.nl" })).toBe(true);
    expect(opensInBrowser({ ...main, url: "file:///C:/dropped.txt" })).toBe(false);
    expect(opensInBrowser({ ...main, from: "http://localhost:5173/", url: "http://localhost:5173/?reload" })).toBe(false);
  });

  it("stops schemes that would run an OS handler, in deck's window and in its frames", () => {
    for (const url of ["javascript:alert(1)", "vscode://file/etc/passwd", "file:///C:/Windows/notepad.exe", "ms-settings:display"]) {
      expect(isRefused({ url, from: DECK, isMainFrame: true })).toBe(true);
      expect(isRefused({ url, from: "about:srcdoc", isMainFrame: false })).toBe(true);
    }
    expect(isRefused({ url: `${DECK}?reload`, from: DECK, isMainFrame: true })).toBe(false);
    expect(isRefused({ url: "https://example.com", from: DECK, isMainFrame: true })).toBe(false);
    for (const url of ["about:srcdoc", "about:blank", "data:text/html,hi"]) expect(isRefused({ url, from: "about:blank", isMainFrame: false })).toBe(false);
  });

  it("sends a link clicked in a canvas page out, but not deck loading the frame", () => {
    const canvas = { isMainFrame: false, childOfDeck: true };
    // An agent's html frame: srcdoc has an opaque origin, so every web link leaves it.
    expect(opensInBrowser({ ...canvas, from: "about:srcdoc", url: "https://example.com", selfInitiated: true })).toBe(true);
    // A link frame being pointed at its page by deck, which is the frame's parent.
    expect(opensInBrowser({ ...canvas, from: "about:blank", url: "https://example.com", selfInitiated: false })).toBe(false);
  });

  it("keeps a previewed site browsing itself, and sends links off it to the browser", () => {
    const preview = { isMainFrame: false, childOfDeck: true, selfInitiated: true, from: "http://localhost:3000/" };
    expect(opensInBrowser({ ...preview, url: "http://localhost:3000/login" })).toBe(false);
    expect(opensInBrowser({ ...preview, url: "https://github.com/samoshi/deck" })).toBe(true);
  });

  it("leaves frames nested inside a previewed page to that page", () => {
    expect(opensInBrowser({ isMainFrame: false, childOfDeck: false, selfInitiated: true, from: "https://ads.example", url: "https://elsewhere.example" })).toBe(false);
  });
});

describe("wiring a window", () => {
  beforeEach(() => openExternal.mockClear());

  function fakeWindow() {
    const contents = Object.assign(new EventEmitter(), {
      openHandler: undefined as undefined | ((details: { url: string }) => { action: string }),
      setWindowOpenHandler(handler: (details: { url: string }) => { action: string }) { this.openHandler = handler; },
      getURL: () => DECK,
      mainFrame: { frameTreeNodeId: 1, parent: null, url: DECK },
    });
    const navigate = (details: Record<string, unknown>) => {
      const event = { preventDefault: vi.fn(), isMainFrame: false, ...details };
      contents.emit("will-frame-navigate", event);
      return event.preventDefault;
    };
    sendLinksToBrowser(contents as never);
    return { contents, navigate };
  }

  it("opens window.open links in the browser and never opens a deck window", () => {
    const { contents } = fakeWindow();
    expect(contents.openHandler!({ url: "https://example.com/x" })).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledWith("https://example.com/x");
  });

  it("does not hand about:blank to the OS, as xterm's own OSC 8 handler used to", () => {
    const { contents } = fakeWindow();
    expect(contents.openHandler!({ url: "about:blank" })).toEqual({ action: "deny" });
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("stops a canvas frame following a link and opens the link instead", () => {
    const { contents, navigate } = fakeWindow();
    const frame = { frameTreeNodeId: 7, parent: contents.mainFrame, url: "about:srcdoc" };
    const prevented = navigate({ url: "https://example.com/doc", frame, initiator: { ...frame } });
    expect(prevented).toHaveBeenCalled();
    expect(openExternal).toHaveBeenCalledWith("https://example.com/doc");
  });

  it("lets deck point a link frame at its page", () => {
    const { contents, navigate } = fakeWindow();
    const frame = { frameTreeNodeId: 8, parent: contents.mainFrame, url: "about:blank" };
    const prevented = navigate({ url: "https://example.com", frame, initiator: contents.mainFrame });
    expect(prevented).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("stops deck's own window navigating away", () => {
    const { contents, navigate } = fakeWindow();
    const prevented = navigate({ url: "https://example.com", isMainFrame: true, frame: contents.mainFrame, initiator: contents.mainFrame });
    expect(prevented).toHaveBeenCalled();
    expect(openExternal).toHaveBeenCalledWith("https://example.com");
  });
});

describe("pages an agent posts", () => {
  it("makes a posted page's plain links open a new window", () => {
    expect(withLinksOut("<html><head><title>x</title></head><body><a href='https://x'>x</a></body></html>")).toBe("<html><head><base target=\"_blank\"><title>x</title></head><body><a href='https://x'>x</a></body></html>");
    expect(withLinksOut("<p><a href='https://x'>x</a></p>")).toBe("<base target=\"_blank\"><p><a href='https://x'>x</a></p>");
    expect(withLinksOut("<header>x</header>")).toBe("<base target=\"_blank\"><header>x</header>");
    expect(withLinksOut("<head><base href='https://y/'></head>")).toBe("<head><base href='https://y/'></head>");
  });
});
