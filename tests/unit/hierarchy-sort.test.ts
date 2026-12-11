/** Hierarchies per item (PR-3): Sort children… is per hierarchy. Real `ViewsManager` (Statuses-modal writes go
 * through `updateStatusGovernance`, the explorer's reads through `getStatusGovernance`, `findSortGovernor` and
 * `activeSortFor`), switching with `switchHierarchy`, Duplicate with `duplicateNode`. */
import { describe, expect, it } from "vitest";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { StatusesManager } from "../../src/statuses";
import { activeSortFor } from "../../src/sort";
import { DISK_HIERARCHY_ID, setSortFields, sortFieldsOf, withShownSort } from "../../src/hierarchies";
import type { StatusGovernance, UnitRef, View, ViewNode } from "../../src/types";
import type { StatusSet } from "../../src/statuses";

const file = (path: string): UnitRef => ({ kind: "file", path });
const unit = (id: string, path: string): ViewNode => ({ id, type: "unit", ref: file(path), children: [] }) as ViewNode;

const SET: StatusSet = { id: "set", name: "Set", statuses: [{ id: "todo", name: "To do", color: "#888" }, { id: "done", name: "Done", color: "#0a0" }], defaultStatusId: "todo" } as unknown as StatusSet;

function rig(root: ViewNode[]): ViewsManager {
	const view: View = { id: "v", name: "V", root, inboxMode: "view" };
	return new ViewsManager(new App() as never, [view], "v", () => {});
}

/** A Folder with Meta (shown), "Example 2" and an API hierarchy. */
function folder(extra: Record<string, unknown> = {}): ViewNode {
	return {
		id: "f",
		type: "meta",
		label: "F",
		statusEnabled: true,
		statusSetId: "set",
		hierarchies: [
			{ id: "h-meta", name: "Meta", type: "meta", children: [unit("a", "A.md")] },
			{ id: "h-ex", name: "Example 2", type: "meta", children: [unit("b", "B.md")] },
			{ id: "h-api", name: "API", type: "api", children: [], apiSource: { type: "api", url: "https://x.test/i", method: "GET", mapping: { idField: "id", labelField: "n" }, mode: "merge", refreshOnViewLoad: false } },
		],
		shownHierarchyId: "h-meta",
		...extra,
	} as unknown as ViewNode;
}

const read = (vm: ViewsManager, id = "f") => sortFieldsOf(vm.getNode("v", id)!);
const show = (vm: ViewsManager, hid: string) => vm.switchHierarchy("v", "f", hid);

describe("sort per hierarchy", () => {
	it("a sort set on one hierarchy does not touch another, and switching changes what is read", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { sortMode: "alphabetical", sortReverse: true });
		show(vm, "h-ex");
		expect(read(vm)).toEqual({});
		vm.updateStatusGovernance("v", "f", { sortMode: "modified" });
		show(vm, "h-api");
		expect(read(vm)).toEqual({});
		show(vm, "h-meta");
		expect(read(vm)).toEqual({ sortMode: "alphabetical", sortReverse: true });
		show(vm, "h-ex");
		expect(read(vm)).toEqual({ sortMode: "modified" });
		const row = vm.getNode("v", "f")!;
		expect(row.sortMode).toBeUndefined();
		expect(row.sortReverse).toBeUndefined();
		expect(row.hierarchies!.map((h) => [h.sortMode, h.sortReverse])).toEqual([["alphabetical", true], ["modified", undefined], [undefined, undefined]]);
	});

	it("getStatusGovernance carries the shown hierarchy's sort and the row's own status fields", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { sortMode: "status" });
		show(vm, "h-ex");
		const gov = vm.getStatusGovernance("v", "f")!;
		expect(gov.sortMode).toBeUndefined();
		expect(gov.statusSetId).toBe("set");
		expect(gov.statusEnabled).toBe(true);
		show(vm, "h-meta");
		expect(vm.getStatusGovernance("v", "f")!.sortMode).toBe("status");
	});

	it("a clear (undefined) on one hierarchy clears only that hierarchy", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { sortMode: "alphabetical" });
		show(vm, "h-ex");
		vm.updateStatusGovernance("v", "f", { sortMode: "alphabetical" });
		vm.updateStatusGovernance("v", "f", { sortMode: undefined });
		expect(read(vm)).toEqual({});
		show(vm, "h-meta");
		expect(read(vm)).toEqual({ sortMode: "alphabetical" });
	});

	it("other governance fields still go to the row, not to a hierarchy", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { statusSetId: "other", sortMode: "alphabetical" });
		const row = vm.getNode("v", "f")!;
		expect(row.statusSetId).toBe("other");
		expect(row.hierarchies!.some((h) => "statusSetId" in h)).toBe(false);
	});

	it("the view root keeps its own sort", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", null, { sortMode: "alphabetical" });
		expect(vm.getStatusGovernance("v", null)!.sortMode).toBe("alphabetical");
		expect(vm.getView("v")!.sortMode).toBe("alphabetical");
	});

	it("a Folder with no hierarchy yet keeps the sort on the row, and it moves to the first hierarchy that is created", () => {
		// A row with no hierarchy and no child list yet (nothing was ever placed under it).
		const f = { id: "f", type: "meta", label: "F", sortMode: "alphabetical", sortReverse: true } as unknown as ViewNode;
		const vm = rig([f]);
		expect(read(vm)).toEqual({ sortMode: "alphabetical", sortReverse: true });
		vm.createHierarchy("v", "f", "Example 2", "meta");
		// Reading is unchanged: nothing re-sorts.
		expect(read(vm)).toEqual({ sortMode: "alphabetical", sortReverse: true });
		const row = vm.getNode("v", "f")!;
		expect(row.sortMode).toBeUndefined();
		const holders = row.hierarchies!.filter((h) => h.sortMode !== undefined);
		expect(holders).toHaveLength(1);
		expect(holders[0]).toBe(row.hierarchies![0]);
	});

	it("data written with the sort on the row reads as the shown hierarchy's sort after load, and a switch shows no sort", () => {
		const row = folder({ sortMode: "alphabetical", sortReverse: true });
		const vm = rig([row]);
		expect(vm.getNode("v", "f")!.sortMode).toBeUndefined();
		expect(vm.getNode("v", "f")!.hierarchies![0].sortMode).toBe("alphabetical");
		expect(read(vm)).toEqual({ sortMode: "alphabetical", sortReverse: true });
		show(vm, "h-ex");
		expect(read(vm)).toEqual({});
	});

	it("the Disk sort lives on the module and is its own", () => {
		const module_ = { id: "mod", type: "unit", ref: { kind: "folder", path: "FDE Play" }, children: [], hierarchies: [{ id: "h-meta", name: "Meta", type: "meta", children: [unit("a", "A.md")], sortMode: "alphabetical" }], shownHierarchyId: DISK_HIERARCHY_ID } as unknown as ViewNode;
		const vm = rig([module_]);
		expect(read(vm, "mod")).toEqual({});
		vm.updateStatusGovernance("v", "mod", { sortMode: "modified", sortReverse: true });
		expect(vm.getNode("v", "mod")!.diskSort).toEqual({ sortMode: "modified", sortReverse: true });
		expect(vm.getNode("v", "mod")!.hierarchies![0].sortMode).toBe("alphabetical");
		vm.switchHierarchy("v", "mod", "h-meta");
		expect(read(vm, "mod")).toEqual({ sortMode: "alphabetical" });
		vm.switchHierarchy("v", "mod", DISK_HIERARCHY_ID);
		expect(read(vm, "mod")).toEqual({ sortMode: "modified", sortReverse: true });
		// Clearing both leaves no empty object behind.
		setSortFields(vm.getNode("v", "mod")!, { sortMode: undefined, sortReverse: undefined });
		expect(vm.getNode("v", "mod")!.diskSort).toBeUndefined();
	});

	it("a duplicate carries each hierarchy's own sort, and editing the copy leaves the original alone", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { sortMode: "alphabetical" });
		show(vm, "h-ex");
		vm.updateStatusGovernance("v", "f", { sortMode: "modified", sortReverse: true });
		const clone = vm.duplicateNode("v", "f")!;
		expect(clone.hierarchies!.map((h) => [h.sortMode, h.sortReverse])).toEqual([["alphabetical", undefined], ["modified", true], [undefined, undefined]]);
		expect(read(vm, clone.id)).toEqual({ sortMode: "modified", sortReverse: true });
		vm.updateStatusGovernance("v", clone.id, { sortMode: "time-added" });
		expect(read(vm, "f")).toEqual({ sortMode: "modified", sortReverse: true });
	});
});

describe("the render-time reads", () => {
	const manager = () => new StatusesManager([SET], [], () => {});

	it("the status governor chain still comes from the nodes, with the shown hierarchy's sort", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { sortMode: "status" });
		const row = vm.getNode("v", "f")!;
		const sm = manager();
		const governor = sm.findSortGovernor([row])!;
		expect(governor).not.toBeNull();
		expect(governor.statusSetId).toBe("set");
		expect(governor.sortMode).toBe("status");
		// Same row, other hierarchy shown: still the governor (statuses live on the node), now with no sort.
		show(vm, "h-ex");
		const other = sm.findSortGovernor([vm.getNode("v", "f")!])!;
		expect(other.statusSetId).toBe("set");
		expect(other.sortMode).toBeUndefined();
	});

	it("activeSortFor reads the shown hierarchy: the indicator and the menu tick follow a switch", () => {
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { sortMode: "alphabetical", sortReverse: true });
		const row = () => vm.getNode("v", "f")!;
		const sm = manager();
		expect(activeSortFor(withShownSort(row()), sm.findSortGovernor([row()]))).toEqual({ mode: "alphabetical", reverse: true });
		show(vm, "h-ex");
		expect(activeSortFor(withShownSort(row()), sm.findSortGovernor([row()]))).toBeNull();
		show(vm, "h-api");
		expect(activeSortFor(withShownSort(row()), sm.findSortGovernor([row()]))).toBeNull();
		show(vm, "h-meta");
		expect(activeSortFor(withShownSort(row()), sm.findSortGovernor([row()]))).toEqual({ mode: "alphabetical", reverse: true });
	});

	it("a status governor's inherited sort-by-status still applies to a child folder through the chain", () => {
		const child = folder({ id: "child", statusEnabled: false });
		const parent = folder({ id: "p", sortMode: undefined, inheritToSubfolders: true });
		const vm = rig([parent]);
		vm.updateStatusGovernance("v", "p", { sortMode: "status" });
		const sm = manager();
		const governor = sm.findSortGovernor([vm.getNode("v", "p")!, child])!;
		expect(governor.sortMode).toBe("status");
		expect((governor as StatusGovernance & { id: string }).id).toBe("p");
	});

	it("withShownSort is read-only and leaves a row with no hierarchy unchanged", () => {
		const plain = { id: "x", type: "meta", label: "X", children: [], sortMode: "alphabetical" } as unknown as ViewNode;
		expect(withShownSort(plain)).toBe(plain);
		const vm = rig([folder()]);
		vm.updateStatusGovernance("v", "f", { sortMode: "alphabetical" });
		const wrapped = withShownSort(vm.getNode("v", "f")!);
		expect(wrapped.sortMode).toBe("alphabetical");
		expect(wrapped.id).toBe("f");
		expect(vm.getNode("v", "f")!.sortMode).toBeUndefined();
	});
});
