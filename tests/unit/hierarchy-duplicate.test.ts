/** Hierarchies per item (PR-3): Duplicate copies every hierarchy of the row (G13), through the real
 * `ViewsManager.duplicateNode` and the id-pair collectors the explorer uses to copy device-local state. */
import { describe, expect, it } from "vitest";
import { App } from "../mocks/obsidian";
import { ViewsManager, collectApiSourceNodeIdPairs, collectOutsideFolderSourceNodeIdPairs } from "../../src/views";
import { DISK_HIERARCHY_ID, childrenOf, hierarchyListOf, sortFieldsOf } from "../../src/hierarchies";
import type { Hierarchy, UnitRef, View, ViewNode } from "../../src/types";

const file = (path: string): UnitRef => ({ kind: "file", path });
const unit = (id: string, path: string, extra: Record<string, unknown> = {}): ViewNode => ({ id, type: "unit", ref: file(path), children: [], ...extra }) as ViewNode;

const API = { type: "api", url: "https://api.example.com/items", method: "GET", mapping: { idField: "id", labelField: "name" }, mode: "merge", refreshOnViewLoad: false };
const CSV = { type: "csv", path: "Data/boats.csv", mapping: { idField: "id", labelField: "name" }, mode: "merge" };
const FOLDER_OUT = { type: "folder", location: "outside", path: "", showFiles: true, showFolders: true };

/** Three hierarchies, API shown second: Meta (two rows, sort A-Z), API (a status and a note, cache), CSV. */
function original(): ViewNode {
	const apiRows = {
		"1": { id: "1", label: "One", kind: "placeholder", explicitStatusId: "done", noteRef: file("Notes/One.md") },
		"2": { id: "2", label: "Two", kind: "placeholder" },
	};
	return {
		id: "orig",
		type: "meta",
		label: "Trip",
		explicitStatusId: "doing",
		hierarchies: [
			{ id: "h-meta", name: "Meta", type: "meta", sortMode: "alphabetical", children: [unit("m1", "M/1.md", { explicitStatusId: "done" }), unit("m2", "M/2.md")] },
			{ id: "h-api", name: "API", type: "api", sortMode: "status", sortReverse: true, children: [], apiSource: API, apiCache: { rows: [{ id: "1", label: "One" }], fetchedAt: "2026-01-01T00:00:00Z" }, apiItemState: apiRows, apiItemOrder: ["1", "2"] },
			{ id: "h-csv", name: "CSV", type: "csv", children: [], csvSource: CSV },
		],
		shownHierarchyId: "h-api",
	} as unknown as ViewNode;
}

function rig(root: ViewNode[]): ViewsManager {
	const view: View = { id: "v", name: "V", root, inboxMode: "view" };
	return new ViewsManager(new App() as never, [view], "v", () => {});
}

const allNodes = (nodes: ViewNode[]): ViewNode[] => nodes.flatMap((n) => [n, ...hierarchyListOf(n).flatMap((h) => allNodes(h.children))]);

describe("Duplicate copies every hierarchy (G13)", () => {
	it("keeps the names, types and order, with new ids on every hierarchy and node, and leaves the original untouched", () => {
		const vm = rig([original()]);
		const snapshot = JSON.stringify(vm.getNode("v", "orig"));
		const clone = vm.duplicateNode("v", "orig")!;
		const source = vm.getNode("v", "orig")!;

		expect(JSON.stringify(source)).toBe(snapshot);
		expect(clone.id).not.toBe("orig");
		const [a, b] = [source.hierarchies!, clone.hierarchies!];
		expect(b.map((h) => [h.name, h.type])).toEqual(a.map((h) => [h.name, h.type]));
		const oldIds = new Set(allNodes([source]).map((n) => n.id).concat(a.map((h) => h.id)));
		for (const h of b) expect(oldIds.has(h.id)).toBe(false);
		for (const n of allNodes([clone])) expect(oldIds.has(n.id)).toBe(false);
		expect(new Set([...b.map((h) => h.id), ...allNodes([clone]).map((n) => n.id)]).size).toBe(b.length + allNodes([clone]).length);
		// The clone is the original's next sibling.
		expect(vm.getView("v")!.root.map((n) => n.id)).toEqual(["orig", clone.id]);
	});

	it("the clone shows the hierarchy at the original's position, whichever that is", () => {
		for (const shownIndex of [0, 1, 2]) {
			const o = original();
			o.shownHierarchyId = o.hierarchies![shownIndex].id;
			const vm = rig([o]);
			const clone = vm.duplicateNode("v", "orig")!;
			expect(clone.shownHierarchyId).toBe(clone.hierarchies![shownIndex].id);
		}
	});

	it("a sourced hierarchy copies its config as a new object and none of its rows or caches", () => {
		const vm = rig([original()]);
		const clone = vm.duplicateNode("v", "orig")!;
		const copy = clone.hierarchies!.find((h) => h.type === "api")!;
		const source = vm.getNode("v", "orig")!.hierarchies!.find((h) => h.type === "api")!;
		expect(copy.apiSource).toMatchObject(API);
		expect(copy.apiSource).not.toBe(source.apiSource);
		expect(copy.apiCache).toBeUndefined();
		expect(copy.apiItemState ?? {}).toEqual({});
		expect(copy.apiItemOrder ?? []).toEqual([]);
		const csv = clone.hierarchies!.find((h) => h.type === "csv")!;
		expect(csv.csvSource).toMatchObject(CSV);
		expect(csv.csvSource).not.toBe(source.csvSource);
		// Editing the copy's mapping never edits the original's.
		copy.apiSource!.mapping.labelField = "title";
		expect(source.apiSource!.mapping.labelField).toBe("name");
	});

	it("Meta rows are copied with their own statuses, and the node's status stays on the node", () => {
		const vm = rig([original()]);
		const clone = vm.duplicateNode("v", "orig")!;
		expect(clone.explicitStatusId).toBe("doing");
		const meta = clone.hierarchies!.find((h) => h.type === "meta")!;
		expect(meta.children.map((c) => [c.ref!.path, c.explicitStatusId])).toEqual([
			["M/1.md", "done"],
			["M/2.md", undefined],
		]);
		expect(meta.children[0]).not.toBe(vm.getNode("v", "orig")!.hierarchies![0].children[0]);
	});

	it("each hierarchy carries its own sort to the copy", () => {
		const vm = rig([original()]);
		const clone = vm.duplicateNode("v", "orig")!;
		const sorts = clone.hierarchies!.map((h) => [h.name, h.sortMode, h.sortReverse]);
		expect(sorts).toEqual([
			["Meta", "alphabetical", undefined],
			["API", "status", true],
			["CSV", undefined, undefined],
		]);
		// And the copy's sort is independent: changing one leaves the original and the others alone.
		clone.hierarchies![0].sortMode = "modified";
		expect(vm.getNode("v", "orig")!.hierarchies![0].sortMode).toBe("alphabetical");
	});

	it("a row in the pre-hierarchies shape duplicates as before", () => {
		const legacy = { id: "old", type: "meta", label: "Old", sortMode: "alphabetical", children: [unit("l1", "L/1.md")] } as ViewNode;
		const vm = rig([legacy]);
		const clone = vm.duplicateNode("v", "old")!;
		expect(clone.hierarchies).toBeUndefined();
		expect(childrenOf(clone).map((c) => c.ref!.path)).toEqual(["L/1.md"]);
		expect(childrenOf(clone)[0].id).not.toBe("l1");
		expect(clone.sortMode).toBe("alphabetical");
	});

	it("Disk is derived: a module that shows Disk keeps showing Disk in the copy, with its Disk sort, and no stored Disk hierarchy is copied", () => {
		const module_ = {
			id: "mod",
			type: "unit",
			ref: { kind: "folder", path: "FDE Play" },
			children: [],
			shownHierarchyId: DISK_HIERARCHY_ID,
			diskSort: { sortMode: "alphabetical", sortReverse: true },
			hierarchies: [
				{ id: "stored-disk", name: "Disk", type: "disk", children: [unit("x", "FDE Play/x.md")] },
				{ id: "h-meta", name: "Meta", type: "meta", children: [unit("m1", "M/1.md")] },
			],
		} as unknown as ViewNode;
		const vm = rig([module_]);
		const clone = vm.duplicateNode("v", "mod")!;
		expect(clone.shownHierarchyId).toBe(DISK_HIERARCHY_ID);
		expect(clone.hierarchies!.map((h) => h.type)).toEqual(["meta"]);
		expect(clone.diskSort).toEqual({ sortMode: "alphabetical", sortReverse: true });
		expect(clone.diskSort).not.toBe(module_.diskSort);
		expect(sortFieldsOf(clone)).toEqual({ sortMode: "alphabetical", sortReverse: true });
		expect(allNodes([clone]).some((n) => n.ref?.path === "FDE Play/x.md")).toBe(false);
	});

	it("a nested row inside a copied hierarchy duplicates with its own hierarchies too", () => {
		const inner = original();
		inner.id = "inner";
		const outer = {
			id: "outer",
			type: "meta",
			label: "Outer",
			hierarchies: [{ id: "oh", name: "Meta", type: "meta", children: [inner] }],
			shownHierarchyId: "oh",
		} as unknown as ViewNode;
		const vm = rig([outer]);
		const clone = vm.duplicateNode("v", "outer")!;
		const copiedInner = clone.hierarchies![0].children[0];
		expect(copiedInner.id).not.toBe("inner");
		expect(copiedInner.hierarchies!.map((h) => h.type)).toEqual(["meta", "api", "csv"]);
		expect(copiedInner.shownHierarchyId).toBe(copiedInner.hierarchies![1].id);
	});
});

describe("device-local state follows every sourced hierarchy of the copy (G13)", () => {
	it("the API-header pairs name the row and every row in its subtree with a source in any hierarchy, shown or not", () => {
		const o = original();
		o.shownHierarchyId = "h-meta"; // the API source is not shown
		const nested = { id: "nested", type: "meta", label: "N", hierarchies: [{ id: "nh", name: "API", type: "api", children: [], apiSource: API }], shownHierarchyId: "nh" } as unknown as ViewNode;
		o.hierarchies![0].children.push(nested);
		const vm = rig([o]);
		const clone = vm.duplicateNode("v", "orig")!;
		const pairs = collectApiSourceNodeIdPairs(vm.getNode("v", "orig")!, clone);
		expect(pairs).toHaveLength(2);
		expect(pairs[0]).toEqual({ originalId: "orig", cloneId: clone.id });
		const nestedClone = clone.hierarchies![0].children.find((c) => c.label === "N")!;
		expect(pairs[1]).toEqual({ originalId: "nested", cloneId: nestedClone.id });
	});

	it("an Outside-Vault Folder source on a hierarchy that is not shown still pairs, and an Inside one does not", () => {
		const o = original();
		o.hierarchies!.push({ id: "h-out", name: "Folder", type: "folder", children: [], folderSource: FOLDER_OUT } as unknown as Hierarchy);
		o.hierarchies!.push({ id: "h-in", name: "Folder 2", type: "folder", children: [], folderSource: { ...FOLDER_OUT, location: "inside", path: "Proj" } } as unknown as Hierarchy);
		const vm = rig([o]);
		const clone = vm.duplicateNode("v", "orig")!;
		expect(collectOutsideFolderSourceNodeIdPairs(vm.getNode("v", "orig")!, clone)).toEqual([{ originalId: "orig", cloneId: clone.id }]);
	});

	it("managed rows of each Folder-sourced hierarchy are handed to the copy, not left pointing at the original", () => {
		const managedA = unit("ma", "Proj/a.md", { folderSourceManaged: true, folderSourceOwnerId: "orig" });
		const managedB = unit("mb", "Other/b.md", { folderSourceManaged: true, folderSourceOwnerId: "orig" });
		const o = {
			id: "orig",
			type: "meta",
			label: "Trip",
			hierarchies: [
				{ id: "f1", name: "Folder", type: "folder", children: [managedA], folderSource: { ...FOLDER_OUT, location: "inside", path: "Proj" } },
				{ id: "f2", name: "Folder 2", type: "folder", children: [managedB], folderSource: { ...FOLDER_OUT, location: "inside", path: "Other" } },
			],
			shownHierarchyId: "f1",
		} as unknown as ViewNode;
		const vm = rig([o]);
		const clone = vm.duplicateNode("v", "orig")!;
		const owners = clone.hierarchies!.flatMap((h) => h.children.map((c) => c.folderSourceOwnerId));
		expect(owners).toEqual([clone.id, clone.id]);
		expect(vm.getNode("v", "ma")!.folderSourceOwnerId).toBe("orig");
		expect(vm.getNode("v", "mb")!.folderSourceOwnerId).toBe("orig");
	});
});
