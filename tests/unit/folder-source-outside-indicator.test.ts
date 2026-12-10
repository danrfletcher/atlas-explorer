import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AtlasExplorerView } from "../../src/explorer-view";
import { resolveOutsidePath } from "../../src/folder-source-outside";
import { View, ViewNode } from "../../src/types";
import { meta } from "../integration/create-from-meta-fixtures";
import { App } from "obsidian";
import { ViewsManager } from "../../src/views";

import { childrenOf, sourceFieldsOf } from "../../src/hierarchies";
import { ensureSourceFields } from "../../src/hierarchies";
/** Mirrors exactly what `renderNode` computes for the explorer row's dot class (`src/explorer-view.ts`,
 * the `sourceFieldsOf(node).folderSource?.location === "outside"` block) — kept as its own tiny helper here rather than
 * duplicating a full `renderNode` DOM harness, since the dot's entire contract is "this one boolean,
 * recomputed fresh". */
function dotClassFor(outsidePath: string): "green" | "red" {
	return resolveOutsidePath(outsidePath) ? "green" : "red";
}

const proto = AtlasExplorerView.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;

function folderMeta(id: string, folderSource: Partial<ViewNode["folderSource"]> & { location: "inside" | "outside" }, children: ViewNode[] = []): ViewNode {
	const node = meta(id, "Folder");
	node.children = children;
	ensureSourceFields(node, "folder").folderSource = {
		path: "",
		showFiles: true,
		showFolders: true,
		...folderSource,
	};
	return node;
}

describe("G11/F10 — recheck-on-load rule: Outside-Vault's check is unconditional, independent of the refreshOnViewLoad toggle", () => {
	it("an Outside-Vault source is refreshed on view load with no refresh setting at all", () => {
		const outside = folderMeta("outside-off", { location: "outside" });
		const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [outside] };
		const refreshFolderSource = vi.fn();
		const fake = {
			plugin: { viewsManager: { getActiveView: () => view } },
			collectApiSourceNodes: proto.collectApiSourceNodes,
			collectFolderSourceNodes: proto.collectFolderSourceNodes,
			collectCsvSourceNodes: proto.collectCsvSourceNodes,
			collectMarkdownTableSourceNodes: proto.collectMarkdownTableSourceNodes,
			refreshApiSource: vi.fn(),
			refreshFolderSource,
			refreshCsvSource: vi.fn(),
			refreshMarkdownTableSource: vi.fn(),
		};

		proto.refreshApiSourcesOnViewLoad.call(fake);

		expect(refreshFolderSource).toHaveBeenCalledWith(view, outside);
	});

	it("an Inside-Vault source is refreshed on view load with no toggle (PR-1 G4: the toggle is gone)", () => {
		const inside = folderMeta("inside-off", { location: "inside" });
		const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [inside] };
		const refreshFolderSource = vi.fn();
		const fake = {
			plugin: { viewsManager: { getActiveView: () => view } },
			collectApiSourceNodes: proto.collectApiSourceNodes,
			collectFolderSourceNodes: proto.collectFolderSourceNodes,
			collectCsvSourceNodes: proto.collectCsvSourceNodes,
			collectMarkdownTableSourceNodes: proto.collectMarkdownTableSourceNodes,
			refreshApiSource: vi.fn(),
			refreshFolderSource,
			refreshCsvSource: vi.fn(),
			refreshMarkdownTableSource: vi.fn(),
		};

		proto.refreshApiSourcesOnViewLoad.call(fake);

		expect(refreshFolderSource).toHaveBeenCalledWith(view, inside);
	});

	it("an Inside-Vault source is refreshed on view load regardless of any legacy refreshOnViewLoad value", () => {
		const inside = folderMeta("inside-on", { location: "inside", refreshOnViewLoad: true } as never);
		const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [inside] };
		const refreshFolderSource = vi.fn();
		const fake = {
			plugin: { viewsManager: { getActiveView: () => view } },
			collectApiSourceNodes: proto.collectApiSourceNodes,
			collectFolderSourceNodes: proto.collectFolderSourceNodes,
			collectCsvSourceNodes: proto.collectCsvSourceNodes,
			collectMarkdownTableSourceNodes: proto.collectMarkdownTableSourceNodes,
			refreshApiSource: vi.fn(),
			refreshFolderSource,
			refreshCsvSource: vi.fn(),
			refreshMarkdownTableSource: vi.fn(),
		};

		proto.refreshApiSourcesOnViewLoad.call(fake);

		expect(refreshFolderSource).toHaveBeenCalledWith(view, inside);
	});
});

describe("G11/F10 — recheck-on-focus-regain rule", () => {
	it("refreshOutsideFolderSourcesOnFocus refreshes every Outside-Vault source in the active view", () => {
		const outsideA = folderMeta("outside-a", { location: "outside" });
		const outsideB = folderMeta("outside-b", { location: "outside" });
		const inside = folderMeta("inside", { location: "inside" });
		const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [outsideA, inside, outsideB] };
		const refreshFolderSource = vi.fn();
		const fake = {
			plugin: { viewsManager: { getActiveView: () => view }, outsideFolderWatchers: { retry: vi.fn() } },
			collectFolderSourceNodes: proto.collectFolderSourceNodes,
			refreshFolderSource,
		};

		proto.refreshOutsideFolderSourcesOnFocus.call(fake);

		expect(refreshFolderSource).toHaveBeenCalledTimes(2);
		expect(refreshFolderSource).toHaveBeenCalledWith(view, outsideA);
		expect(refreshFolderSource).toHaveBeenCalledWith(view, outsideB);
		expect(refreshFolderSource).not.toHaveBeenCalledWith(view, inside);
	});

	it("onOpen wires the window 'focus' event to refreshOutsideFolderSourcesOnFocus (not any other event)", async () => {
		const registerDomEvent = vi.fn();
		const refreshOutsideFolderSourcesOnFocus = vi.fn();
		const fake = {
			unsubscribers: [],
			plugin: {
				unitIndex: { onChange: vi.fn() },
				viewsManager: { onChange: vi.fn() },
				app: { workspace: { on: vi.fn() } },
			},
			queueRender: vi.fn(),
			updateActiveHighlight: vi.fn(),
			viewLoadTrigger: { activate: () => false, deactivate: vi.fn() },
			leaf: {},
			registerEvent: vi.fn(),
			registerDomEvent,
			refreshApiSourcesOnViewLoad: vi.fn(),
			refreshOutsideFolderSourcesOnFocus,
			render: vi.fn(),
		};

		await proto.onOpen.call(fake);

		const focusCall = registerDomEvent.mock.calls.find((call) => call[0] === window && call[1] === "focus");
		expect(focusCall).toBeTruthy();
		focusCall![2]();
		expect(refreshOutsideFolderSourcesOnFocus).toHaveBeenCalledTimes(1);
	});
});

describe("G11/F10 — no-background-timer rule (indicator-adjacent spot check; full static sweep lives in the F10 fence test)", () => {
	const root = join(__dirname, "../..");
	const read = (rel: string) => readFileSync(join(root, rel), "utf8");
	const TIMER_CONSTRUCT = /\b(setInterval|setTimeout|requestAnimationFrame|requestIdleCallback|FileSystemWatcher|fs\.watch)\b/;

	it("the indicator-rendering code in explorer-view.ts's renderNode has no timer/poll construct", () => {
		const src = read("src/explorer-view.ts");
		const start = src.indexOf('if (sourceFieldsOf(node).folderSource?.location === "outside") {');
		expect(start).toBeGreaterThanOrEqual(0);
		const end = src.indexOf("\n\t\t\t}", start);
		expect(end).toBeGreaterThan(start);
		expect(src.slice(start, end)).not.toMatch(TIMER_CONSTRUCT);
	});

	it("the indicator-rendering code in api-source-modal.ts's renderOutsidePathField has no timer/poll construct", () => {
		const src = read("src/api-source-modal.ts");
		const start = src.indexOf("private renderOutsidePathField(contentEl: HTMLElement): void {");
		expect(start).toBeGreaterThanOrEqual(0);
		const end = src.indexOf("\n\t}", start);
		expect(end).toBeGreaterThan(start);
		expect(src.slice(start, end)).not.toMatch(TIMER_CONSTRUCT);
	});
});

describe("G6/G11 — red/green state-transition rule: the explorer row's dot recomputes fresh against the real filesystem, no cached state", () => {
	let tmpDir: string;

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-outside-indicator-test-"));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	it("a ViewNode carries no cached connection field at all — the dot is never anything but a live recompute", () => {
		const outsideNode = folderMeta("outside-x", { location: "outside" });
		expect(outsideNode).not.toHaveProperty("connectionResolved");
		expect(outsideNode).not.toHaveProperty("isConnected");
		expect(outsideNode).not.toHaveProperty("outsideConnected");
	});

	it("transitions green -> red -> green as the same path is removed and recreated on disk, with no call needed beyond re-checking", () => {
		expect(dotClassFor(tmpDir)).toBe("green");

		fs.rmSync(tmpDir, { recursive: true, force: true });
		expect(dotClassFor(tmpDir)).toBe("red");

		fs.mkdirSync(tmpDir);
		expect(dotClassFor(tmpDir)).toBe("green");
	});

	it("an empty/never-configured path renders red, same as any other unresolved path", () => {
		expect(dotClassFor("")).toBe("red");
	});
});

// PR-1 (E-c, T3): an Outside-Vault source on a unit (not only on an Atlas folder) resolves its path from
// `FolderSourcePathStore`, keyed by the unit's own node id, and its managed rows render and refresh from it.
describe("PR-1 E-c — an Outside-Vault source on a unit resolves its path from FolderSourcePathStore by node id", () => {
	let dir: string;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-unit-outside-"));
		fs.writeFileSync(path.join(dir, "Alpha.md"), "a");
		fs.writeFileSync(path.join(dir, "Beta.md"), "b");
	});
	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	function unitWithOutside(id: string): ViewNode {
		const node: ViewNode = { id, type: "unit", ref: { kind: "file", path: "Linear.md" }, children: [] };
		ensureSourceFields(node, "folder").folderSource = { location: "outside", path: "", showFiles: true, showFolders: false, refreshOnViewLoad: false };
		return node;
	}

	// The `this` the real explorer methods see: a viewsManager whose `getNode` finds nodes in `view`,
	// and a `folderSourcePathStore` standing in for the device-local store under test.
	function bindRef(view: View, store: Record<string, string>, refreshFolderSource = vi.fn()): Record<string, unknown> {
		const nodeIndex = new Map<string, ViewNode>();
		const walk = (ns: ViewNode[]) => ns.forEach((n) => (nodeIndex.set(n.id, n), walk(childrenOf(n))));
		walk(view.root);
		return {
			plugin: {
				viewsManager: { getNode: (_viewId: string, id: string) => nodeIndex.get(id), refreshFolderSource },
				folderSourcePathStore: { get: (id: string) => store[id] ?? "" },
			},
		};
	}

	it("a managed child of a unit owner is shown while the owner's stored path resolves, and hidden while it does not", () => {
		const owner = unitWithOutside("unit-owner");
		const child: ViewNode = { id: "child", type: "unit", ref: { kind: "file", path: "Alpha.md" }, children: [], folderSourceManaged: true, folderSourceOwnerId: owner.id };
		owner.children = [child];
		const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [owner] };

		const resolving = bindRef(view, { "unit-owner": dir });
		expect(proto.isOutsideManagedAndUnresolved.call(resolving, view, child)).toBe(false);

		const unresolving = bindRef(view, { "unit-owner": path.join(dir, "missing") });
		expect(proto.isOutsideManagedAndUnresolved.call(unresolving, view, child)).toBe(true);
	});

	it("refreshing an Outside-Vault unit passes the stored path for its own node id to the view manager", () => {
		const owner = unitWithOutside("unit-owner");
		const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [owner] };
		const refreshFolderSource = vi.fn();
		const ref = bindRef(view, { "unit-owner": dir }, refreshFolderSource);
		proto.refreshFolderSource.call(ref, view, owner);
		expect(refreshFolderSource).toHaveBeenCalledWith(view.id, owner.id, dir);
	});

	it("an Outside-Vault unit with no stored path refreshes with an empty path and leaves its rows unresolved", () => {
		const owner = unitWithOutside("unit-owner");
		const view: View = { id: "v1", name: "Default", inboxMode: "view", root: [owner] };
		const refreshFolderSource = vi.fn();
		const ref = bindRef(view, {}, refreshFolderSource);
		proto.refreshFolderSource.call(ref, view, owner);
		expect(refreshFolderSource).toHaveBeenCalledWith(view.id, owner.id, "");
	});

	it("an Outside-Vault source on a unit builds its managed rows from the stored path, owned by that unit's id, and refreshes them", () => {
		const vm = new ViewsManager(new App() as unknown as App, [], "", () => {});
		const view = vm.getViews()[0];
		vm.placeUnit(view.id, { kind: "file", path: "Linear.md" }, null);
		const unit = vm.getViews()[0].root[0];
		vm.setFolderSource(view.id, unit.id, { location: "outside", path: "", showFiles: true, showFolders: false, refreshOnViewLoad: false });

		vm.refreshFolderSource(view.id, unit.id, dir);

		const managed = childrenOf(vm.getNode(view.id, unit.id)!);
		expect(managed).toHaveLength(2);
		expect(managed.every((c) => c.folderSourceManaged && c.folderSourceOwnerId === unit.id)).toBe(true);
	});
});
