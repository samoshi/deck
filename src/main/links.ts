// Every link the person clicks opens in their default browser, never inside
// deck: a link in the canvas, in a page an agent posted (an html tab runs in
// a sandboxed frame), anywhere. Deck never picks a browser; the system (or a
// router like Finicky) does. Only web and mail links leave deck; anything
// else (file:, javascript:, custom schemes) is refused.

const EXTERNAL = /^(https?:|mailto:)/i;

/** What to do with a window.open or a navigation to `url`: hand it to the
 *  browser, let it through (deck's own pages, a frame's first srcdoc), or drop it. */
export function linkAction(url: string, { mainFrame, appUrl }: { mainFrame: boolean; appUrl: string }): "external" | "allow" | "block" {
  if (mainFrame && url.startsWith(appUrl)) return "allow";
  if (EXTERNAL.test(url)) return "external";
  if (!mainFrame && /^(about:(blank|srcdoc)|data:)/i.test(url)) return "allow";
  return "block";
}

interface Contents {
  setWindowOpenHandler(handler: (details: { url: string }) => { action: "deny" }): void;
  on(event: "will-frame-navigate", listener: (event: { url: string; isMainFrame: boolean; preventDefault(): void }) => void): unknown;
}

/** Sends this web contents' popups and off-deck navigations to the browser. */
export function guardLinks(contents: Contents, appUrl: () => string, openExternal: (url: string) => unknown): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (linkAction(url, { mainFrame: false, appUrl: appUrl() }) === "external") void openExternal(url);
    return { action: "deny" };
  });
  contents.on("will-frame-navigate", (event) => {
    const action = linkAction(event.url, { mainFrame: event.isMainFrame, appUrl: appUrl() });
    if (action === "allow") return;
    event.preventDefault();
    if (action === "external") void openExternal(event.url);
  });
}
