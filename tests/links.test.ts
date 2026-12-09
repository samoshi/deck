import { describe, expect, it } from "vitest";
import { guardLinks, linkAction } from "../src/main/links.js";
import { withLinksOut } from "../src/shared/pageLinks.js";

const JIRA = "https://anva.atlassian.net/browse/FNLF-1234";
const GITHUB = "https://github.com/fishuke/deck/pull/21";

function fakeContents() {
  let open: (details: { url: string }) => { action: string } = () => ({ action: "allow" });
  let navigate: (event: { url: string; isMainFrame: boolean; preventDefault(): void }) => void = () => {};
  return {
    contents: {
      setWindowOpenHandler: (handler: typeof open) => { open = handler; },
      on: (_event: string, listener: typeof navigate) => { navigate = listener; },
    },
    popup: (url: string) => open({ url }),
    navigate: (url: string, isMainFrame: boolean) => { let prevented = false; navigate({ url, isMainFrame, preventDefault: () => { prevented = true; } }); return prevented; },
  };
}

describe("links", () => {
  it("sends web and mail links to the browser, keeps deck's own pages, and drops the rest", () => {
    const app = { appUrl: "http://localhost:5173" };
    expect(linkAction(JIRA, { mainFrame: false, ...app })).toBe("external");
    expect(linkAction("mailto:a@b.c", { mainFrame: false, ...app })).toBe("external");
    expect(linkAction("http://localhost:5173/#/board", { mainFrame: true, ...app })).toBe("allow");
    expect(linkAction(GITHUB, { mainFrame: true, ...app })).toBe("external");
    expect(linkAction("about:srcdoc", { mainFrame: false, ...app })).toBe("allow");
    expect(linkAction("file:///etc/passwd", { mainFrame: false, ...app })).toBe("block");
    expect(linkAction("javascript:alert(1)", { mainFrame: false, ...app })).toBe("block");
    expect(linkAction("vscode://open", { mainFrame: true, ...app })).toBe("block");
  });

  it("opens popups and frame navigations in the browser, never in deck", () => {
    const opened: string[] = [];
    const fake = fakeContents();
    guardLinks(fake.contents as never, () => "file://", (url) => opened.push(url));
    expect(fake.popup(JIRA)).toEqual({ action: "deny" });
    expect(fake.popup("file:///tmp/x")).toEqual({ action: "deny" });
    // A link clicked inside an html tab navigates its sandboxed frame.
    expect(fake.navigate(GITHUB, false)).toBe(true);
    expect(fake.navigate("about:srcdoc", false)).toBe(false);
    expect(fake.navigate("file:///Applications/Deck.app/index.html", true)).toBe(false);
    expect(opened).toEqual([JIRA, GITHUB]);
  });

  it("makes a posted page's plain links open a new window", () => {
    expect(withLinksOut("<html><head><title>x</title></head><body><a href='https://x'>x</a></body></html>")).toBe("<html><head><base target=\"_blank\"><title>x</title></head><body><a href='https://x'>x</a></body></html>");
    expect(withLinksOut("<p><a href='https://x'>x</a></p>")).toBe("<base target=\"_blank\"><p><a href='https://x'>x</a></p>");
    expect(withLinksOut("<header>x</header>")).toBe("<base target=\"_blank\"><header>x</header>");
    expect(withLinksOut("<head><base href='https://y/'></head>")).toBe("<head><base href='https://y/'></head>");
  });
});
