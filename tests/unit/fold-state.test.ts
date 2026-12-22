import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import {
	WindowFoldState,
	collapsibleNodeIds,
	forgetWindowFoldState,
	renameWindowFoldPaths,
	setWindowFoldState,
	sharedFolds,
	windowFoldStateOf,
	windowFolds,
	type SharedFoldSource,
} from "../../src/fold-state";
import { DISK_HIERARCHY_ID, allChildLists } from "../../src/hierarchies";
import type { View, ViewNode } from "../../src/types";
import { ViewsManager, nodeHasApiRows } from "../../src/views";
import { App as MockApp } from "../mocks/obsidian";

// Per-window fold state: the main window keeps the shared folds in data.json; a pop-out Atlas pane keeps its own,
// saved with its view state in workspace.json, so folding in one window never moves another.

const meta = (id: string, children: ViewNode[] = [], extra: Partial<ViewNode> = {}): ViewNode => ({ id, type: "meta", label: id, children, ...extra }) as ViewNode;
const unit = (id: string, path: string, children: ViewNode[] = [], extra: Partial<ViewNode> = {}): ViewNode =>
	({ id, type: "unit", ref: { kind: "folder", path }, children, ...extra }) as ViewNode;

function sampleView(): View {
	return {
		id: "v1",
		name: "Actionable",
		inboxMode: "view",
		root: [
			meta("areas", [meta("learning", [unit("aws", "Areas/AWS")], { collapsed: true }), unit("leaf", "Areas/Leaf")], { collapsed: true }),
			unit("module", "Projects/Atlas", [], { rowState: { [DISK_HIERARCHY_ID]: { "Projects/Atlas/src": { collapsed: true }, "Projects/Atlas/docs": { explicitStatusId: "s" } } } }),
			meta("open", [unit("x", "X")]),
		],
	} as View;
}

function sharedSource(): { source: SharedFoldSource; calls: string[] } {
	const calls: string[] = [];
	const record = (name: string) => vi.fn((...args: unknown[]) => void calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(",")})`));
	const source = {
		viewsManager: {
			getDiskRowState: vi.fn(() => ({ collapsed: true })),
			setNodeCollapsed: record("setNodeCollapsed"),
			setDiskRowCollapsed: record("setDiskRowCollapsed"),
			collapseAll: record("collapseAll"),
		},
		isInboxSourceExpanded: vi.fn(() => true),
		setInboxSourceExpanded: record("setInboxSourceExpanded"),
		isModuleFolderExpanded: vi.fn(() => true),
		setModuleFolderExpanded: record("setModuleFolderExpanded"),
	};
	return { source, calls };
}

describe("WindowFoldState.snapshot — a new pop-out starts as a copy of the main window's folds", () => {
	it("copies every folded View row (nested included), every folded Disk row, and the unfolded Inbox and Module Contents keys", () => {
		const state = WindowFoldState.snapshot([sampleView()], ["notes"], ["Projects/Atlas/src"]);
		expect(state.isNodeCollapsed("v1", "areas")).toBe(true);
		expect(state.isNodeCollapsed("v1", "learning")).toBe(true);
		expect(state.isNodeCollapsed("v1", "open")).toBe(false);
		expect(state.isRowCollapsed("v1", "module", "Projects/Atlas/src")).toBe(true);
		expect(state.isRowCollapsed("v1", "module", "Projects/Atlas/docs")).toBe(false);
		expect(state.isInboxSourceExpanded("notes")).toBe(true);
		expect(state.isInboxSourceExpanded("tephra")).toBe(false);
		expect(state.isModuleFolderExpanded("Projects/Atlas/src")).toBe(true);
	});

	it("is a copy: changing the shared view afterwards does not move it", () => {
		const view = sampleView();
		const inbox = new Set(["notes"]);
		const state = WindowFoldState.snapshot([view], inbox, []);
		view.root[0].collapsed = false;
		view.root[2].collapsed = true;
		inbox.delete("notes");
		expect(state.isNodeCollapsed("v1", "areas")).toBe(true);
		expect(state.isNodeCollapsed("v1", "open")).toBe(false);
		expect(state.isInboxSourceExpanded("notes")).toBe(true);
	});

	it("keeps views apart: the same node id in two views is two folds", () => {
		const other = { ...sampleView(), id: "v2", root: [meta("areas")] } as View;
		const state = WindowFoldState.snapshot([sampleView(), other], [], []);
		expect(state.isNodeCollapsed("v1", "areas")).toBe(true);
		expect(state.isNodeCollapsed("v2", "areas")).toBe(false);
	});
});

describe("WindowFoldState data — what a pop-out saves in workspace.json", () => {
	it("round-trips through toData / fromData, through JSON", () => {
		const state = WindowFoldState.snapshot([sampleView()], ["notes"], ["M/a"]);
		state.setRowCollapsed("v1", "module", "Projects/Atlas/x", true, "h-folder");
		const restored = WindowFoldState.fromData(JSON.parse(JSON.stringify(state.toData())))!;
		expect(restored.toData()).toEqual(state.toData());
		expect(restored.isRowCollapsed("v1", "module", "Projects/Atlas/x", "h-folder")).toBe(true);
		expect(restored.isRowCollapsed("v1", "module", "Projects/Atlas/x")).toBe(false);
	});

	it("stores only what differs from the defaults", () => {
		const data = WindowFoldState.snapshot([sampleView()], [], []).toData();
		expect(data.nodes).toEqual([
			["v1", "areas"],
			["v1", "learning"],
		]);
		expect(data.rows).toEqual([["v1", "module", DISK_HIERARCHY_ID, "Projects/Atlas/src"]]);
	});

	it("rejects anything that isn't saved fold data (a pane saved before per-window folds, a future version), and drops malformed entries", () => {
		for (const bad of [undefined, null, "x", {}, { version: 2, nodes: [] }]) expect(WindowFoldState.fromData(bad)).toBeNull();
		const state = WindowFoldState.fromData({ version: 1, nodes: [["v1", "a"], ["v1"], [1, 2], "x"], rows: [["v", "h", "d", "p"], ["v", "h"]], inboxSources: ["n", 3], moduleFolders: null })!;
		expect(state.toData()).toEqual({ version: 1, nodes: [["v1", "a"]], rows: [["v", "h", "d", "p"]], inboxSources: ["n"], moduleFolders: [] });
	});
});

describe("windowFolds — a pop-out's folds never touch data.json", () => {
	it("reads and writes only its own state; onChange runs once per real change", () => {
		const state = WindowFoldState.snapshot([sampleView()], [], []);
		const onChange = vi.fn();
		const folds = windowFolds(state, onChange, nodeHasApiRows);
		const view = sampleView();
		view.root[0].collapsed = false; // the shared value is ignored
		expect(folds.isNodeCollapsed("v1", view.root[0])).toBe(true);
		folds.setNodeCollapsed("v1", "areas", false);
		folds.setNodeCollapsed("v1", "areas", false);
		expect(folds.isNodeCollapsed("v1", view.root[0])).toBe(false);
		folds.setRowCollapsed("v1", "module", "Projects/Atlas/src", false);
		folds.setInboxSourceExpanded("notes", true);
		folds.setModuleFolderExpanded("M/a", true);
		expect(onChange).toHaveBeenCalledTimes(4);
		expect(folds.isInboxSourceExpanded("notes")).toBe(true);
		expect(folds.isModuleFolderExpanded("M/a")).toBe(true);
		expect(folds.isRowCollapsed("v1", "module", "Projects/Atlas/src")).toBe(false);
	});

	it("Collapse all folds exactly the rows ViewsManager.collapseAll folds", () => {
		const shared = sampleView();
		const vm = new ViewsManager(new MockApp() as unknown as App, [shared], "v1", () => {});
		vm.collapseAll("v1");
		const folded: string[] = [];
		const walk = (nodes: ViewNode[]) => nodes.forEach((n) => {
			if (n.collapsed) folded.push(n.id);
			allChildLists(n).forEach(walk);
		});
		walk(vm.getView("v1")!.root);

		const state = new WindowFoldState();
		windowFolds(state, () => {}, nodeHasApiRows).collapseAll(sampleView());
		expect(state.toData().nodes.map(([, id]) => id).sort()).toEqual(folded.sort());
		expect(collapsibleNodeIds(sampleView(), nodeHasApiRows).sort()).toEqual(folded.sort());
	});
});

describe("sharedFolds — the main window keeps data.json exactly as before", () => {
	it("reads node.collapsed and the ViewsManager/plugin stores, and writes through the same calls", () => {
		const { source, calls } = sharedSource();
		const folds = sharedFolds(source);
		expect(folds.isNodeCollapsed("v1", meta("a", [], { collapsed: true }))).toBe(true);
		expect(folds.isNodeCollapsed("v1", meta("a"))).toBe(false);
		expect(folds.isRowCollapsed("v1", "m", "p", "h")).toBe(true);
		expect(source.viewsManager.getDiskRowState).toHaveBeenCalledWith("v1", "m", "p", "h");
		folds.setNodeCollapsed("v1", "a", true);
		folds.setRowCollapsed("v1", "m", "p", false, "h");
		folds.collapseAll(sampleView());
		folds.setInboxSourceExpanded("notes", true);
		folds.setModuleFolderExpanded("M/a", false);
		expect(calls).toEqual([
			'setNodeCollapsed("v1","a",true)',
			'setDiskRowCollapsed("v1","m","p",false,"h")',
			'collapseAll("v1")',
			'setInboxSourceExpanded("notes",true)',
			'setModuleFolderExpanded("M/a",false)',
		]);
	});
});

describe("renames — a pop-out's folds follow them like the shared ones", () => {
	it("renamePath moves Disk/Folder rows and Module Contents folders by prefix, not lookalikes", () => {
		const state = new WindowFoldState();
		state.setRowCollapsed("v1", "m", "Areas/Old/sub", true);
		state.setRowCollapsed("v1", "m", "Areas/Older", true);
		state.setModuleFolderExpanded("Areas/Old", true);
		expect(state.renamePath("Areas/Old", "Areas/New")).toBe(true);
		expect(state.isRowCollapsed("v1", "m", "Areas/New/sub")).toBe(true);
		expect(state.isRowCollapsed("v1", "m", "Areas/Older")).toBe(true);
		expect(state.isModuleFolderExpanded("Areas/New")).toBe(true);
		expect(state.renamePath("Nope", "Other")).toBe(false);
	});

	it("renameInboxSource moves the source's fold key", () => {
		const state = new WindowFoldState();
		state.setInboxSourceExpanded("whoop", true);
		expect(state.renameInboxSource("whoop", "oura")).toBe(true);
		expect(state.isInboxSourceExpanded("oura")).toBe(true);
		expect(state.renameInboxSource("whoop", "x")).toBe(false);
	});

	it("renameWindowFoldPaths reaches every open pane's state, and not a closed one's", () => {
		const open = {};
		const closed = {};
		const a = new WindowFoldState();
		const b = new WindowFoldState();
		a.setModuleFolderExpanded("R/Old", true);
		b.setModuleFolderExpanded("R/Old", true);
		setWindowFoldState(open, a);
		setWindowFoldState(closed, b);
		forgetWindowFoldState(closed);
		expect(windowFoldStateOf(closed)).toBeUndefined();
		expect(renameWindowFoldPaths("R/Old", "R/New")).toBe(true);
		expect(a.isModuleFolderExpanded("R/New")).toBe(true);
		expect(b.isModuleFolderExpanded("R/Old")).toBe(true);
		forgetWindowFoldState(open);
	});
});

// The explorer pane itself: which store it picks, and what it saves with its view state.
type Pane = {
	plugin: unknown;
	containerEl: HTMLElement;
	app: { workspace: { requestSaveLayout: ReturnType<typeof vi.fn> } };
	queueRender: ReturnType<typeof vi.fn>;
	filterText: string;
	preFilterCollapsedState: Map<string, boolean | undefined> | null;
	getState(): Record<string, unknown>;
	setState(state: unknown, result: unknown): Promise<void>;
	computeEffectiveCollapsed(node: ViewNode, view: View): Promise<boolean>;
	restoreFoldStateAfterFilterClear(): void;
	onClose(): Promise<void>;
};

function pane(where: "main" | "popout"): { pane: Pane; vm: ViewsManager; persist: ReturnType<typeof vi.fn>; view: View } {
	const view = sampleView();
	const persist = vi.fn();
	const vm = new ViewsManager(new MockApp() as unknown as App, [view], "v1", persist);
	const doc = where === "main" ? document : document.implementation.createHTMLDocument("popout");
	const p = Object.create(AtlasExplorerView.prototype) as Pane;
	Object.assign(p, {
		plugin: { viewsManager: vm, sharedFoldSnapshot: () => ({ inboxSources: ["notes"], moduleFolders: [] }) },
		containerEl: doc.createElement("div"),
		app: { workspace: { requestSaveLayout: vi.fn() } },
		queueRender: vi.fn(),
		subtreeHasMatch: vi.fn(async () => true),
		apiItemsMatchFilter: vi.fn(() => false),
		filterText: "",
		preFilterCollapsedState: null,
	});
	return { pane: p, vm, persist, view: vm.getView("v1")! };
}

describe("AtlasExplorerView — main window shared, pop-out its own", () => {
	it("a main-window pane saves nothing extra in its view state and reads the shared fold", async () => {
		const { pane: p, view } = pane("main");
		expect(await p.computeEffectiveCollapsed(view.root[0], view)).toBe(true);
		view.root[0].collapsed = false;
		expect(await p.computeEffectiveCollapsed(view.root[0], view)).toBe(false);
		expect(p.getState()).toEqual({});
	});

	it("a pop-out pane starts from the shared folds, then folds on its own: data.json is never written", async () => {
		const { pane: p, view, persist } = pane("popout");
		expect(await p.computeEffectiveCollapsed(view.root[0], view)).toBe(true);
		view.root[0].collapsed = false; // the main window unfolds it
		expect(await p.computeEffectiveCollapsed(view.root[0], view)).toBe(true);
		windowFoldStateOf(p)!.setNodeCollapsed("v1", "open", true);
		expect(await p.computeEffectiveCollapsed(view.root[2], view)).toBe(true);
		expect(view.root[2].collapsed).toBeUndefined();
		expect(persist).not.toHaveBeenCalled();
		const saved = p.getState().windowFolds as { nodes: string[][] };
		expect(saved.nodes).toEqual(expect.arrayContaining([["v1", "areas"], ["v1", "open"]]));
		await p.onClose().catch(() => {});
	});

	it("putting folds back after a filter clears writes the pop-out's own state, not data.json, and saves the layout", async () => {
		const { pane: p, view, persist } = pane("popout");
		p.filterText = "aws";
		await p.computeEffectiveCollapsed(view.root[0], view);
		p.filterText = "";
		windowFoldStateOf(p)!.setNodeCollapsed("v1", "areas", false); // as if the reveal had unfolded it
		p.restoreFoldStateAfterFilterClear();
		expect(windowFoldStateOf(p)!.isNodeCollapsed("v1", "areas")).toBe(true);
		expect(persist).not.toHaveBeenCalled();
		expect(p.app.workspace.requestSaveLayout).toHaveBeenCalled();
		expect(p.queueRender).toHaveBeenCalled();
	});

	it("setState restores a pop-out's saved folds over the first-draw copy and repaints", async () => {
		const { pane: p, view } = pane("popout");
		await p.computeEffectiveCollapsed(view.root[0], view); // first draw: a copy of the shared folds
		const saved = new WindowFoldState();
		saved.setNodeCollapsed("v1", "open", true);
		await p.setState({ windowFolds: saved.toData() }, {});
		expect(await p.computeEffectiveCollapsed(view.root[0], view)).toBe(false);
		expect(await p.computeEffectiveCollapsed(view.root[2], view)).toBe(true);
		expect(p.queueRender).toHaveBeenCalled();
	});

	it("setState without saved folds (a new pane, or one from before this change) leaves the pane as it was", async () => {
		const { pane: p } = pane("popout");
		await p.setState({}, {});
		expect(windowFoldStateOf(p)).toBeUndefined();
		expect(p.queueRender).not.toHaveBeenCalled();
	});
});

describe("guard — every fold in the explorer goes through foldsOf", () => {
	it("explorer-view.ts reads no .collapsed and calls no shared fold store directly", () => {
		const src = readFileSync(resolve(process.cwd(), "src/explorer-view.ts"), "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
		const banned = [
			/\bnode\.collapsed\b/,
			/\.collapsed\s*===/,
			/getDiskRowState\([^)]*\)\?\.collapsed/,
			/viewsManager\.setNodeCollapsed\(/,
			/\bvm\.setDiskRowCollapsed\(|viewsManager\.setDiskRowCollapsed\(/,
			/viewsManager\.collapseAll\(/,
			/plugin\.(is|set)InboxSourceExpanded\(/,
			/plugin\.(is|set)ModuleFolderExpanded\(/,
		];
		for (const pattern of banned) expect(src, String(pattern)).not.toMatch(pattern);
	});
});
