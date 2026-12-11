/** PR-6 of "Hierarchies per item" (G9, E9): nothing is dropped into a shown Disk hierarchy or a sourced hierarchy,
 * and its rows cannot be dragged out of it. Drives the real `makeDropZone` / `handleDrop` / `buildNodeDragPayload`
 * through a real `ViewsManager`; the only fake is the explorer's `this` (`makeDropFake`). */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { Notice } from "obsidian";
import { canAddUnder } from "../../src/add-under";
import { AtlasExplorerView } from "../../src/explorer-view";
import { DISK_HIERARCHY_ID, readOnlyDropNoticeText, readOnlyListHolding, readOnlyShownHierarchy } from "../../src/hierarchies";
import { isSourceManagedNodeId, readOnlyDropTarget } from "../../src/read-only-drops";
import type { Hierarchy, UnitRef, ViewNode } from "../../src/types";
import { ViewsManager } from "../../src/views";
import { App as MockApp } from "../mocks/obsidian";
import { dragOverAt, makeDropFake, makeRow, node } from "./explorer-view-drop-helpers";

const MODULE: UnitRef = { kind: "folder", path: "FDE Play" };
const file = (path: string): UnitRef => ({ kind: "file", path });

interface Setup {
	vm: ViewsManager;
	fake: ReturnType<typeof makeDropFake>;
	moduleNode: ViewNode;
	saves: ReturnType<typeof vi.fn>;
	snapshot: () => string;
}

/** A view `v1` holding the module `FDE Play` (Disk shown) next to `Weekly Review` and `Boat`, plus a second view
 * `v2` holding `Other`. */
function setup(): Setup {
	const app = new MockApp() as unknown as App;
	const vm = new ViewsManager(
		app,
		[
			{ id: "v1", name: "Default", inboxMode: "view", root: [] },
			{ id: "v2", name: "Second", inboxMode: "view", root: [node("other", "Other.md")] },
		],
		"v1",
		() => {}
	);
	const moduleNode = vm.placeUnit("v1", MODULE, null)!;
	vm.placeUnit("v1", file("Weekly Review.md"), null);
	vm.placeUnit("v1", file("Boat.md"), null);
	vm.createHierarchy("v1", moduleNode.id, "Plan", "meta");
	vm.switchHierarchy("v1", moduleNode.id, DISK_HIERARCHY_ID);
	const saves = vi.fn();
	vm.onChange(saves);
	const fake = makeDropFake(vm);
	return { vm, fake, moduleNode, saves, snapshot: () => JSON.stringify(vm.getViews()) };
}

function mountZone(fake: ReturnType<typeof makeDropFake>, nodeId: string, viewId = "v1") {
	const container = document.createElement("div");
	const row = makeRow();
	container.appendChild(row);
	fake.makeDropZone(row, { kind: "node", nodeId, viewId }, true);
	return { container, row };
}
const drop = (row: HTMLElement) => row.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));

afterEach(() => Notice.reset());

describe("G9/E9 — a drop onto a row showing Disk is refused with a Notice naming Disk", () => {
	const payloads: Array<[string, (s: Setup) => unknown]> = [
		["a single inbox unit", () => ({ kind: "inbox", refs: [file("Inbox One.md")] })],
		["a multi-select of inbox units", () => ({ kind: "inbox", refs: [file("Inbox One.md"), file("Inbox Two.md")] })],
		["a placed unit", (s) => ({ kind: "node", nodeIds: [s.vm.getViews()[0].root[1].id], viewId: "v1" })],
		["a multi-select of placed nodes", (s) => ({ kind: "node", nodeIds: [s.vm.getViews()[0].root[1].id, s.vm.getViews()[0].root[2].id], viewId: "v1" })],
		["a meta node", (s) => ({ kind: "node", nodeIds: [s.vm.addMetaFolder("v1", null, "Plans")!.id], viewId: "v1" })],
		["a node dragged from another view", () => ({ kind: "node", nodeIds: ["other"], viewId: "v2" })],
		["an item dragged out of Module contents", () => ({ kind: "module-item", ref: file("FDE Play/Reps/x.md") })],
	];

	for (const [label, make] of payloads) {
		it(`${label}: nothing moves, nothing is saved, one Notice`, () => {
			const s = setup();
			s.fake.dragPayload = make(s);
			const before = s.snapshot();
			s.saves.mockClear();
			Notice.reset();

			const { row, container } = mountZone(s.fake, s.moduleNode.id);
			dragOverAt(row, 50); // the nest zone
			expect(container.querySelectorAll(".atlas-drop-indicator")).toHaveLength(0);
			expect(row.classList.contains("atlas-drop-target")).toBe(false); // no drop highlight on a refusing row
			drop(row);

			expect(Notice.instances).toHaveLength(1);
			expect(Notice.instances[0].message).toBe(readOnlyDropNoticeText({ type: "disk", name: "Disk" }));
			expect(Notice.instances[0].message).toContain("Disk");
			expect(s.snapshot()).toBe(before);
			expect(s.saves).not.toHaveBeenCalled();
			expect(s.fake.queueRender).not.toHaveBeenCalled();
			expect(s.fake.dragPayload).toBeNull();
		});
	}

	it("the same drop once the row shows Meta nests as before (control: the rig can tell them apart)", () => {
		const s = setup();
		const meta = s.vm.getHierarchyEntries("v1", s.moduleNode.id).find((e) => e.type === "meta")!;
		s.vm.switchHierarchy("v1", s.moduleNode.id, meta.id);
		const boat = s.vm.getViews()[0].root[2];
		s.fake.dragPayload = { kind: "node", nodeIds: [boat.id], viewId: "v1" };
		Notice.reset();
		const { row } = mountZone(s.fake, s.moduleNode.id);
		dragOverAt(row, 50);
		drop(row);
		expect(Notice.instances).toHaveLength(0);
		expect(s.vm.getNode("v1", s.moduleNode.id)!.hierarchies!.find((h) => h.type === "meta")!.children.map((c) => c.id)).toEqual([boat.id]);
	});

	it("a top-edge drop on the module row itself still lands in the list that holds the row (that list is Meta)", () => {
		const s = setup();
		const boat = s.vm.getViews()[0].root[2];
		s.fake.dragPayload = { kind: "node", nodeIds: [boat.id], viewId: "v1" };
		Notice.reset();
		const { row } = mountZone(s.fake, s.moduleNode.id);
		dragOverAt(row, 5);
		drop(row);
		expect(Notice.instances).toHaveLength(0);
		expect(s.vm.getViews()[0].root.map((n) => n.id)).toEqual([boat.id, s.moduleNode.id, s.vm.getViews()[0].root[2].id]);
	});
});

describe("G9/E9 — a drop onto or beside a row of a sourced hierarchy is refused with a Notice naming it", () => {
	function sourced(): { vm: ViewsManager; fake: ReturnType<typeof makeDropFake>; before: () => string } {
		const sourceChild = { ...node("sc", "Projects/a.md"), folderSourceManaged: true, folderSourceOwnerId: "owner" } as ViewNode;
		const mine = node("mine", "Mine.md");
		const loose = node("loose", "Loose.md");
		const folderHierarchy: Hierarchy = {
			id: "hf",
			name: "Folder",
			type: "folder",
			children: [sourceChild],
			folderSource: { location: "inside", path: "Projects", showFiles: true, showFolders: true },
		} as Hierarchy;
		const metaHierarchy: Hierarchy = { id: "hm", name: "Meta", type: "meta", children: [mine] };
		const owner: ViewNode = { id: "owner", type: "meta", label: "Projects", children: [], hierarchies: [metaHierarchy, folderHierarchy], shownHierarchyId: "hf" };
		const app = new MockApp() as unknown as App;
		const vm = new ViewsManager(app, [{ id: "v1", name: "Default", inboxMode: "view", root: [owner, loose] }], "v1", () => {});
		return { vm, fake: makeDropFake(vm), before: () => JSON.stringify(vm.getViews()) };
	}

	it("a nest drop onto the row that SHOWS the sourced hierarchy is refused, naming it", () => {
		const { vm, fake, before } = sourced();
		fake.dragPayload = { kind: "node", nodeIds: ["loose"], viewId: "v1" };
		const snap = before();
		Notice.reset();
		const { row } = mountZone(fake, "owner");
		dragOverAt(row, 50);
		drop(row);
		expect(Notice.instances).toHaveLength(1);
		expect(Notice.instances[0].message).toContain("Folder is filled by its data source");
		expect(before()).toBe(snap);
		expect(vm.getViews()[0].root.map((n) => n.id)).toEqual(["owner", "loose"]);
	});

	it("an edge drop beside a row inside the sourced list is refused on each edge", () => {
		for (const y of [5, 95]) {
			const { fake, before } = sourced();
			fake.dragPayload = { kind: "node", nodeIds: ["loose"], viewId: "v1" };
			const snap = before();
			Notice.reset();
			const { row, container } = mountZone(fake, "sc");
			dragOverAt(row, y);
			expect(container.querySelectorAll(".atlas-drop-indicator")).toHaveLength(0);
			drop(row);
			expect(Notice.instances).toHaveLength(1);
			expect(Notice.instances[0].message).toContain("Folder");
			expect(before()).toBe(snap);
		}
	});

	it("an inbox unit dropped beside a sourced row is refused too", () => {
		const { fake, before } = sourced();
		fake.dragPayload = { kind: "inbox", refs: [file("Inbox One.md")] };
		const snap = before();
		Notice.reset();
		const { row } = mountZone(fake, "sc");
		dragOverAt(row, 5);
		drop(row);
		expect(Notice.instances).toHaveLength(1);
		expect(before()).toBe(snap);
	});

	it("a drop onto a row showing its own Meta is not refused, even when that row sits inside a sourced list's owner", () => {
		const { vm, fake } = sourced();
		const metaOwner = vm.getNode("v1", "owner")!;
		vm.switchHierarchy("v1", metaOwner.id, "hm");
		fake.dragPayload = { kind: "node", nodeIds: ["loose"], viewId: "v1" };
		Notice.reset();
		const { row } = mountZone(fake, "owner");
		dragOverAt(row, 50);
		drop(row);
		expect(Notice.instances).toHaveLength(0);
		expect(vm.getNode("v1", "owner")!.hierarchies!.find((h) => h.id === "hm")!.children.map((c) => c.id)).toEqual(["mine", "loose"]);
	});

	it("a row of a data source stored by an API, CSV or Markdown Table hierarchy names that hierarchy", () => {
		for (const [field, name] of [
			["apiSource", "API"],
			["csvSource", "CSV"],
			["markdownTableSource", "Markdown Table"],
		] as const) {
			const legacy = { id: "src", type: "meta", label: "Src", children: [], [field]: { url: "x" } } as unknown as ViewNode;
			expect(readOnlyShownHierarchy(legacy)).toEqual({ type: field === "apiSource" ? "api" : field === "csvSource" ? "csv" : "markdown-table", name });
		}
	});
});

describe("readOnlyDropTarget — the one place the rule is read", () => {
	it("is null for a plain Meta row, a missing row, a missing view and every non-node target's absence", () => {
		const s = setup();
		const boat = s.vm.getViews()[0].root[2];
		for (const zone of ["before", "nest", "after"] as const) expect(readOnlyDropTarget(s.vm, "v1", boat.id, zone)).toBeNull();
		expect(readOnlyDropTarget(s.vm, "v1", "nope", "nest")).toBeNull();
		expect(readOnlyDropTarget(s.vm, "nope", boat.id, "nest")).toBeNull();
	});

	it("names Disk for a nest drop on a module showing Disk, and not for its edges", () => {
		const s = setup();
		expect(readOnlyDropTarget(s.vm, "v1", s.moduleNode.id, "nest")).toEqual({ type: "disk", name: "Disk" });
		expect(readOnlyDropTarget(s.vm, "v1", s.moduleNode.id, "before")).toBeNull();
		expect(readOnlyDropTarget(s.vm, "v1", s.moduleNode.id, "after")).toBeNull();
		expect(readOnlyShownHierarchy(s.vm.getNode("v1", s.moduleNode.id)!)).toEqual({ type: "disk", name: "Disk" });
	});

	it("a Meta hierarchy beside a stored source does not count as read-only for the row", () => {
		const meta: Hierarchy = { id: "hm", name: "Meta", type: "meta", children: [] };
		const folder = { id: "hf", name: "Folder", type: "folder", children: [], folderSource: { location: "inside", path: "P", showFiles: true, showFolders: true } } as Hierarchy;
		const owner: ViewNode = { id: "o", type: "meta", label: "O", children: [], hierarchies: [meta, folder], shownHierarchyId: "hm" };
		expect(readOnlyShownHierarchy(owner)).toBeNull();
		const child = node("c", "C.md");
		folder.children.push(child);
		expect(readOnlyListHolding(owner, child)).toEqual({ type: "folder", name: "Folder" });
	});
});

describe("G9 — no drag-out: source-managed rows are filtered out of a multi-select payload by id", () => {
	function managed() {
		const inside = { ...node("in", "Projects/a.md"), folderSourceManaged: true, folderSourceOwnerId: "owner" } as ViewNode;
		const outside = { ...node("out", "/Volumes/Ext/b.md"), folderSourceManaged: true, folderSourceOwnerId: "owner2" } as ViewNode;
		const plain = node("plain", "Plain.md");
		const owner: ViewNode = { id: "owner", type: "meta", label: "Projects", children: [inside], folderSource: { location: "inside", path: "Projects", showFiles: true, showFolders: true } };
		const owner2: ViewNode = { id: "owner2", type: "meta", label: "Ext", children: [outside], folderSource: { location: "outside", path: "", showFiles: true, showFolders: true } };
		const app = new MockApp() as unknown as App;
		const vm = new ViewsManager(app, [{ id: "v1", name: "Default", inboxMode: "view", root: [owner, owner2, plain] }], "v1", () => {});
		return vm;
	}

	it("isSourceManagedNodeId is true for an Inside-Vault and an Outside-Vault managed row, false for a plain one and a missing one", () => {
		const vm = managed();
		expect(isSourceManagedNodeId(vm, "v1", "in")).toBe(true);
		expect(isSourceManagedNodeId(vm, "v1", "out")).toBe(true);
		expect(isSourceManagedNodeId(vm, "v1", "plain")).toBe(false);
		expect(isSourceManagedNodeId(vm, "v1", "ghost")).toBe(false);
	});

	it("buildNodeDragPayload keeps only the plain row of a mixed selection", () => {
		const vm = managed();
		const build = (AtlasExplorerView.prototype as unknown as Record<string, (...a: unknown[]) => unknown>).buildNodeDragPayload;
		const fake = { plugin: { viewsManager: vm }, selectedBucketNodeIds: new Set(["in", "out", "plain"]) };
		expect(build.call(fake, "plain", "v1")).toEqual({ kind: "node", nodeIds: ["plain"], viewId: "v1" });
	});

	it("handleDrop refuses to move a managed row even when a stale payload names it", () => {
		const vm = managed();
		const fake = makeDropFake(vm);
		fake.dragPayload = { kind: "node", nodeIds: ["in"], viewId: "v1" };
		const snap = JSON.stringify(vm.getViews());
		const { row } = mountZone(fake, "plain");
		dragOverAt(row, 50);
		drop(row);
		expect(JSON.stringify(vm.getViews()).includes('"id":"in"')).toBe(true);
		expect(vm.getNode("v1", "plain")!.children).toEqual([]);
		expect(JSON.stringify(vm.getViews())).toBe(snap);
	});
});

describe("G7 — Add under… is offered by what the row SHOWS: absent for Disk and for a source, present for Meta", () => {
	const deps = { getNode: () => null };

	it("absent on a module showing Disk, present again once it shows its Meta hierarchy", () => {
		const s = setup();
		const shownDisk = s.vm.getNode("v1", s.moduleNode.id)!;
		expect(canAddUnder(deps, "v1", shownDisk)).toBe(false);
		const meta = s.vm.getHierarchyEntries("v1", s.moduleNode.id).find((e) => e.type === "meta")!;
		s.vm.switchHierarchy("v1", s.moduleNode.id, meta.id);
		expect(canAddUnder(deps, "v1", s.vm.getNode("v1", s.moduleNode.id)!)).toBe(true);
	});

	it("absent on a row whose shown hierarchy is a stored Folder / API / CSV / Markdown Table hierarchy; present when its Meta is shown", () => {
		const fields = {
			folder: { folderSource: { location: "inside", path: "P", showFiles: true, showFolders: true } },
			api: { apiSource: { url: "https://example.test" } },
			csv: { csvSource: { path: "a.csv" } },
			"markdown-table": { markdownTableSource: { path: "a.md" } },
		} as const;
		for (const type of ["folder", "api", "csv", "markdown-table"] as const) {
			const sourcedH = { id: "hs", name: type, type, children: [], ...fields[type] } as unknown as Hierarchy;
			const metaH: Hierarchy = { id: "hm", name: "Meta", type: "meta", children: [] };
			const owner: ViewNode = { id: "o", type: "meta", label: "O", children: [], hierarchies: [metaH, sourcedH], shownHierarchyId: "hs" };
			expect(canAddUnder(deps, "v1", owner)).toBe(false);
			owner.shownHierarchyId = "hm";
			expect(canAddUnder(deps, "v1", owner)).toBe(true);
		}
	});

	it("absent on a legacy row that holds a source, present on one that does not", () => {
		const legacy = { id: "l", type: "meta", label: "L", children: [], apiSource: { url: "https://example.test" } } as unknown as ViewNode;
		expect(canAddUnder(deps, "v1", legacy)).toBe(false);
		expect(canAddUnder(deps, "v1", node("p", "P.md"))).toBe(true);
	});
});
