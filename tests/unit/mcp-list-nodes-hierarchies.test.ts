import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DISK_HIERARCHY_ID, ensureMetaHierarchy, setSortFields } from "../../src/hierarchies";
import { ROW_CAP } from "../../src/row-cap";
import type { ViewNode } from "../../src/types";
import { HierarchyRig, ListedHierarchy, ListedNode, placeFolderHierarchy, placeModule, rig } from "./mcp-hierarchy-rig";

/**
 * PR-13 (G12): `list_nodes` returns `hierarchies: [{ name, type, shown, children }]` per node, lists a module's Disk by
 * the depth setting, the hide list and the 500-row cap, and every id and path resolves in every hierarchy of an item.
 * Real tool handlers over a real `ViewsManager` and the mocked vault.
 */

const FILES = ["Proj/a.md", "Proj/b.md", "Proj/Sub/c.md", "Proj/Sub/Deep/d.md", "loose.md"];
const FOLDERS = ["Proj", "Proj/Sub", "Proj/Sub/Deep"];

const paths = (rows: ListedNode[]): string[] => rows.map((n) => n.ref!.path);
const hierarchyOf = (n: ListedNode, name: string): ListedHierarchy => n.hierarchies.find((h) => h.name === name)!;

describe("G12 — list_nodes returns each node's hierarchies in popup order", () => {
	it("a module lists Disk first, then its stored hierarchies in creation order, and the flat `children` is gone", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		ensureMetaHierarchy(r.vm.getNode(r.view.id, mod.id)!);
		r.vm.createHierarchy(r.view.id, mod.id, "Reading", "meta");
		r.addNode({ path: "loose.md", parentNodeId: mod.id, hierarchy: "Reading" });
		const [node] = r.listNodes().nodes;
		expect(node.hierarchies.map((h) => [h.name, h.type, h.shown])).toEqual([
			["Disk", "disk", false],
			["Meta", "meta", true],
			["Reading", "meta", false],
		]);
		expect("children" in node).toBe(false);
		expect(paths(hierarchyOf(node, "Reading").children)).toEqual(["loose.md"]);
	});

	it("a block or file with nothing under it has no hierarchies, and a folder row with children has one Meta", () => {
		const r = rig({ files: FILES, folders: FOLDERS, root: [{ id: "f", type: "meta", label: "F" } as ViewNode] });
		r.vm.placeUnit(r.view.id, { kind: "file", path: "loose.md" }, null);
		expect(r.listNodes().nodes.find((n) => n.ref?.path === "loose.md")!.hierarchies).toEqual([]);
		r.addNode({ path: "Proj/a.md", parentNodeId: "f" });
		const f = r.listNodes().nodes.find((n) => n.id === "f")!;
		expect(f.hierarchies.map((h) => [h.name, h.type, h.shown])).toEqual([["Meta", "meta", true]]);
	});

	it("parentNodeId with a hierarchy returns only that hierarchy's children, with its identity", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const reply = r.listNodes({ parentNodeId: mod.id, hierarchy: "disk" });
		expect(reply.hierarchy).toEqual({ name: "Disk", type: "disk", shown: false });
		expect(paths(reply.nodes)).toEqual(["Proj/Sub", "Proj/a.md", "Proj/b.md"]);
	});

	it("a node with one hierarchy needs no name; a module (Disk only) lists its Disk with none", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		expect(paths(r.listNodes({ parentNodeId: mod.id }).nodes)).toEqual(["Proj/Sub", "Proj/a.md", "Proj/b.md"]);
	});
});

describe("G12 — a Disk hierarchy honours the depth setting and the hide list", () => {
	it("One level (the default) lists the direct children, folders first, with no nested rows", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const rows = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes;
		expect(paths(rows)).toEqual(["Proj/Sub", "Proj/a.md", "Proj/b.md"]);
		expect(rows.every((n) => n.type === "disk-item" && n.hierarchies.length === 0)).toBe(true);
	});

	it("All levels on the module lists the whole subtree, nested under each folder row", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		expect(r.vm.setDiskDepth(r.view.id, mod.id, "Proj", "all")).toBe(true);
		const rows = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes;
		const sub = rows.find((n) => n.ref!.path === "Proj/Sub")!;
		expect(paths(hierarchyOf(sub, "Disk").children)).toEqual(["Proj/Sub/Deep", "Proj/Sub/c.md"]);
		const deep = hierarchyOf(sub, "Disk").children[0];
		expect(paths(hierarchyOf(deep, "Disk").children)).toEqual(["Proj/Sub/Deep/d.md"]);
	});

	it("a folder row set to One level lists its own children, and Off lists nothing", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		r.vm.setDiskDepth(r.view.id, mod.id, "Proj/Sub", "one");
		const sub = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes.find((n) => n.ref!.path === "Proj/Sub")!;
		expect(paths(hierarchyOf(sub, "Disk").children)).toEqual(["Proj/Sub/Deep", "Proj/Sub/c.md"]);
		r.vm.setDiskDepth(r.view.id, mod.id, "Proj/Sub", "off");
		const off = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes.find((n) => n.ref!.path === "Proj/Sub")!;
		expect(off.hierarchies).toEqual([]);
	});

	it("listing a Disk folder row by id returns its children", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		r.vm.setDiskDepth(r.view.id, mod.id, "Proj/Sub", "one");
		const sub = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes.find((n) => n.ref!.path === "Proj/Sub")!;
		const reply = r.listNodes({ parentNodeId: sub.id, hierarchy: "Disk" });
		expect(paths(reply.nodes)).toEqual(["Proj/Sub/Deep", "Proj/Sub/c.md"]);
	});

	it("a hidden row is left out, and listed (marked hidden) only with Show hidden on for that module", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		r.hidden.add("Proj/b.md");
		expect(paths(r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes)).toEqual(["Proj/Sub", "Proj/a.md"]);
		r.showHidden.add("Proj");
		const shown = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes;
		expect(paths(shown)).toEqual(["Proj/Sub", "Proj/a.md", "Proj/b.md"]);
		expect(shown.find((n) => n.ref!.path === "Proj/b.md")!.hidden).toBe(true);
	});

	it("a Disk read never writes: the stored tree is unchanged by listing", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const before = JSON.stringify(r.vm.getViews());
		r.listNodes();
		r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" });
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});
});

describe("G12 — the 500-row cap on Disk", () => {
	const many = (n: number): string[] => Array.from({ length: n }, (_v, i) => `Big/f${String(i).padStart(4, "0")}.md`);

	it.each([
		[499, 499, undefined],
		[1200, 500, 700],
	])("%i rows list %i and omit %s", (count, listed, omitted) => {
		const r = rig({ files: many(count), folders: ["Big"] });
		const mod = placeModule(r, "Big");
		const reply = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" });
		expect(reply.nodes).toHaveLength(listed);
		expect(reply.omitted).toBe(omitted);
		expect(reply.truncated).toBe(omitted === undefined ? undefined : true);
	});

	it("exactly 500 rows is not truncated", () => {
		const r = rig({ files: many(ROW_CAP), folders: ["Big"] });
		const mod = placeModule(r, "Big");
		const reply = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" });
		expect(reply.nodes).toHaveLength(ROW_CAP);
		expect(reply.truncated).toBeUndefined();
		expect(reply.omitted).toBeUndefined();
	});

	it("501 rows is cut at 500 and flagged with the count omitted", () => {
		const r = rig({ files: many(ROW_CAP + 1), folders: ["Big"] });
		const mod = placeModule(r, "Big");
		const reply = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" });
		expect(reply.nodes).toHaveLength(ROW_CAP);
		expect(reply.truncated).toBe(true);
		expect(reply.omitted).toBe(1);
		const inTree = hierarchyOf(r.listNodes().nodes[0], "Disk");
		expect(inTree.children).toHaveLength(ROW_CAP);
		expect(inTree.truncated).toBe(true);
		expect(inTree.omitted).toBe(1);
	});

	it("the cut follows the folder's own sort (Z-A here), after the hide list", () => {
		const r = rig({ files: many(ROW_CAP + 3), folders: ["Big"] });
		const mod = placeModule(r, "Big");
		r.hidden.add("Big/f0502.md");
		r.vm.switchHierarchy(r.view.id, mod.id, DISK_HIERARCHY_ID);
		setSortFields(r.vm.getNode(r.view.id, mod.id)!, { sortMode: "alphabetical", sortReverse: true });
		const reply = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" });
		// 503 files, one hidden: 502 listed, the two the cap cuts are the last two in Z-A order.
		expect(reply.omitted).toBe(2);
		expect(reply.nodes[0].ref!.path).toBe("Big/f0501.md");
		expect(reply.nodes.map((n) => n.ref!.path)).not.toContain("Big/f0502.md");
	});
});

describe("G12 — a node id or path resolves in every hierarchy, and a clash is refused naming each", () => {
	function twoRows(): { r: HierarchyRig; modId: string; metaRowId: string; diskRowId: string } {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const added = r.addNode({ path: "Proj/a.md", parentNodeId: mod.id }) as { nodeId: string };
		const disk = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes.find((n) => n.ref!.path === "Proj/a.md")!;
		return { r, modId: mod.id, metaRowId: added.nodeId, diskRowId: disk.id };
	}

	it("a path matching a Disk row and a Meta row of the same file is ambiguous and lists each id with its hierarchy", () => {
		const { r, metaRowId, diskRowId } = twoRows();
		let message = "";
		try {
			r.getStatus({ path: "Proj/a.md" });
		} catch (err) {
			message = (err as Error).message;
		}
		expect(message).toContain(`nodeId "${metaRowId}"`);
		expect(message).toContain(`nodeId "${diskRowId}"`);
		expect(message).toContain('in hierarchy "Meta"');
		expect(message).toContain('in hierarchy "Disk"');
	});

	it("a Meta row in a hierarchy that is not shown still resolves by id and by path", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		ensureMetaHierarchy(r.vm.getNode(r.view.id, mod.id)!);
		r.vm.createHierarchy(r.view.id, mod.id, "Reading", "meta");
		r.vm.switchHierarchy(r.view.id, mod.id, DISK_HIERARCHY_ID);
		const added = r.addNode({ path: "loose.md", parentNodeId: mod.id, hierarchy: "Reading" }) as { nodeId: string };
		expect(() => r.getStatus({ nodeId: added.nodeId })).not.toThrow();
		expect(() => r.getStatus({ path: "loose.md" })).not.toThrow();
	});

	it("a Disk row is addressed by its own id and reads as having no explicit status until one is set", () => {
		const { r, diskRowId } = twoRows();
		expect(r.getStatus({ nodeId: diskRowId }).explicitStatusId).toBeNull();
	});
});

describe("G12 — status on a Disk row", () => {
	it("set_node_status on a Disk row's id is stored under the module, and list_nodes and get_node_status read it back", () => {
		const set = { id: "set-1", name: "Work", statuses: [{ id: "s-todo", label: "Todo", color: "#111111" }, { id: "s-done", label: "Done", color: "#222222" }], defaultStatusId: "s-todo" };
		const r = rig({ files: FILES, folders: FOLDERS, statusSets: [set] });
		const mod = placeModule(r, "Proj");
		const live = r.vm.getNode(r.view.id, mod.id)!;
		live.statusEnabled = true;
		live.statusSetId = "set-1";
		const disk = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes.find((n) => n.ref!.path === "Proj/a.md")!;
		expect(disk.resolvedStatus).toMatchObject({ id: "s-todo" });
		r.setStatus({ nodeId: disk.id, statusLabel: "Done" });
		expect(r.vm.getDiskRowState(r.view.id, mod.id, "Proj/a.md")).toEqual({ explicitStatusId: "s-done" });
		const again = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes.find((n) => n.ref!.path === "Proj/a.md")!;
		expect(again.explicitStatusId).toBe("s-done");
		expect(r.getStatus({ nodeId: disk.id }).explicitStatusId).toBe("s-done");
	});
});

describe("G12 — remove_node follows the removal rule and reports sentToInbox", () => {
	function scene(shown: "meta" | "disk") {
		const r = rig({ files: [...FILES, "Proj/x.md", "Proj/y.md"], folders: FOLDERS });
		const holder = r.vm.placeUnit(r.view.id, { kind: "folder", path: "Proj" }, null)!;
		const meta = ensureMetaHierarchy(r.vm.getNode(r.view.id, holder.id)!) as unknown as { id: string };
		const other = r.vm.createHierarchy(r.view.id, holder.id, "Reading", "meta");
		if (!other.ok) throw new Error("rig");
		const a = r.addNode({ path: "Proj/x.md", parentNodeId: holder.id, hierarchy: "Meta" }) as { nodeId: string };
		const b = r.addNode({ path: "Proj/y.md", parentNodeId: holder.id, hierarchy: "Reading" }) as { nodeId: string };
		r.vm.switchHierarchy(r.view.id, holder.id, shown === "disk" ? DISK_HIERARCHY_ID : meta.id);
		return { r, holderId: holder.id, a: a.nodeId, b: b.nodeId };
	}

	it("with Meta shown: its items lift into the old slot and the other Meta's items go to the inbox, named by hierarchy", () => {
		const { r, holderId, a, b } = scene("meta");
		const reply = r.removeNode({ nodeId: holderId });
		expect(reply.liftedChildIds).toEqual([a]);
		expect(reply.sentToInbox).toEqual([{ hierarchy: "Reading", ref: { kind: "file", path: "Proj/y.md" }, label: null }]);
		expect(r.view.root.map((n) => n.id)).toEqual([a]);
		expect(r.vm.getNode(r.view.id, b)).toBeNull();
	});

	it("with Disk shown: nothing lifts, and every Meta hierarchy's items go to the inbox", () => {
		const { r, holderId } = scene("disk");
		const reply = r.removeNode({ nodeId: holderId });
		expect(reply.liftedChildIds).toEqual([]);
		expect(reply.sentToInbox.map((e) => [e.hierarchy, e.ref.kind === "file" ? e.ref.path : ""]).sort()).toEqual([
			["Meta", "Proj/x.md"],
			["Reading", "Proj/y.md"],
		]);
		expect(r.view.root).toEqual([]);
	});

	it("a unit still placed elsewhere in the view is not reported as sent to the inbox", () => {
		const { r, holderId } = scene("meta");
		r.vm.placeUnit(r.view.id, { kind: "file", path: "Proj/y.md" }, null);
		expect(r.removeNode({ nodeId: holderId }).sentToInbox).toEqual([]);
	});

	it("removing a plain row reports an empty sentToInbox and keeps the older reply fields", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const row = r.vm.placeUnit(r.view.id, { kind: "file", path: "loose.md" }, null)!;
		const reply = r.removeNode({ nodeId: row.id });
		expect(reply).toMatchObject({ removedNodeId: row.id, liftedChildIds: [], sourceRemoved: false, sentToInbox: [] });
	});

	it("removing a Disk row id is refused: Disk rows are read-only", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const disk = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes[0];
		expect(() => r.removeNode({ nodeId: disk.id })).toThrow(/Disk rows are read-only/);
	});

});

describe("G12 — the 500-row cap on a Folder hierarchy, cut as the tree cuts it", () => {
	const many = (n: number, dir = "Big"): string[] => Array.from({ length: n }, (_v, i) => `${dir}/f${String(i).padStart(4, "0")}.md`);
	const folderRows = (r: HierarchyRig, hostId: string): { reply: ReturnType<HierarchyRig["listNodes"]>; rows: ListedNode[] } => {
		const reply = r.listNodes({ parentNodeId: hostId, hierarchy: "Src" });
		return { reply, rows: reply.nodes };
	};

	it.each([
		[499, 499, undefined],
		[500, 500, undefined],
		[501, 500, 1],
		[1200, 500, 700],
	])("%i stored rows list %i, omitted %s", (count, listed, omitted) => {
		const r = rig({ files: ["Host.md", ...many(count)], folders: ["Big"] });
		const { hostId } = placeFolderHierarchy(r, "Host.md");
		const { reply, rows } = folderRows(r, hostId);
		expect(rows).toHaveLength(listed);
		expect(reply.truncated).toBe(omitted === undefined ? undefined : true);
		expect(reply.omitted).toBe(omitted);
		// The same cut is on the node's own entry in the whole-tree listing.
		const entry = hierarchyOf(r.listNodes().nodes.find((n) => n.id === hostId)!, "Src");
		expect(entry.children).toHaveLength(listed);
		expect(entry.omitted).toBe(omitted);
	});

	it("the cut is the first 500 of the hierarchy's own sort, taken after hidden rows are dropped", () => {
		const set = { id: "set-1", name: "Work", statuses: [{ id: "s-todo", label: "Todo", color: "#111111" }, { id: "s-done", label: "Done", color: "#222222", isCompleted: true }], defaultStatusId: "s-todo" };
		const r = rig({ files: ["Host.md", ...many(ROW_CAP + 3)], folders: ["Big"], statusSets: [set] });
		const { hostId, hierarchyId } = placeFolderHierarchy(r, "Host.md");
		const host = r.vm.getNode(r.view.id, hostId)!;
		host.statusEnabled = true;
		host.statusSetId = "set-1";
		host.hideCompleted = true;
		// Z-A in the Folder hierarchy's own sort, and the row that would sort first is done and so hidden.
		setSortFields(host, { sortMode: "alphabetical", sortReverse: true });
		const first = (hierarchyOf(r.listNodes().nodes.find((n) => n.id === hostId)!, "Src").children.find((n) => n.ref!.path === "Big/f0502.md"))!;
		r.setStatus({ nodeId: first.id, statusLabel: "Done" });
		const { reply, rows } = folderRows(r, hostId);
		expect(hierarchyId).toBe("h-src");
		// 503 rows, one hidden: 502 count, so 2 are omitted and they are the last two in Z-A order, never the hidden one.
		expect(reply.omitted).toBe(2);
		expect(rows[0].ref!.path).toBe("Big/f0501.md");
		expect(rows.map((n) => n.ref!.path)).not.toContain("Big/f0502.md");
		expect(rows.map((n) => n.ref!.path)).not.toContain("Big/f0000.md");
		expect(rows.at(-1)!.ref!.path).toBe("Big/f0002.md");
	});

	it("a row the source's YAML rules hide takes no slot and is not counted", () => {
		const r = rig({ files: ["Host.md", ...many(ROW_CAP + 5)], folders: ["Big"] });
		const { hostId } = placeFolderHierarchy(r, "Host.md");
		const hiddenIds = new Set(
			r.vm
				.getNode(r.view.id, hostId)!
				.hierarchies!.flatMap((h) => h.children)
				.slice(0, 5)
				.map((n) => n.id)
		);
		const hide = vi.spyOn(r.vm, "managedRowFilterState").mockImplementation((_viewId, node) => (hiddenIds.has(node.id) ? "hidden" : "visible"));
		const reply = r.listNodes({ parentNodeId: hostId, hierarchy: "Src" });
		// 505 rows, 5 hidden: exactly 500 are left, so all 500 come back and nothing is flagged.
		expect(reply.nodes).toHaveLength(ROW_CAP);
		expect(reply.truncated).toBeUndefined();
		expect(reply.omitted).toBeUndefined();
		hide.mockRestore();
	});
});

describe("G12 — the rows a Folder hierarchy derives under a sub-folder row, by the slice-12 depth rule", () => {
	const many = (n: number): string[] => Array.from({ length: n }, (_v, i) => `Big/Sub/s${String(i).padStart(4, "0")}.md`);
	const subOf = (rows: ListedNode[]): ListedNode => rows.find((n) => n.ref!.path === "Big/Sub")!;

	it("a sub-folder row at the default depth (One level on the root) lists nothing under the Folder hierarchy", () => {
		const r = rig({ files: ["Host.md", "Big/a.md", ...many(3)], folders: ["Big", "Big/Sub"] });
		const { hostId } = placeFolderHierarchy(r, "Host.md");
		const sub = subOf(r.listNodes({ parentNodeId: hostId, hierarchy: "Src" }).nodes);
		// Only the row's own Disk (a module's, not shown): the Folder hierarchy lists nothing under it until the row has a depth.
		expect(sub.hierarchies.map((h) => h.name)).toEqual(["Disk"]);
	});

	it("a sub-folder row set to One level lists its own children under a hierarchy entry named like the Folder hierarchy", () => {
		const r = rig({ files: ["Host.md", "Big/a.md", ...many(3)], folders: ["Big", "Big/Sub"] });
		const { hostId, hierarchyId } = placeFolderHierarchy(r, "Host.md");
		expect(r.vm.setFolderDepth(r.view.id, hostId, hierarchyId, "Big/Sub", "one")).toBe(true);
		const sub = subOf(r.listNodes({ parentNodeId: hostId, hierarchy: "Src" }).nodes);
		// The row is a module too, so its Disk is still offered (and not shown) beside the rows the Folder hierarchy lists.
		expect(sub.hierarchies.map((h) => [h.name, h.type, h.shown])).toEqual([["Disk", "disk", false], ["Src", "folder", true]]);
		const derived = hierarchyOf(sub, "Src");
		expect(paths(derived.children)).toEqual(["Big/Sub/s0000.md", "Big/Sub/s0001.md", "Big/Sub/s0002.md"]);
		expect(derived.children.every((n) => n.type === "disk-item")).toBe(true);
	});

	it.each([
		[499, 499, undefined],
		[500, 500, undefined],
		[501, 500, 1],
		[1200, 500, 700],
	])("a %i-file sub-folder lists %i rows and flags %s omitted on that folder", (count, listed, omitted) => {
		const r = rig({ files: ["Host.md", "Big/a.md", ...many(count)], folders: ["Big", "Big/Sub"] });
		const { hostId, hierarchyId } = placeFolderHierarchy(r, "Host.md");
		r.vm.setFolderDepth(r.view.id, hostId, hierarchyId, "Big/Sub", "one");
		const sub = subOf(r.listNodes({ parentNodeId: hostId, hierarchy: "Src" }).nodes);
		const derived = hierarchyOf(sub, "Src");
		expect(derived.children).toHaveLength(listed);
		expect(derived.omitted).toBe(omitted);
		expect(derived.truncated).toBe(omitted === undefined ? undefined : true);
		// The sub-folder row listed by its own id gives the same rows, with the flag at the top of the reply.
		const direct = r.listNodes({ parentNodeId: sub.id, hierarchy: "Src" });
		expect(direct.nodes).toHaveLength(listed);
		expect(direct.omitted).toBe(omitted);
		expect(direct.hierarchy).toEqual({ name: "Src", type: "folder", shown: true });
	});

	it("All levels on the root lists the whole subtree, each folder cut on its own, in the sub-folder row's sort and hiding hidden files", () => {
		const r = rig({ files: ["Host.md", "Big/a.md", "Big/Sub/x.md", "Big/Sub/y.md", "Big/Sub/Deep/z.md"], folders: ["Big", "Big/Sub", "Big/Sub/Deep"] });
		r.hidden.add("Big/Sub/y.md");
		const { hostId, hierarchyId } = placeFolderHierarchy(r, "Host.md");
		r.vm.setFolderDepth(r.view.id, hostId, hierarchyId, "Big", "all");
		const sub = subOf(r.listNodes({ parentNodeId: hostId, hierarchy: "Src" }).nodes);
		const rows = hierarchyOf(sub, "Src").children;
		// y.md is on the hide list, so it is not listed at all; the folder comes first, as the tree draws it.
		expect(paths(rows)).toEqual(["Big/Sub/Deep", "Big/Sub/x.md"]);
		expect(paths(hierarchyOf(rows[0], "Src").children)).toEqual(["Big/Sub/Deep/z.md"]);
	});

	it("a derived row is addressable: its id sets and reads a status stored on the row holding the hierarchy", () => {
		const set = { id: "set-1", name: "Work", statuses: [{ id: "s-todo", label: "Todo", color: "#111111" }, { id: "s-done", label: "Done", color: "#222222" }], defaultStatusId: "s-todo" };
		const r = rig({ files: ["Host.md", "Big/a.md", ...many(2)], folders: ["Big", "Big/Sub"], statusSets: [set] });
		const { hostId, hierarchyId } = placeFolderHierarchy(r, "Host.md");
		r.vm.setFolderDepth(r.view.id, hostId, hierarchyId, "Big/Sub", "one");
		const host = r.vm.getNode(r.view.id, hostId)!;
		host.statusEnabled = true;
		host.statusSetId = "set-1";
		// The derived rows sit one level below the sub-folder row, so the host governs them only by inheriting down.
		host.inheritToSubfolders = true;
		const sub = subOf(r.listNodes({ parentNodeId: hostId, hierarchy: "Src" }).nodes);
		const row = hierarchyOf(sub, "Src").children[0];
		r.setStatus({ nodeId: row.id, statusLabel: "Done" });
		expect(r.vm.getDiskRowState(r.view.id, hostId, "Big/Sub/s0000.md", hierarchyId)).toEqual({ explicitStatusId: "s-done" });
		expect(r.getStatus({ nodeId: row.id }).explicitStatusId).toBe("s-done");
		const again = hierarchyOf(subOf(r.listNodes({ parentNodeId: hostId, hierarchy: "Src" }).nodes), "Src").children[0];
		expect(again.explicitStatusId).toBe("s-done");
	});

	it("an Outside-Vault Folder hierarchy lists its derived rows from the device's folder, by relative path, never an absolute one", () => {
		const root = mkdtempSync(join(tmpdir(), "atlas-mcp-outside-"));
		try {
			mkdirSync(join(root, "Sub"));
			writeFileSync(join(root, "Sub", "one.md"), "1");
			writeFileSync(join(root, "Sub", "two.md"), "2");
			writeFileSync(join(root, "top.md"), "t");
			const r = rig({ files: ["Host.md"] });
			const host = r.vm.placeUnit(r.view.id, { kind: "file", path: "Host.md" }, null)!;
			r.outsideRoots.set(host.id, root);
			const made = r.vm.createSourcedHierarchy(r.view.id, host.id, { id: "h-out", name: "Out", type: "folder", folderSource: { type: "folder", location: "outside", path: "", showFiles: true, showFolders: true, mode: "merge" }, children: [] });
			if (!made.ok) throw new Error(made.message);
			r.vm.refreshFolderSource(r.view.id, host.id, root);
			r.vm.setFolderDepth(r.view.id, host.id, made.id, "outside:/Sub", "one");
			const rows = r.listNodes({ parentNodeId: host.id, hierarchy: "Out" }).nodes;
			const sub = rows.find((n) => n.label === "Sub" || n.ref?.path === "Sub")!;
			expect(hierarchyOf(sub, "Out").children.map((n) => n.ref!.path)).toEqual(["Sub/one.md", "Sub/two.md"]);
			expect(JSON.stringify(r.listNodes())).not.toContain(root);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("G12 — Disk of a module whose folder is missing, and overlapping calls", () => {
	it("hierarchy: Disk on a module whose folder is gone from the vault returns an empty list, not an error", () => {
		const r = rig({ files: ["loose.md"], folders: [] });
		const mod = placeModule(r, "Gone");
		let reply: ReturnType<HierarchyRig["listNodes"]> | undefined;
		expect(() => (reply = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }))).not.toThrow();
		expect(reply!.nodes).toEqual([]);
		expect(reply!.truncated).toBeUndefined();
		// The whole-tree read lists the module with an empty Disk, too.
		expect(hierarchyOf(r.listNodes().nodes.find((n) => n.id === mod.id)!, "Disk").children).toEqual([]);
	});

	it("a Disk folder row whose folder vanished after it was listed is not found by its id, never listed as a partial folder", async () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		r.vm.setDiskDepth(r.view.id, mod.id, "Proj", "all");
		const sub = r.listNodes({ parentNodeId: mod.id, hierarchy: "Disk" }).nodes.find((n) => n.ref!.path === "Proj/Sub")!;
		await r.vault.delete(r.vault.getAbstractFileByPath("Proj/Sub")!, true);
		expect(() => r.listNodes({ parentNodeId: sub.id })).toThrow(/No node with id/);
	});

	it("two overlapping calls into two hierarchies of one item each land in their own hierarchy, in call order", async () => {
		const r = rig({ files: [...FILES, "Other/z.md"], folders: [...FOLDERS, "Other"] });
		const mod = placeModule(r, "Proj");
		const metaId = ensureMetaHierarchy(r.vm.getNode(r.view.id, mod.id)!).id;
		const reading = r.vm.createHierarchy(r.view.id, mod.id, "Reading", "meta");
		if (!reading.ok) throw new Error("rig");
		// Handlers are synchronous, so a call is never half done when the next one starts, whatever the event loop does.
		expect(r.tools.add.handler({ view: "Job Hunt", path: "loose.md", parentNodeId: mod.id, hierarchy: "Reading" })).not.toBeInstanceOf(Promise);
		const [one, two, listed] = await Promise.all([
			Promise.resolve().then(() => r.addNode({ path: "Other/z.md", parentNodeId: mod.id, hierarchy: "Meta" }) as { nodeId: string }),
			Promise.resolve().then(() => r.addNode({ path: "Proj/a.md", parentNodeId: mod.id, hierarchy: "Reading" }) as { nodeId: string }),
			Promise.resolve().then(() => r.listNodes({ parentNodeId: mod.id, hierarchy: "Reading" })),
		]);
		const holder = (id: string): string[] => r.vm.getNode(r.view.id, mod.id)!.hierarchies!.find((h) => h.id === id)!.children.map((n) => n.id);
		expect(holder(metaId)).toEqual([one.nodeId]);
		expect(holder(reading.id)).toHaveLength(2);
		expect(holder(reading.id)).toContain(two.nodeId);
		// The listing ran between the writes, never inside one: it saw one placed row or two, never a half-placed one.
		expect(listed.nodes.length).toBeGreaterThanOrEqual(1);
		expect(listed.nodes.length).toBeLessThanOrEqual(2);
	});
});
