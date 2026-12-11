/** Hierarchies per item (PR-3): the one removal rule, driven through the real `ViewsManager` (`unplaceNode` and
 * `deleteMetaFolder`) over a table of shown hierarchy x other hierarchies. The expected lists are computed here from
 * the rule's own statement, not from the implementation:
 *  - a shown Meta hierarchy lifts into the removed row's slot, in order;
 *  - every other Meta hierarchy's items go to the inbox (they are simply no longer placed);
 *  - source rows are deleted, and what was hand-placed under them goes to the inbox;
 *  - Disk rows are dropped and nothing lifts;
 *  - a unit also placed elsewhere in the view stays placed and does not reach the inbox. */
import { describe, expect, it } from "vitest";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import { removalConfirmMessage } from "../../src/removal-confirm";
import { PLACEHOLDER_ROW_KIND } from "../../src/types";
import type { Hierarchy, UnitRef, View, ViewNode } from "../../src/types";

const ROW = "R";
type Shown = "meta" | "api" | "folder" | "markdown-table" | "csv" | "disk";
type Others = "none" | "empty-meta" | "non-empty-meta" | "sourced";
type Op = "unplaceNode" | "deleteMetaFolder";

const SHOWN: Shown[] = ["meta", "api", "folder", "markdown-table", "csv", "disk"];
const OTHERS: Others[] = ["none", "empty-meta", "non-empty-meta", "sourced"];
const OPS: Op[] = ["unplaceNode", "deleteMetaFolder"];

const file = (path: string): UnitRef => ({ kind: "file", path });
const unit = (id: string, path: string, extra: Record<string, unknown> = {}): ViewNode => ({ id, type: "unit", ref: file(path), children: [], ...extra }) as ViewNode;

/** The model of what a source hierarchy holds, so the expectations do not read the implementation back. */
interface SourceModel {
	/** Managed node ids (deleted with the hierarchy). */
	managed: string[];
	/** Nodes a user hand-placed under a managed row (go to the inbox). */
	handPlaced: string[];
	/** Synthetic rows (no node), and how many carry a status or a note. */
	synthetic: number;
	withStatus: number;
	withNote: number;
}

function sourceHierarchy(type: "api" | "folder" | "markdown-table" | "csv", prefix: string): { h: Hierarchy; model: SourceModel } {
	if (type === "folder") {
		const managed = unit(`${prefix}-m1`, `Proj/${prefix}.md`, { folderSourceManaged: true, folderSourceOwnerId: ROW, explicitStatusId: "done", children: [unit(`${prefix}-h1`, `Hand/${prefix}.md`)] });
		const h = { id: `h-${prefix}`, name: "Folder", type: "folder", children: [managed], folderSource: { type: "folder", location: "inside", path: "Proj", showFiles: true, showFolders: true } } as unknown as Hierarchy;
		return { h, model: { managed: [managed.id], handPlaced: [`${prefix}-h1`], synthetic: 0, withStatus: 1, withNote: 0 } };
	}
	const rows = {
		"1": { id: "1", label: "One", kind: PLACEHOLDER_ROW_KIND, explicitStatusId: "done" },
		"2": { id: "2", label: "Two", kind: PLACEHOLDER_ROW_KIND, explicitStatusId: "doing", noteRef: file("Notes/Two.md") },
		"3": { id: "3", label: "Three", kind: PLACEHOLDER_ROW_KIND },
	};
	const config =
		type === "api"
			? { apiSource: { type: "api", url: "https://api.example.com/items", method: "GET", mapping: { idField: "id", labelField: "name" }, mode: "merge", refreshOnViewLoad: false } }
			: type === "csv"
				? { csvSource: { type: "csv", path: "Data/boats.csv", mapping: { idField: "id", labelField: "name" }, mode: "merge" } }
				: { markdownTableSource: { type: "markdown-table", path: "Data/t.md", tableIndex: 0, mapping: { idField: "id", labelField: "name" }, mode: "merge" } };
	const names = { api: "API", csv: "CSV", "markdown-table": "Markdown Table" } as const;
	const h = { id: `h-${prefix}`, name: names[type], type, children: [], apiItemState: rows, apiItemOrder: ["1", "2", "3"], ...config } as unknown as Hierarchy;
	return { h, model: { managed: [], handPlaced: [], synthetic: 3, withStatus: 2, withNote: 1 } };
}

interface Case {
	vm: ViewsManager;
	/** Ids that must be lifted into the slot, in order. */
	lifted: string[];
	/** Hand-placed nodes that must have left the tree and not be placed anywhere (the inbox). */
	inbox: string[];
	/** Nodes that must have left the tree because they were source rows. */
	deleted: string[];
	/** A node of a non-lifting Meta hierarchy that is placed elsewhere in the view too: it stays placed. */
	stays: string[];
	models: SourceModel[];
	nonLiftingMetaItems: number;
	nonLiftingMetaNames: string[];
}

function build(shown: Shown, others: Others): Case {
	const hierarchies: Hierarchy[] = [];
	const models: SourceModel[] = [];
	const addSource = (type: "api" | "folder" | "markdown-table" | "csv", prefix: string): string => {
		const { h, model } = sourceHierarchy(type, prefix);
		hierarchies.push(h);
		models.push(model);
		return h.id;
	};
	let shownId: string;
	let lifted: string[] = [];
	if (shown === "meta") {
		shownId = "h-meta";
		lifted = ["s1", "s2"];
		hierarchies.push({ id: shownId, name: "Meta", type: "meta", children: [unit("s1", "S/1.md"), unit("s2", "S/2.md")] } as Hierarchy);
	} else if (shown === "disk") {
		// Disk is derived, never a stored hierarchy: a module row shows it through the reserved id. Its rows are
		// not placed anywhere (a later PR fills them), so the state it holds is the row's own `diskSort`.
		shownId = DISK_HIERARCHY_ID;
	} else {
		shownId = addSource(shown, "shown");
	}
	let nonLiftingMetaItems = 0;
	const nonLiftingMetaNames: string[] = [];
	const inbox: string[] = [];
	const stays: string[] = [];
	let elsewhere: ViewNode | null = null;
	if (others === "empty-meta") {
		hierarchies.push({ id: "h-empty", name: "Empty", type: "meta", children: [] } as Hierarchy);
	} else if (others === "non-empty-meta") {
		hierarchies.push({ id: "h-ex2", name: "Example 2", type: "meta", children: [unit("o1", "O/1.md"), unit("o2", "O/2.md")] } as Hierarchy);
		nonLiftingMetaItems = 1; // o2 is placed elsewhere in the view, so only o1 reaches the inbox
		nonLiftingMetaNames.push("Example 2");
		inbox.push("o1");
		stays.push("o2");
		elsewhere = unit("elsewhere", "O/2.md");
	} else if (others === "sourced") {
		addSource(shown === "folder" ? "csv" : "folder", "other");
	}
	// Hand-placed rows under managed rows go to the inbox with the source rows deleted.
	for (const model of models) inbox.push(...model.handPlaced);
	// An Atlas hierarchy that is shown beside a lifting one still goes to the inbox when it is not the shown one.
	const row = (
		shown === "disk"
			? { id: ROW, type: "unit", ref: { kind: "folder", path: "Trip" }, children: [], hierarchies, shownHierarchyId: shownId, diskSort: { sortMode: "alphabetical" } }
			: { id: ROW, type: "meta", label: "Trip", hierarchies, shownHierarchyId: shownId }
	) as unknown as ViewNode;
	const root = [unit("before", "B/b.md"), row, unit("after", "A/a.md"), ...(elsewhere ? [elsewhere] : [])];
	const view: View = { id: "v", name: "V", root, inboxMode: "view" };
	const vm = new ViewsManager(new App() as never, [view], "v", () => {});
	return {
		vm,
		lifted,
		inbox,
		deleted: models.flatMap((m) => m.managed),
		stays,
		models,
		nonLiftingMetaItems,
		nonLiftingMetaNames,
	};
}

const ids = (nodes: ViewNode[]) => nodes.map((n) => n.id);

describe("removal rule: table over shown hierarchy x other hierarchies x operation", () => {
	for (const shown of SHOWN) {
		for (const others of OTHERS) {
			for (const op of OPS) {
				it(`shown ${shown}, others ${others}, ${op}`, () => {
					const c = build(shown, others);
					const before = ids(c.vm.getView("v")!.root);
					expect(before.slice(0, 3)).toEqual(["before", ROW, "after"]);

					// The confirmation the explorer would ask for, computed before anything changes.
					const impact = c.vm.describeRemoval("v", [ROW]);
					const sourceRows = c.models.reduce((n, m) => n + m.managed.length + m.synthetic, 0);
					const sourceStatuses = c.models.reduce((n, m) => n + m.withStatus, 0);
					const sourceNotes = c.models.reduce((n, m) => n + m.withNote, 0);
					const handPlaced = c.models.reduce((n, m) => n + m.handPlaced.length, 0);
					expect(impact.rows).toBe(sourceRows);
					expect(impact.rowsWithStatus).toBe(sourceStatuses);
					expect(impact.rowsWithNote).toBe(sourceNotes);
					expect(impact.placedItems).toBe(handPlaced);
					expect(impact.inboxItems).toBe(c.nonLiftingMetaItems);
					expect(impact.inboxHierarchyNames).toEqual(c.nonLiftingMetaNames);
					expect(impact.lifted).toBe(c.lifted.length);
					expect(impact.needsConfirm).toBe(sourceRows > 0 || c.nonLiftingMetaItems > 0 || c.stays.length > 0);

					const message = removalConfirmMessage({
						verb: op === "unplaceNode" ? "Remove" : "Delete",
						names: ["Trip"],
						sourcedNames: [],
						impact,
						keepSourceWording: false,
					});
					if (impact.needsConfirm) {
						expect(message).not.toBeNull();
						expect(message).toContain("Nothing on disk changes.");
						if (sourceRows > 0) expect(message).toContain(`${sourceRows} data-source ${sourceRows === 1 ? "row" : "rows"} deleted`);
						if (sourceStatuses > 0) expect(message).toContain(`${sourceStatuses} with ${sourceStatuses === 1 ? "a status" : "statuses"}`);
						if (handPlaced > 0) expect(message).toContain(`${handPlaced} placed ${handPlaced === 1 ? "item goes" : "items go"} to the inbox`);
						if (c.nonLiftingMetaItems > 0) expect(message).toContain(`${c.nonLiftingMetaItems} item goes to the inbox ("Example 2")`);
					} else {
						expect(message).toBeNull();
					}
					// Describing a removal changes nothing.
					expect(ids(c.vm.getView("v")!.root)).toEqual(before);

					// Delete folder is for Folders only: a module row (the only row that shows Disk) is removed, not deleted.
					if (shown === "disk" && op === "deleteMetaFolder") {
						expect(c.vm.deleteMetaFolder("v", ROW)).toBeNull();
						expect(ids(c.vm.getView("v")!.root)).toEqual(before);
						return;
					}
					const result = c.vm[op]("v", ROW);
					expect(result).not.toBeNull();

					const root = c.vm.getView("v")!.root;
					const expectedRoot = ["before", ...c.lifted, "after", ...(others === "non-empty-meta" ? ["elsewhere"] : [])];
					expect(ids(root)).toEqual(expectedRoot);
					expect(c.vm.getNode("v", ROW)).toBeNull();
					expect(result!.liftedIds).toEqual(c.lifted);
					expect(result!.removedNodeIds).toContain(ROW);
					for (const id of c.lifted) expect(result!.removedNodeIds).not.toContain(id);

					// Source rows are deleted; hand-placed rows under them and other Meta items are no longer placed.
					for (const id of c.deleted) {
						expect(c.vm.getNode("v", id)).toBeNull();
						expect(result!.removedNodeIds).toContain(id);
					}
					for (const id of c.inbox) {
						expect(c.vm.getNode("v", id)).toBeNull();
						expect(result!.removedNodeIds).toContain(id);
					}
					// A unit placed elsewhere in the view stays placed and is not an inbox row.
					for (const id of c.stays) {
						expect(result!.removedNodeIds).toContain(id);
						expect(c.vm.isPlaced("v", file("O/2.md"))).toBe(true);
					}
					expect(c.vm.isPlaced("v", file("O/1.md"))).toBe(false);
					for (const hand of c.models.flatMap((m) => m.handPlaced)) expect(c.vm.isPlaced("v", file(`Hand/${hand.replace("-h1", "")}.md`))).toBe(false);
					// Lifted rows keep their place and their ref.
					for (const id of c.lifted) expect(c.vm.getNode("v", id)).not.toBeNull();
					// Disk rows are dropped with the row and nothing lifts.
					if (shown === "disk") expect(c.lifted).toEqual([]);
				});
			}
		}
	}
});

describe("removal rule: edge cases", () => {
	it("a row with one Meta hierarchy and a row in the pre-hierarchies shape remove exactly as before, with no confirmation", () => {
		const legacy = { id: "old", type: "meta", label: "Old", children: [unit("l1", "L/1.md"), unit("l2", "L/2.md")] } as ViewNode;
		const single = { id: "new", type: "meta", label: "New", hierarchies: [{ id: "h", name: "Meta", type: "meta", children: [unit("n1", "N/1.md")] }], shownHierarchyId: "h" } as unknown as ViewNode;
		const view: View = { id: "v", name: "V", root: [legacy, single], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		for (const id of ["old", "new"]) {
			const impact = vm.describeRemoval("v", [id]);
			expect(impact.needsConfirm).toBe(false);
			expect(removalConfirmMessage({ verb: "Remove", names: [id], sourcedNames: [], impact, keepSourceWording: true })).toBeNull();
		}
		vm.unplaceNode("v", "old");
		vm.unplaceNode("v", "new");
		expect(ids(vm.getView("v")!.root)).toEqual(["l1", "l2", "n1"]);
	});

	it("removing a source row that carries its own Meta items cannot lift them into its slot: they go to the inbox and the confirmation counts them", () => {
		const { h, model } = sourceHierarchy("folder", "src");
		const managed = h.children[0];
		// The managed row has its own Meta hierarchy (hand-placed rows may not sit inside a sourced list).
		(managed as unknown as { children?: ViewNode[] }).children = [];
		(managed as ViewNode).hierarchies = [{ id: "h-own", name: "Meta", type: "meta", children: [unit("x1", "X/1.md"), unit("x2", "X/2.md")] }];
		(managed as ViewNode).shownHierarchyId = "h-own";
		const row = { id: ROW, type: "meta", label: "Trip", hierarchies: [h], shownHierarchyId: h.id } as unknown as ViewNode;
		const view: View = { id: "v", name: "V", root: [row], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		expect(model.managed).toEqual(["src-m1"]);

		const impact = vm.describeRemoval("v", ["src-m1"]);
		expect(impact.needsConfirm).toBe(true);
		expect(impact.inboxItems).toBe(2);
		expect(impact.inboxHierarchyNames).toEqual(["Meta"]);
		expect(impact.lifted).toBe(0);

		const result = vm.unplaceNode("v", "src-m1")!;
		expect(result.liftedIds).toEqual([]);
		expect(vm.getNode("v", "x1")).toBeNull();
		expect(vm.getNode("v", "x2")).toBeNull();
		expect(vm.isPlaced("v", file("X/1.md"))).toBe(false);
		// Nothing hand-placed was put into the sourced list.
		expect(vm.getNode("v", ROW)!.hierarchies![0].children).toEqual([]);
	});

	it("removing a managed row lifts a row the same source manages that was nested under it into its slot; hand-placed rows go to the inbox", () => {
		const { h } = sourceHierarchy("folder", "src");
		const row = { id: ROW, type: "meta", label: "Trip", hierarchies: [h], shownHierarchyId: h.id } as unknown as ViewNode;
		const sibling = unit("src-m2", "Proj/other.md", { folderSourceManaged: true, folderSourceOwnerId: ROW });
		h.children.push(sibling);
		// A row the same source manages, nested by hand under the first managed row, next to a hand-placed one.
		const nestedManaged = unit("src-nested", "Proj/nested.md", { folderSourceManaged: true, folderSourceOwnerId: ROW });
		const managed = h.children[0];
		(managed as unknown as { children?: ViewNode[] }).children = [];
		managed.hierarchies = [{ id: "h-own", name: "Meta", type: "meta", children: [nestedManaged, unit("x1", "X/1.md")] }];
		managed.shownHierarchyId = "h-own";
		const view: View = { id: "v", name: "V", root: [row], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});

		const impact = vm.describeRemoval("v", ["src-m1"]);
		expect(impact.lifted).toBe(1);
		expect(impact.inboxItems).toBe(1);

		const result = vm.unplaceNode("v", "src-m1")!;
		expect(result.liftedIds).toEqual(["src-nested"]);
		expect(ids(vm.getNode("v", ROW)!.hierarchies![0].children)).toEqual(["src-nested", "src-m2"]);
		expect(vm.getNode("v", "src-nested")!.folderSourceManaged).toBe(true);
		expect(vm.getNode("v", "x1")).toBeNull();
		expect(vm.isPlaced("v", file("X/1.md"))).toBe(false);
		// Only the removed row is remembered; the lifted one is not, so it is never blocked from its source.
		expect(vm.getNode("v", ROW)!.hierarchies![0].folderSource!.removedRefs).toEqual(["file:Proj/src.md"]);
	});

	it("removing a managed source row still records its ref on the owner's removedRefs", () => {
		const { h } = sourceHierarchy("folder", "src");
		const row = { id: ROW, type: "meta", label: "Trip", hierarchies: [h], shownHierarchyId: h.id } as unknown as ViewNode;
		const view: View = { id: "v", name: "V", root: [row], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		vm.unplaceNode("v", "src-m1");
		expect(vm.getNode("v", ROW)!.hierarchies![0].folderSource!.removedRefs).toEqual(["file:Proj/src.md"]);
	});

	it("removing a row that holds its own Folder source does not record its own managed rows on a removed owner", () => {
		const { h } = sourceHierarchy("folder", "src");
		const row = { id: ROW, type: "meta", label: "Trip", hierarchies: [h], shownHierarchyId: h.id } as unknown as ViewNode;
		const view: View = { id: "v", name: "V", root: [row], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		const result = vm.unplaceNode("v", ROW)!;
		expect(result.removedNodeIds).toEqual(expect.arrayContaining([ROW, "src-m1", "src-h1"]));
		expect(vm.getView("v")!.root).toEqual([]);
	});

	it("two removals fired back to back, or a removal of a row already gone, lose or duplicate no items", () => {
		const c = build("meta", "non-empty-meta");
		const first = c.vm.unplaceNode("v", ROW);
		const second = c.vm.unplaceNode("v", ROW);
		expect(first).not.toBeNull();
		expect(second).toBeNull();
		expect(c.vm.deleteMetaFolder("v", ROW)).toBeNull();
		expect(ids(c.vm.getView("v")!.root)).toEqual(["before", "s1", "s2", "after", "elsewhere"]);
		// A lifted row removed after the parent is a normal single removal.
		expect(c.vm.unplaceNode("v", "s1")).not.toBeNull();
		expect(ids(c.vm.getView("v")!.root)).toEqual(["before", "s2", "after", "elsewhere"]);
	});

	it("a multi-selection is summed once per row, and a row selected twice or missing counts once", () => {
		const a = sourceHierarchy("csv", "a").h;
		const b = sourceHierarchy("api", "b").h;
		const rowA = { id: "A", type: "meta", label: "A", hierarchies: [a], shownHierarchyId: a.id } as unknown as ViewNode;
		const rowB = { id: "B", type: "meta", label: "B", hierarchies: [b], shownHierarchyId: b.id } as unknown as ViewNode;
		const view: View = { id: "v", name: "V", root: [rowA, rowB], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		const impact = vm.describeRemoval("v", ["A", "B", "A", "gone"]);
		expect(impact.rows).toBe(6);
		expect(impact.rowsWithStatus).toBe(4);
		expect(impact.rowsWithNote).toBe(2);
		expect(impact.holdsLiveSource).toBe(true);
	});

	it("a stored Disk hierarchy that is not shown does not stop the shown Meta hierarchy lifting, in either stored order", () => {
		for (const order of ["disk-first", "meta-first"] as const) {
			const disk = { id: "h-disk", name: "Disk", type: "disk", children: [unit("d1", "Trip/d1.md")] } as unknown as Hierarchy;
			const meta = { id: "h-meta", name: "Meta", type: "meta", children: [unit("a", "S/a.md"), unit("b", "S/b.md")] } as Hierarchy;
			const row = { id: ROW, type: "unit", ref: { kind: "folder", path: "Trip" }, children: [] } as unknown as ViewNode;
			const view: View = { id: "v", name: "V", root: [unit("before", "B/b.md"), row, unit("after", "A/a.md")], inboxMode: "view" };
			const vm = new ViewsManager(new App() as never, [view], "v", () => {});
			// Loading drops a stored Disk hierarchy, so it is stored after the manager is built, as Duplicate's tests do.
			const stored = vm.getNode("v", ROW)!;
			stored.hierarchies = order === "disk-first" ? [disk, meta] : [meta, disk];
			stored.shownHierarchyId = "h-meta";
			expect(vm.describeRemoval("v", [ROW]).lifted).toBe(2);
			const result = vm.unplaceNode("v", ROW)!;
			expect(result.liftedIds).toEqual(["a", "b"]);
			expect(ids(vm.getView("v")!.root)).toEqual(["before", "a", "b", "after"]);
			expect(vm.isPlaced("v", file("Trip/d1.md"))).toBe(false);
		}
	});

	it("a stored Disk hierarchy that is the shown one lifts nothing and sends the Meta rows to the inbox", () => {
		const disk = { id: "h-disk", name: "Disk", type: "disk", children: [] } as unknown as Hierarchy;
		const meta = { id: "h-meta", name: "Meta", type: "meta", children: [unit("a", "S/a.md")] } as Hierarchy;
		const row = { id: ROW, type: "unit", ref: { kind: "folder", path: "Trip" }, children: [] } as unknown as ViewNode;
		const view: View = { id: "v", name: "V", root: [row], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		const stored = vm.getNode("v", ROW)!;
		stored.hierarchies = [meta, disk];
		stored.shownHierarchyId = "h-disk";
		const result = vm.unplaceNode("v", ROW)!;
		expect(result.liftedIds).toEqual([]);
		expect(vm.getView("v")!.root).toEqual([]);
		expect(vm.isPlaced("v", file("S/a.md"))).toBe(false);
	});

	it("unplaceUnit returns the removed rows that held a data source, for the caller to clear their device-local state", () => {
		const { h } = sourceHierarchy("api", "api");
		const holder = unit("holder", "U/1.md", { hierarchies: [h], shownHierarchyId: h.id });
		const lifter = unit("lifter", "U/1.md", {
			hierarchies: [{ id: "hm", name: "Meta", type: "meta", children: [unit("kid", "K/1.md")] }],
			shownHierarchyId: "hm",
		});
		const view: View = { id: "v", name: "V", root: [holder, lifter], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		expect(vm.unplaceUnit("v", file("U/1.md"))).toEqual(["holder"]);
		expect(ids(vm.getView("v")!.root)).toEqual(["kid"]);
		expect(vm.unplaceUnit("v", file("U/1.md"))).toEqual([]);
	});

	it("unplaceUnit follows the same rule for every placement of a unit", () => {
		const u = unit("u1", "U/1.md", {
			hierarchies: [
				{ id: "hm", name: "Meta", type: "meta", children: [unit("c1", "C/1.md")] },
				{ id: "hx", name: "Example 2", type: "meta", children: [unit("c2", "C/2.md")] },
			],
			shownHierarchyId: "hm",
		});
		const view: View = { id: "v", name: "V", root: [u], inboxMode: "view" };
		const vm = new ViewsManager(new App() as never, [view], "v", () => {});
		vm.unplaceUnit("v", file("U/1.md"));
		expect(ids(vm.getView("v")!.root)).toEqual(["c1"]);
		expect(vm.isPlaced("v", file("C/2.md"))).toBe(false);
	});
});
