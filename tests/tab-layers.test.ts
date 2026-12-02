import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ stored: {} as Record<string, unknown> }));
vi.mock("../src/main/db.js", () => ({
  kvGet: () => state.stored,
  kvSet: (_key: string, value: unknown) => (state.stored = value as Record<string, unknown>),
}));

const { getSettings, updateSettings } = await import("../src/main/settings.js");
const { flattenGroups, groupNamed, layerOf, pruneGroups, splitPlacement } = await import("../src/shared/settings.js");

describe("layer migration", () => {
  it("gives a workspace saved before layers the one default layer", () => {
    state.stored = { theme: "light" };
    const settings = getSettings();
    expect(settings.layers).toEqual([{ id: "main", name: "Main" }]);
    expect(settings.activeLayer).toBe("main");
    expect(settings.groups).toEqual([]);
  });

  it("falls back to the first layer when the active one was deleted", () => {
    state.stored = { workspaces: [{ id: "default", name: "Default", layers: [{ id: "work", name: "Work" }], activeLayer: "gone" }] };
    expect(getSettings().activeLayer).toBe("work");
  });

  it("drops a group whose layer is gone", () => {
    state.stored = { workspaces: [{
      id: "default", name: "Default",
      layers: [{ id: "work", name: "Work" }],
      groups: [{ id: "a", layer: "work", name: "Repos" }, { id: "b", layer: "gone", name: "Orphan" }],
    }] };
    expect(getSettings().groups.map((group) => group.id)).toEqual(["a"]);
  });

  it("un-nests a stored subgroup whose parent is gone with its layer", () => {
    state.stored = { workspaces: [{
      id: "default", name: "Default",
      layers: [{ id: "work", name: "Work" }],
      groups: [{ id: "child", layer: "work", parent: "orphaned", name: "Split" }, { id: "orphaned", layer: "gone", name: "Elsewhere" }],
    }] };
    expect(getSettings().groups).toEqual([{ id: "child", layer: "work", parent: undefined, name: "Split" }]);
  });

  it("gives a workspace saved before panes were stored an empty layout list", () => {
    state.stored = { theme: "light" };
    expect(getSettings().paneLayouts).toEqual([]);
  });

  // Terminals are listed per workspace, so a layout shared across them would
  // be pruned away by whichever workspace happens to be on screen.
  it("keeps each workspace's pane layouts to itself", () => {
    const split = { direction: "row" as const, ratio: 0.5, first: { termId: "a" }, second: { termId: "b" } };
    state.stored = {
      activeWorkspace: "one",
      workspaces: [{ id: "one", name: "One" }, { id: "two", name: "Two", paneLayouts: [{ termId: "z" }] }],
    };
    updateSettings({ paneLayouts: [split] });
    const saved = getSettings().workspaces;
    expect(saved.find((workspace) => workspace.id === "one")?.paneLayouts).toEqual([split]);
    expect(saved.find((workspace) => workspace.id === "two")?.paneLayouts).toEqual([{ termId: "z" }]);
  });

  it("keeps each workspace's layers to itself", () => {
    state.stored = {
      activeWorkspace: "one",
      workspaces: [
        { id: "one", name: "One", layers: [{ id: "l1", name: "Work" }], activeLayer: "l1" },
        { id: "two", name: "Two", layers: [{ id: "l2", name: "Personal" }], activeLayer: "l2" },
      ],
    };
    updateSettings({ layers: [{ id: "l1", name: "Renamed" }] });
    const saved = getSettings().workspaces;
    expect(saved.find((workspace) => workspace.id === "one")?.layers[0].name).toBe("Renamed");
    expect(saved.find((workspace) => workspace.id === "two")?.layers[0].name).toBe("Personal");
  });
});

describe("layerOf", () => {
  const layers = [{ id: "work" }, { id: "personal" }];

  it("keeps a terminal in the layer it was stamped with", () => {
    expect(layerOf("personal", layers)).toBe("personal");
  });

  it("puts an unstamped terminal in the first layer", () => {
    expect(layerOf(undefined, layers)).toBe("work");
  });

  it("puts a terminal of a deleted layer in the first layer", () => {
    expect(layerOf("gone", layers)).toBe("work");
  });
});

const { restoredTabs, pausedTab } = await import("../src/renderer/src/lib/restore.js");

const remembered = (id: string, layer: string, extra: Record<string, unknown> = {}) =>
  ({ id, layer, title: id, ...extra });

describe("restoring tabs after a quit", () => {
  it("brings back a remembered tab as paused, in its layer and group", () => {
    const [tab] = restoredTabs([], [remembered("t1", "work", { group: "repos", cwd: "/src/deck", agent: "claude", sessionId: "claude:abc" })]);
    expect(tab.paused).toBe(true);
    expect(tab.layerId).toBe("work");
    expect(tab.groupId).toBe("repos");
    expect(tab.sessionId).toBe("claude:abc");
  });

  it("keeps a terminal that is still running over the remembered copy", () => {
    const live = [{ termId: "t1", title: "shell", cwd: "/src/deck" }];
    const tabs = restoredTabs(live, [remembered("t1", "work")]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0].paused).toBeUndefined();
  });

  it("holds the order deck last had, running and paused alike", () => {
    const live = [{ termId: "t2", title: "shell" }];
    const tabs = restoredTabs(live, [remembered("t1", "work"), remembered("t2", "work"), remembered("t3", "work")]);
    expect(tabs.map((tab) => tab.termId)).toEqual(["t1", "t2", "t3"]);
    expect(tabs.map((tab) => Boolean(tab.paused))).toEqual([true, false, true]);
  });

  it("appends a terminal that outlived the window without being remembered", () => {
    const tabs = restoredTabs([{ termId: "new", title: "shell" }], [remembered("t1", "work")]);
    expect(tabs.map((tab) => tab.termId)).toEqual(["t1", "new"]);
  });

  it("carries a typed name onto the paused row", () => {
    expect(pausedTab(remembered("t1", "work", { customTitle: "deploy" })).customTitle).toBe("deploy");
  });
});

describe("nested groups", () => {
  const group = (id: string, over: Record<string, unknown> = {}) => ({ id, layer: "work", name: id, ...over });

  it("keeps a subgroup whose parent is a top-level group of the same layer", () => {
    const groups = [group("repos"), group("split", { parent: "repos" })];
    expect(flattenGroups(groups).map((g) => g.parent)).toEqual([undefined, "repos"]);
  });

  it("un-nests a subgroup of a subgroup, so nesting stops at two levels", () => {
    const groups = [group("repos"), group("split", { parent: "repos" }), group("deeper", { parent: "split" })];
    expect(flattenGroups(groups).map((g) => g.parent)).toEqual([undefined, "repos", undefined]);
  });

  it("un-nests a subgroup whose parent sits in another layer", () => {
    const groups = [group("elsewhere", { layer: "personal" }), group("split", { parent: "elsewhere" })];
    expect(flattenGroups(groups)[1].parent).toBeUndefined();
  });
});

describe("where a split's new tab lands", () => {
  it("starts a top-level group around a split of an ungrouped tab", () => {
    expect(splitPlacement(undefined)).toEqual({ parent: undefined });
  });

  it("nests a group inside the source's when that one is top-level", () => {
    expect(splitPlacement({ id: "repos", layer: "work", name: "Repos" })).toEqual({ parent: "repos" });
  });

  it("joins the source's subgroup rather than refusing a deeper split", () => {
    expect(splitPlacement({ id: "split", layer: "work", parent: "repos", name: "Split" })).toEqual({ join: "split" });
  });
});

describe("groups that run out of tabs", () => {
  const repos = { id: "repos", layer: "work", name: "Repos" };
  const split = { id: "split", layer: "work", parent: "repos", name: "Split" };

  it("keeps a group holding two tabs", () => {
    expect(pruneGroups([repos], [{ id: "a", group: "repos" }, { id: "b", group: "repos" }])).toEqual({ groups: [repos], moves: [] });
  });

  it("dissolves a group down to one tab and ungroups that tab", () => {
    expect(pruneGroups([repos], [{ id: "a", group: "repos" }, { id: "b" }])).toEqual({ groups: [], moves: [{ id: "a", group: null }] });
  });

  it("keeps a kept group down to one tab and drops it only when empty", () => {
    const manager = { id: "m", layer: "main", name: "Manager", keep: true };
    expect(pruneGroups([manager], [{ id: "a", group: "m" }])).toEqual({ groups: [manager], moves: [] });
    expect(pruneGroups([manager], [{ id: "a" }])).toEqual({ groups: [], moves: [] });
  });

  it("never prunes the user's own group, even empty", () => {
    const mine = { id: "me", layer: "main", name: "Mine", keep: true, own: true };
    expect(pruneGroups([mine], [{ id: "a" }])).toEqual({ groups: [mine], moves: [] });
  });

  it("finds a group by name in its layer, ignoring case, or makes a kept one", () => {
    const work = { id: "w", layer: "main", name: "Manager" };
    const other = { id: "o", layer: "side", name: "Manager", keep: true };
    expect(groupNamed([work, other], "main", " manager ", () => "new").group).toEqual({ ...work, keep: true });
    const made = groupNamed([work], "side", "Manager", () => "new");
    expect(made.group).toEqual({ id: "new", layer: "side", name: "Manager", keep: true });
    expect(made.groups).toEqual([work, made.group]);
  });

  it("drops a group with no tabs left", () => {
    expect(pruneGroups([repos], [{ id: "b" }])).toEqual({ groups: [], moves: [] });
  });

  it("hands a split's last tab up to the group it was split from", () => {
    const members = [{ id: "a", group: "repos" }, { id: "b", group: "repos" }, { id: "c", group: "split" }];
    expect(pruneGroups([repos, split], members)).toEqual({ groups: [repos], moves: [{ id: "c", group: "repos" }] });
  });

  it("lets a lone subgroup take its parent's place", () => {
    const members = [{ id: "c", group: "split" }, { id: "d", group: "split" }];
    expect(pruneGroups([repos, split], members)).toEqual({ groups: [{ ...split, parent: undefined }], moves: [] });
  });

  it("folds a one-tab subgroup into its parent, which then holds both tabs", () => {
    const members = [{ id: "a", group: "repos" }, { id: "c", group: "split" }];
    expect(pruneGroups([repos, split], members)).toEqual({ groups: [repos], moves: [{ id: "c", group: "repos" }] });
  });

  it("dissolves a parent left with one tab once its emptied subgroup goes", () => {
    const members = [{ id: "a", group: "repos" }, { id: "b" }];
    expect(pruneGroups([repos, split], members)).toEqual({ groups: [], moves: [{ id: "a", group: null }] });
  });
});
