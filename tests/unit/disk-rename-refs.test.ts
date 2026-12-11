import { describe, expect, it } from "vitest";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import type { UnitRef, View, ViewNode } from "../../src/types";

/** PR-5 (E10, E2): Disk row state is keyed by file path, so an in-Obsidian rename moves it; anything the app did not
 * see (a shell `mv`, a delete and re-create) leaves it inert under the old path. Real `ViewsManager.onVaultRename`. */

const file = (path: string): UnitRef => ({ kind: "file", path });

function rig() {
	const vm: ViewsManager = new ViewsManager(new App(), [], "", () => undefined);
	const viewId = vm.getActiveViewId();
	const mod = vm.placeUnit(viewId, { kind: "folder", path: "FDE Play" }, null)!;
	vm.switchHierarchy(viewId, mod.id, DISK_HIERARCHY_ID);
	return { vm, viewId, modId: mod.id, mod: (): ViewNode => vm.getNode(viewId, mod.id)!, state: (path: string) => vm.getDiskRowState(viewId, mod.id, path) };
}

describe("E10 — a rename Obsidian saw", () => {
	it("moves a child file's status, note and fold to its new name", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Boat.md", "done");
		r.vm.setDiskRowNoteRef(r.viewId, r.modId, "FDE Play/Boat.md", file("FDE Play/Boat notes.md"));
		r.vm.setDiskRowCollapsed(r.viewId, r.modId, "FDE Play/Boat.md", true);
		r.vm.onVaultRename("FDE Play/Boat.md", "FDE Play/Yacht.md");
		expect(r.state("FDE Play/Boat.md")).toBeUndefined();
		expect(r.state("FDE Play/Yacht.md")).toEqual({ explicitStatusId: "done", collapsed: true, noteRef: file("FDE Play/Boat notes.md") });
	});

	it("rewrites the note ref when the note is what was renamed, leaving the row where it is", () => {
		const r = rig();
		r.vm.setDiskRowNoteRef(r.viewId, r.modId, "FDE Play/Boat.md", file("Notes/n.md"));
		r.vm.onVaultRename("Notes/n.md", "Notes/n2.md");
		expect(r.state("FDE Play/Boat.md")).toEqual({ noteRef: file("Notes/n2.md") });
	});

	it("renaming the module's own folder moves the module ref and every key under it, by the old/ prefix", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Boat.md", "done");
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Reps", "blocked");
		r.vm.onVaultRename("FDE Play", "FDE Done");
		expect(r.mod().ref).toEqual({ kind: "folder", path: "FDE Done" });
		expect(r.mod().id).toBe(r.modId); // node id and position stay stable
		expect(r.state("FDE Done/Boat.md")).toEqual({ explicitStatusId: "done" });
		expect(r.state("FDE Done/Reps")).toEqual({ explicitStatusId: "blocked" });
		expect(r.state("FDE Play/Boat.md")).toBeUndefined();
		expect(r.mod().shownHierarchyId).toBe(DISK_HIERARCHY_ID);
	});

	it("renaming a child folder moves the state of what is stored under it", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Reps", "done");
		r.vm.onVaultRename("FDE Play/Reps", "FDE Play/Reports");
		expect(r.state("FDE Play/Reports")).toEqual({ explicitStatusId: "done" });
	});

	it("does not touch a sibling whose name only starts the same (Boat vs Boats)", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Boats.md", "done");
		r.vm.onVaultRename("FDE Play/Boat", "FDE Play/Yacht");
		expect(r.state("FDE Play/Boats.md")).toEqual({ explicitStatusId: "done" });
	});

	it("a rename onto a name that already has stored state keeps the state already there", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/a.md", "done");
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/b.md", "blocked");
		r.vm.onVaultRename("FDE Play/a.md", "FDE Play/b.md");
		expect(r.state("FDE Play/b.md")).toEqual({ explicitStatusId: "done" });
	});

	it("follows the rename in every view that holds the module, shown or not", () => {
		const r = rig();
		const other = r.vm.createView("Second")!;
		const copy = r.vm.placeUnit(other.id, { kind: "folder", path: "FDE Play" }, null)!;
		r.vm.switchHierarchy(other.id, copy.id, DISK_HIERARCHY_ID);
		r.vm.setDiskRowStatus(other.id, copy.id, "FDE Play/Boat.md", "done");
		r.vm.onVaultRename("FDE Play/Boat.md", "FDE Play/Yacht.md");
		expect(r.vm.getDiskRowState(other.id, copy.id, "FDE Play/Yacht.md")).toEqual({ explicitStatusId: "done" });
	});
});

describe("E2/E10 — what the app did not see leaves state inert, never an error", () => {
	it("a delete does not remove stored state, and a later re-create under the same name picks it up", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Boat.md", "done");
		expect(() => r.vm.onVaultDelete("FDE Play/Boat.md")).not.toThrow();
		expect(r.state("FDE Play/Boat.md")).toEqual({ explicitStatusId: "done" });
	});

	it("a deleted module folder leaves its Disk choice and state stored, so Disk stays selectable and empty", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Boat.md", "done");
		r.vm.onVaultDelete("FDE Play");
		expect(r.mod().shownHierarchyId).toBe(DISK_HIERARCHY_ID);
		expect(r.state("FDE Play/Boat.md")).toEqual({ explicitStatusId: "done" });
		expect(r.vm.getHierarchyEntries(r.viewId, r.modId).map((e) => e.id)).toContain(DISK_HIERARCHY_ID);
	});
});

describe("data round trip", () => {
	it("survives a JSON save and reload", () => {
		const r = rig();
		r.vm.setDiskRowStatus(r.viewId, r.modId, "FDE Play/Boat.md", "done");
		const saved = JSON.parse(JSON.stringify(r.vm.getViews())) as View[];
		const vm2 = new ViewsManager(new App(), saved, saved[0]!.id, () => undefined);
		expect(vm2.getDiskRowState(saved[0]!.id, r.modId, "FDE Play/Boat.md")).toEqual({ explicitStatusId: "done" });
	});
});
