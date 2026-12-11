import { describe, expect, it } from "vitest";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { DISK_HIERARCHY_ID, childrenOf, diskRowStateOf, sanitizeRowState } from "../../src/hierarchies";
import type { UnitRef, View, ViewNode } from "../../src/types";

/** PR-5 (G19): Disk rows are not placed items. What they hold (a status, a note, a fold) is stored on the module row,
 * only when held, and is independent of the Meta row of the same file. Against the real `ViewsManager`. */

const file = (path: string): UnitRef => ({ kind: "file", path });
const MOD: UnitRef = { kind: "folder", path: "FDE Play" };
const BOAT = "FDE Play/Boat.md";

function rig() {
	const persisted: View[][] = [];
	const vm: ViewsManager = new ViewsManager(new App(), [], "", () => void persisted.push(JSON.parse(JSON.stringify(vm.getViews()))));
	const viewId = vm.getActiveViewId();
	const mod = vm.placeUnit(viewId, MOD, null)!;
	return { vm, viewId, modId: mod.id, mod: (): ViewNode => vm.getNode(viewId, mod.id)!, persisted };
}

describe("G19 — an untouched Disk stores nothing", () => {
	it("showing Disk, with nothing set, changes only which hierarchy is shown", () => {
		const r = rig();
		const before = JSON.parse(JSON.stringify(r.vm.getViews())) as View[];
		expect(r.vm.switchHierarchy(r.viewId, r.modId, DISK_HIERARCHY_ID)).toBe(true);
		expect(r.vm.showsDisk(r.viewId, r.mod())).toBe(true);
		expect(r.mod().rowState).toBeUndefined();
		expect(r.mod().hierarchies).toBeUndefined(); // Disk is derived, never stored as a hierarchy
		expect(r.mod().shownHierarchyId).toBe(DISK_HIERARCHY_ID);
		const after = JSON.parse(JSON.stringify(r.vm.getViews())) as View[];
		delete after[0]!.root[0]!.shownHierarchyId;
		expect(after).toEqual(before);
	});
});

describe("G19 — status on a Disk row", () => {
	it("is stored under the module on the file's path, and only once it is set", () => {
		const r = rig();
		r.vm.switchHierarchy(r.viewId, r.modId, DISK_HIERARCHY_ID);
		r.vm.setDiskRowStatus(r.viewId, r.modId, BOAT, "in-progress");
		expect(diskRowStateOf(r.mod(), BOAT)).toEqual({ explicitStatusId: "in-progress" });
		expect(r.vm.getDiskRowState(r.viewId, r.modId, BOAT)).toEqual({ explicitStatusId: "in-progress" });
		expect(r.mod().rowState).toEqual({ [DISK_HIERARCHY_ID]: { [BOAT]: { explicitStatusId: "in-progress" } } });
		expect(r.persisted.length).toBeGreaterThan(0);
	});

	it("is dropped again when cleared, leaving no empty maps behind", () => {
		const r = rig();
		r.vm.switchHierarchy(r.viewId, r.modId, DISK_HIERARCHY_ID);
		r.vm.setDiskRowStatus(r.viewId, r.modId, BOAT, "in-progress");
		r.vm.setDiskRowStatus(r.viewId, r.modId, BOAT, undefined);
		expect(r.mod().rowState).toBeUndefined();
	});

	it("never shows on the Meta row of the same file, and the Meta row's status never shows on Disk", () => {
		const r = rig();
		const meta = r.vm.placeUnit(r.viewId, file(BOAT), r.modId)!;
		r.vm.setExplicitStatus(r.viewId, meta.id, "done");
		const metaId = r.mod().shownHierarchyId ?? r.vm.getHierarchyEntries(r.viewId, r.modId).find((e) => e.type === "meta")!.id;
		r.vm.switchHierarchy(r.viewId, r.modId, DISK_HIERARCHY_ID);
		expect(r.vm.getDiskRowState(r.viewId, r.modId, BOAT)).toBeUndefined();
		r.vm.setDiskRowStatus(r.viewId, r.modId, BOAT, "blocked");
		r.vm.switchHierarchy(r.viewId, r.modId, metaId);
		const metaNode = childrenOf(r.mod())[0]!;
		expect(metaNode.explicitStatusId).toBe("done");
		expect(r.vm.getDiskRowState(r.viewId, r.modId, BOAT)?.explicitStatusId).toBe("blocked");
	});

	it("removing the Meta row leaves the Disk row and its state", () => {
		const r = rig();
		const meta = r.vm.placeUnit(r.viewId, file(BOAT), r.modId)!;
		const metaId = r.vm.getHierarchyEntries(r.viewId, r.modId).find((e) => e.type === "meta")!.id;
		r.vm.switchHierarchy(r.viewId, r.modId, DISK_HIERARCHY_ID);
		r.vm.setDiskRowStatus(r.viewId, r.modId, BOAT, "blocked");
		r.vm.switchHierarchy(r.viewId, r.modId, metaId);
		r.vm.unplaceNode(r.viewId, meta.id);
		expect(r.vm.getDiskRowState(r.viewId, r.modId, BOAT)).toEqual({ explicitStatusId: "blocked" });
	});

	it("does not touch the vault", () => {
		const app = new App();
		const vm = new ViewsManager(app, [], "", () => undefined);
		const viewId = vm.getActiveViewId();
		const mod = vm.placeUnit(viewId, MOD, null)!;
		vm.switchHierarchy(viewId, mod.id, DISK_HIERARCHY_ID);
		const before = app.vault.calls.length;
		vm.setDiskRowStatus(viewId, mod.id, BOAT, "done");
		vm.setDiskRowNoteRef(viewId, mod.id, BOAT, file("Notes/n.md"));
		vm.setDiskRowCollapsed(viewId, mod.id, BOAT, true);
		expect(app.vault.calls.length).toBe(before);
	});
});

describe("G19 — note and fold on a Disk row", () => {
	it("hold a note ref and a collapsed flag, and clear them back to nothing", () => {
		const r = rig();
		r.vm.switchHierarchy(r.viewId, r.modId, DISK_HIERARCHY_ID);
		r.vm.setDiskRowNoteRef(r.viewId, r.modId, BOAT, file("Notes/n.md"));
		r.vm.setDiskRowCollapsed(r.viewId, r.modId, BOAT, true);
		expect(r.vm.getDiskRowState(r.viewId, r.modId, BOAT)).toEqual({ noteRef: file("Notes/n.md"), collapsed: true });
		r.vm.setDiskRowCollapsed(r.viewId, r.modId, BOAT, false); // unfolded is the default: not stored
		expect(r.vm.getDiskRowState(r.viewId, r.modId, BOAT)).toEqual({ noteRef: file("Notes/n.md") });
		r.vm.setDiskRowNoteRef(r.viewId, r.modId, BOAT, undefined);
		expect(r.mod().rowState).toBeUndefined();
	});
});

describe("Disk is offered only where a real folder is", () => {
	it("a block row and a vault-root module have no Disk entry; a placed vault folder does", () => {
		const r = rig();
		const block = r.vm.placeUnit(r.viewId, { kind: "block", path: "Notes/p.md", subpath: "^abc" }, null)!;
		const root = r.vm.placeUnit(r.viewId, { kind: "folder", path: "/" }, null);
		expect(r.vm.getHierarchyEntries(r.viewId, block.id).map((e) => e.id)).not.toContain(DISK_HIERARCHY_ID);
		if (root) expect(r.vm.getHierarchyEntries(r.viewId, root.id).map((e) => e.id)).not.toContain(DISK_HIERARCHY_ID);
		expect(r.vm.getHierarchyEntries(r.viewId, r.modId).map((e) => e.id)).toContain(DISK_HIERARCHY_ID);
	});

	it("a block row ignores a stored Disk id and a set-status call", () => {
		const r = rig();
		const block = r.vm.placeUnit(r.viewId, { kind: "block", path: "Notes/p.md", subpath: "^abc" }, null)!;
		expect(r.vm.switchHierarchy(r.viewId, block.id, DISK_HIERARCHY_ID)).toBe(false);
		r.vm.setDiskRowStatus(r.viewId, block.id, "Notes/p.md", "done");
		expect(r.vm.getNode(r.viewId, block.id)!.rowState).toBeUndefined();
	});
});

describe("sanitizeRowState — data.json is hand-editable", () => {
	const make = (rowState: unknown): ViewNode => ({ id: "n", type: "unit", rowState } as unknown as ViewNode);

	it.each([
		["a string", "oops"],
		["an array", []],
		["null", null],
		["a number", 4],
		["a map whose value is a string", { disk: "x" }],
		["a map whose row is an array", { disk: { "a.md": [] } }],
		["a map whose row has junk fields only", { disk: { "a.md": { explicitStatusId: 3, collapsed: "yes", noteRef: { kind: "nope" } } } }],
		["an empty path key", { disk: { "": { collapsed: true } } }],
		["an empty status id", { disk: { "a.md": { explicitStatusId: "" } } }],
	])("drops %s", (_name, raw) => {
		const node = make(raw);
		expect(() => sanitizeRowState(node)).not.toThrow();
		expect(node.rowState).toBeUndefined();
	});

	it("keeps well-formed state, drops the malformed fields beside it, and keeps a stale path as inert", () => {
		const node = make({ disk: { "gone/x.md": { explicitStatusId: "done", collapsed: "yes", extra: 1 }, "b.md": { collapsed: true, noteRef: { kind: "file", path: "n.md" } } } });
		sanitizeRowState(node);
		expect(node.rowState).toEqual({ disk: { "gone/x.md": { explicitStatusId: "done" }, "b.md": { collapsed: true, noteRef: { kind: "file", path: "n.md" } } } });
	});

	it("is applied when the views load", () => {
		const view = { id: "v", name: "Default", root: [{ id: "m", type: "unit", ref: MOD, rowState: { disk: { "FDE Play/a.md": { collapsed: "no" } }, junk: 1 } }] } as unknown as View;
		const vm = new ViewsManager(new App(), [view], "v", () => undefined);
		expect(vm.getNode("v", "m")!.rowState).toBeUndefined();
	});
});
