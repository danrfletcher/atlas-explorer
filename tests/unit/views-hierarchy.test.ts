import { describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { ViewsManager } from "../../src/views";
import { childrenOf } from "../../src/hierarchies";
import type { UnitRef, View, ViewNode } from "../../src/types";

/** PR-2: creating, renaming, switching and deleting hierarchies, and the lazy Meta a drop creates, against the
 * real `ViewsManager` and in-memory view data. */

const file = (path: string): UnitRef => ({ kind: "file", path });
const module_: UnitRef = { kind: "folder", path: "FDE Play" };

interface Rig {
	vm: ViewsManager;
	viewId: string;
	/** The `FDE Play` module row's id, at the root. */
	moduleId: string;
	/** A plain file row at the root (a block or file has no Disk). */
	fileId: string;
	persisted: View[][];
}

function rig(): Rig {
	const persisted: View[][] = [];
	const vm: ViewsManager = new ViewsManager(new App(), [], "", () => void persisted.push(JSON.parse(JSON.stringify(vm.getViews()))));
	const viewId = vm.getActiveViewId();
	const moduleNode = vm.placeUnit(viewId, module_, null)!;
	const fileNode = vm.placeUnit(viewId, file("Notes/Plain.md"), null)!;
	return { vm, viewId, moduleId: moduleNode.id, fileId: fileNode.id, persisted };
}

const node = (r: Rig, id: string): ViewNode => r.vm.getNode(r.viewId, id)!;
const names = (r: Rig, id: string): string[] => r.vm.getHierarchyEntries(r.viewId, id).map((e) => e.name);
const entryId = (r: Rig, id: string, name: string): string => r.vm.getHierarchyEntries(r.viewId, id).find((e) => e.name === name)!.id;
const paths = (n: ViewNode): string[] => childrenOf(n).map((c) => c.ref?.path ?? c.label ?? "");

/** The module with `Weekly Review` and `Boat` placed under it (Meta, shown). */
function withMeta(r: Rig): void {
	r.vm.placeUnit(r.viewId, file("FDE Play/Weekly Review.md"), r.moduleId);
	r.vm.placeUnit(r.viewId, file("FDE Play/Boat.md"), r.moduleId);
}

describe("popup entries (G5)", () => {
	it("a module lists Disk first, then Meta, then the rest in creation order", () => {
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 1", "meta");
		expect(names(r, r.moduleId)).toEqual(["Disk", "Meta", "Example 2", "Example 1"]);
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId)[0]).toMatchObject({ locked: true, type: "disk" });
	});

	it("a block or file has no Disk, and a row with no hierarchy lists nothing", () => {
		const r = rig();
		expect(names(r, r.fileId)).toEqual([]);
		expect(names(r, r.moduleId)).toEqual(["Disk"]);
		r.vm.createHierarchy(r.viewId, r.fileId, "Disk", "meta"); // allowed on a file (E6)
		expect(names(r, r.fileId)).toEqual(["Disk"]);
	});

	it("exactly one entry is marked shown", () => {
		const r = rig();
		withMeta(r);
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId).filter((e) => e.shown).map((e) => e.name)).toEqual(["Meta"]);
	});
});

describe("create (G1, E6)", () => {
	it("makes a blank hierarchy that is not shown, and stores it", () => {
		const r = rig();
		withMeta(r);
		const result = r.vm.createHierarchy(r.viewId, r.moduleId, "  Example 2 ", "meta");
		expect(result.ok).toBe(true);
		expect(names(r, r.moduleId)).toEqual(["Disk", "Meta", "Example 2"]);
		expect(paths(node(r, r.moduleId))).toEqual(["FDE Play/Weekly Review.md", "FDE Play/Boat.md"]);
		const stored = r.persisted.at(-1)![0].root.find((n) => n.id === r.moduleId)!;
		expect(JSON.stringify(stored)).toContain("Example 2");
	});

	it("refuses a taken name in any case and an empty name, with the name rule's message", () => {
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		for (const bad of ["example 2", "META", "", "   "]) {
			const result = r.vm.createHierarchy(r.viewId, r.moduleId, bad, "meta");
			expect(result.ok, bad).toBe(false);
			if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
		}
		expect(names(r, r.moduleId)).toEqual(["Disk", "Meta", "Example 2"]);
	});

	it("reserves Disk on a module only", () => {
		const r = rig();
		expect(r.vm.createHierarchy(r.viewId, r.moduleId, "disk", "meta").ok).toBe(false);
		expect(r.vm.createHierarchy(r.viewId, r.fileId, "disk", "meta").ok).toBe(true);
	});

	it("refuses the default name 'Meta' on a row that has no hierarchy (placement creates that one)", () => {
		const r = rig();
		expect(r.vm.createHierarchy(r.viewId, r.moduleId, "Meta", "meta").ok).toBe(false);
		expect(node(r, r.moduleId).hierarchies).toBeUndefined();
	});

	it("refuses any type but Meta here", () => {
		const r = rig();
		expect(r.vm.createHierarchy(r.viewId, r.fileId, "X", "folder" as never).ok).toBe(false);
	});
});

describe("rename (G2, E6)", () => {
	it("renames a stored hierarchy and keeps its rows", () => {
		const r = rig();
		withMeta(r);
		const id = entryId(r, r.moduleId, "Meta");
		expect(r.vm.renameHierarchy(r.viewId, r.moduleId, id, "Example 1")).toEqual({ ok: true });
		expect(names(r, r.moduleId)).toEqual(["Disk", "Example 1"]);
		expect(paths(node(r, r.moduleId))).toHaveLength(2);
	});

	it("allows a change of case on the same hierarchy", () => {
		const r = rig();
		withMeta(r);
		const id = entryId(r, r.moduleId, "Meta");
		expect(r.vm.renameHierarchy(r.viewId, r.moduleId, id, "META").ok).toBe(true);
		expect(names(r, r.moduleId)).toEqual(["Disk", "META"]);
	});

	it("refuses another hierarchy's name (any case), whitespace-only and over-long names; the old name stays", () => {
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		const id = entryId(r, r.moduleId, "Meta");
		for (const bad of ["example 2", "   ", "x".repeat(200)]) expect(r.vm.renameHierarchy(r.viewId, r.moduleId, id, bad).ok, bad).toBe(false);
		expect(names(r, r.moduleId)).toEqual(["Disk", "Meta", "Example 2"]);
	});

	it("cannot rename Disk, and says so for an unknown id", () => {
		const r = rig();
		expect(r.vm.renameHierarchy(r.viewId, r.moduleId, "disk", "Elsewhere").ok).toBe(false);
		expect(names(r, r.moduleId)).toEqual(["Disk"]);
	});
});

describe("switch (G5)", () => {
	it("shows the picked hierarchy and stores the choice on that row", () => {
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		expect(r.vm.switchHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 2"))).toBe(true);
		expect(paths(node(r, r.moduleId))).toEqual([]);
		expect(r.vm.switchHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Meta"))).toBe(true);
		expect(paths(node(r, r.moduleId))).toEqual(["FDE Play/Weekly Review.md", "FDE Play/Boat.md"]);
	});

	it("picking Disk on a module shows no stored rows and survives a save; Disk on a file is refused", () => {
		const r = rig();
		withMeta(r);
		expect(r.vm.switchHierarchy(r.viewId, r.moduleId, "disk")).toBe(true);
		expect(paths(node(r, r.moduleId))).toEqual([]);
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId)[0].shown).toBe(true);
		expect(r.vm.switchHierarchy(r.viewId, r.fileId, "disk")).toBe(false);
	});

	it("is per view: two views of the same item keep their own shown hierarchy", () => {
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		const other = r.vm.createView("Other");
		const otherNode = r.vm.placeUnit(other.id, module_, null)!;
		r.vm.placeUnit(other.id, file("FDE Play/Other.md"), otherNode.id);
		r.vm.createHierarchy(other.id, otherNode.id, "Example 2", "meta");
		r.vm.switchHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 2"));
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId).find((e) => e.shown)?.name).toBe("Example 2");
		expect(r.vm.getHierarchyEntries(other.id, otherNode.id).find((e) => e.shown)?.name).toBe("Meta");
	});

	it("refuses an id the row does not have", () => {
		const r = rig();
		expect(r.vm.switchHierarchy(r.viewId, r.fileId, "nope")).toBe(false);
	});
});

describe("delete (G4, E7)", () => {
	it("counts what the delete takes out, nested rows included", () => {
		const r = rig();
		withMeta(r);
		const boat = childrenOf(node(r, r.moduleId))[1];
		r.vm.placeUnit(r.viewId, file("FDE Play/Deep.md"), boat.id);
		expect(r.vm.hierarchyDeleteImpact(r.viewId, r.moduleId, entryId(r, r.moduleId, "Meta"))).toEqual({ items: 3, folders: 0 });
		expect(r.vm.hierarchyDeleteImpact(r.viewId, r.moduleId, "disk")).toBeNull();
	});

	it("deleting a Meta sends its items back to the inbox (they are no longer placed)", () => {
		const r = rig();
		withMeta(r);
		expect(r.vm.isPlaced(r.viewId, file("FDE Play/Boat.md"))).toBe(true);
		const result = r.vm.deleteHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Meta"));
		expect(result?.removedNodeIds).toHaveLength(2);
		expect(r.vm.isPlaced(r.viewId, file("FDE Play/Boat.md"))).toBe(false);
		expect(r.vm.isPlaced(r.viewId, file("FDE Play/Weekly Review.md"))).toBe(false);
	});

	it("Disk cannot be deleted", () => {
		const r = rig();
		expect(r.vm.deleteHierarchy(r.viewId, r.moduleId, "disk")).toBeNull();
		expect(names(r, r.moduleId)).toEqual(["Disk"]);
	});

	it("deleting the last Meta returns a block or file to no hierarchies, and nothing is stored", () => {
		const r = rig();
		r.vm.placeUnit(r.viewId, file("Notes/Child.md"), r.fileId);
		r.vm.deleteHierarchy(r.viewId, r.fileId, entryId(r, r.fileId, "Meta"));
		expect(names(r, r.fileId)).toEqual([]);
		expect(node(r, r.fileId).hierarchies).toBeUndefined();
		expect(node(r, r.fileId).shownHierarchyId).toBeUndefined();
	});

	it("on a module the last Meta's delete clears the shown id and the row does not flip to Disk", () => {
		const r = rig();
		withMeta(r);
		r.vm.deleteHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Meta"));
		expect(node(r, r.moduleId).shownHierarchyId).toBeUndefined();
		expect(node(r, r.moduleId).hierarchies).toBeUndefined();
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId)).toEqual([expect.objectContaining({ name: "Disk", shown: false })]);
	});

	it("deleting a Meta while Disk is shown keeps Disk shown", () => {
		const r = rig();
		withMeta(r);
		r.vm.switchHierarchy(r.viewId, r.moduleId, "disk");
		r.vm.deleteHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Meta"));
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId)[0]).toMatchObject({ name: "Disk", shown: true });
	});

	it("deleting the shown Meta while another exists shows the first remaining one in popup order", () => {
		// Builder decision (the spec leaves it open): after the shown hierarchy goes, the row shows the first
		// one left in popup order, i.e. creation order, never an empty row and never Disk.
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 1", "meta");
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		r.vm.switchHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 1"));
		r.vm.deleteHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 1"));
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId).find((e) => e.shown)?.name).toBe("Meta");
		r.vm.deleteHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Meta"));
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId).find((e) => e.shown)?.name).toBe("Example 2");
	});

	it("deleting a hierarchy that is not shown leaves the shown one alone", () => {
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		r.vm.deleteHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 2"));
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId).find((e) => e.shown)?.name).toBe("Meta");
		expect(paths(node(r, r.moduleId))).toHaveLength(2);
	});

	it("deleting a Meta with an Atlas Folder in it counts the folder and drops it", () => {
		const r = rig();
		const folder = r.vm.addMetaFolder(r.viewId, r.fileId, "Group");
		expect(folder).toBeTruthy();
		expect(r.vm.hierarchyDeleteImpact(r.viewId, r.fileId, entryId(r, r.fileId, "Meta"))).toEqual({ items: 0, folders: 1 });
		r.vm.deleteHierarchy(r.viewId, r.fileId, entryId(r, r.fileId, "Meta"));
		expect(names(r, r.fileId)).toEqual([]);
	});

	it("unknown ids do nothing", () => {
		const r = rig();
		expect(r.vm.deleteHierarchy(r.viewId, r.fileId, "nope")).toBeNull();
		expect(r.vm.deleteHierarchy(r.viewId, "nope", "x")).toBeNull();
	});
});

describe("nothing under a row stores nothing (E15)", () => {
	it("reading the popup entries stores nothing and does not save", () => {
		const r = rig();
		const before = r.persisted.length;
		r.vm.getHierarchyEntries(r.viewId, r.fileId);
		r.vm.getHierarchyEntries(r.viewId, r.moduleId);
		r.vm.validateHierarchyName(r.viewId, r.moduleId, "Anything");
		expect(node(r, r.fileId).hierarchies).toBeUndefined();
		expect(node(r, r.moduleId).hierarchies).toBeUndefined();
		expect(r.persisted.length).toBe(before);
	});

	it("a refused create stores nothing", () => {
		const r = rig();
		r.vm.createHierarchy(r.viewId, r.moduleId, "Disk", "meta");
		expect(node(r, r.moduleId).hierarchies).toBeUndefined();
	});

	it("a lone empty default-named Meta (what a removal leaves) is not kept by a save", () => {
		const r = rig();
		const child = r.vm.placeUnit(r.viewId, file("Notes/Child.md"), r.fileId)!;
		r.vm.unplaceUnit(r.viewId, child.ref!);
		expect(node(r, r.fileId).hierarchies).toBeUndefined();
	});

	it("a blank hierarchy the user made on purpose is kept, and so is its shown choice", () => {
		const r = rig();
		r.vm.createHierarchy(r.viewId, r.fileId, "Example 1", "meta");
		r.vm.switchHierarchy(r.viewId, r.fileId, entryId(r, r.fileId, "Example 1"));
		expect(names(r, r.fileId)).toEqual(["Example 1"]);
		expect(r.vm.getHierarchyEntries(r.viewId, r.fileId)[0].shown).toBe(true);
	});
});

describe("a drop onto a row with no hierarchy creates Meta and shows it (G6, E17)", () => {
	it("a block or file row", () => {
		const r = rig();
		r.vm.placeUnit(r.viewId, file("Notes/Dropped.md"), r.fileId);
		expect(names(r, r.fileId)).toEqual(["Meta"]);
		expect(paths(node(r, r.fileId))).toEqual(["Notes/Dropped.md"]);
	});

	it("a module row", () => {
		const r = rig();
		r.vm.placeUnit(r.viewId, file("Notes/Dropped.md"), r.moduleId);
		expect(names(r, r.moduleId)).toEqual(["Disk", "Meta"]);
		expect(paths(node(r, r.moduleId))).toEqual(["Notes/Dropped.md"]);
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId).find((e) => e.shown)?.name).toBe("Meta");
	});

	it("a drop onto a module that shows Disk lands in Meta and shows it (Disk takes no hand placement)", () => {
		const r = rig();
		withMeta(r);
		r.vm.switchHierarchy(r.viewId, r.moduleId, "disk");
		r.vm.placeUnit(r.viewId, file("Notes/Dropped.md"), r.moduleId);
		expect(r.vm.getHierarchyEntries(r.viewId, r.moduleId).find((e) => e.shown)?.name).toBe("Meta");
		expect(paths(node(r, r.moduleId))).toContain("Notes/Dropped.md");
	});

	it("GP6/GP7: a drop lands in the shown hierarchy, and switching away hides it without un-placing it", () => {
		const r = rig();
		withMeta(r);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 1", "meta");
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		r.vm.switchHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 2"));
		r.vm.placeUnit(r.viewId, file("Project Plan.md"), r.moduleId);
		expect(paths(node(r, r.moduleId))).toEqual(["Project Plan.md"]);
		r.vm.switchHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Meta"));
		expect(paths(node(r, r.moduleId))).toEqual(["FDE Play/Weekly Review.md", "FDE Play/Boat.md"]);
		expect(r.vm.isPlaced(r.viewId, file("Project Plan.md"))).toBe(true);
	});
});

describe("persistence", () => {
	it("a switch, a create and a delete each save", () => {
		const r = rig();
		withMeta(r);
		const saves = vi.fn();
		const unsub = r.vm.onChange(saves);
		r.vm.createHierarchy(r.viewId, r.moduleId, "Example 2", "meta");
		r.vm.switchHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 2"));
		r.vm.deleteHierarchy(r.viewId, r.moduleId, entryId(r, r.moduleId, "Example 2"));
		unsub();
		expect(saves).toHaveBeenCalledTimes(3);
	});
});
