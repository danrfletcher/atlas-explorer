import { describe, expect, it } from "vitest";
import { DISK_HIERARCHY_ID, ensureMetaHierarchy } from "../../src/hierarchies";
import type { ViewNode } from "../../src/types";
import { HierarchyRig, placeModule, rig } from "./mcp-hierarchy-rig";

/**
 * PR-13 (G12): the `hierarchy` argument on `add_node`, `move_node`, `create_folder` and `list_nodes`, table-driven across
 * the selection rules — zero, one and many hierarchies, case, an unknown name, Disk, data-source hierarchies, Meta shown
 * or not — through the real tool handlers, a real `ViewsManager` and the mocked vault.
 */

const FILES = ["Proj/a.md", "Proj/b.md", "Other/z.md", "loose.md"];
const FOLDERS = ["Proj", "Other"];

const MAPPING = { idField: "id", labelField: "name" };
const SOURCES: Record<string, Record<string, unknown>> = {
	api: { apiSource: { type: "api", url: "https://api.example.com/items", method: "GET", mapping: MAPPING, mode: "merge", refreshOnViewLoad: false } },
	csv: { csvSource: { type: "csv", path: "Boats.csv", mapping: MAPPING, mode: "merge" } },
	"markdown-table": { markdownTableSource: { type: "markdown-table", path: "Data/t.md", tableIndex: 0, mapping: MAPPING, mode: "merge" } },
	folder: { folderSource: { location: "inside", path: "Other", showFiles: true, showFolders: true } },
};

/** A plain row whose one hierarchy is a data source of `type`, shown. */
const sourced = (id: string, name: string, type: string): ViewNode =>
	({ id: `node-${id}`, type: "meta", label: name, hierarchies: [{ id, name, type, children: [], ...SOURCES[type] }], shownHierarchyId: id }) as unknown as ViewNode;

interface Scene {
	r: HierarchyRig;
	modId: string;
	metaId: string;
	otherMetaId: string;
}

/** `Proj` as a module with Disk plus two Meta hierarchies ("Meta" and "Reading"), nothing shown by name. */
function twoMetaScene(): Scene {
	const r = rig({ files: FILES, folders: FOLDERS });
	const mod = placeModule(r, "Proj");
	// "Meta" itself is created by the first placement, so the rig creates it the way that placement does.
	const metaId = ensureMetaHierarchy(r.vm.getNode(r.view.id, mod.id)!).id;
	const other = r.vm.createHierarchy(r.view.id, mod.id, "Reading", "meta");
	if (!other.ok) throw new Error("rig: could not create Reading");
	r.vm.switchHierarchy(r.view.id, mod.id, metaId);
	return { r, modId: mod.id, metaId, otherMetaId: other.id };
}

const holderOf = (r: HierarchyRig, modId: string, id: string): ViewNode[] => {
	const node = r.vm.getNode(r.view.id, modId)!;
	return (node.hierarchies ?? []).find((h) => h.id === id)!.children;
};

describe("G12 — which hierarchy a write lands in", () => {
	it("add_node names a Meta hierarchy that is not the shown one: it lands there and the shown one does not change", () => {
		const { r, modId, metaId, otherMetaId } = twoMetaScene();
		const reply = r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "Reading" }) as { nodeId: string };
		expect(holderOf(r, modId, otherMetaId).map((n) => n.id)).toEqual([reply.nodeId]);
		expect(holderOf(r, modId, metaId)).toEqual([]);
		expect(r.vm.getNode(r.view.id, modId)!.shownHierarchyId).toBe(metaId);
	});

	it("matches the name case-insensitively", () => {
		const { r, modId, otherMetaId } = twoMetaScene();
		r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "  rEaDiNg " });
		expect(holderOf(r, modId, otherMetaId)).toHaveLength(1);
	});

	it("the item counts as placed: it leaves the inbox and list_nodes shows it under that hierarchy", () => {
		const { r, modId } = twoMetaScene();
		r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "Reading" });
		const listed = r.listNodes({ parentNodeId: modId, hierarchy: "Reading" });
		expect(listed.hierarchy).toEqual({ name: "Reading", type: "meta", shown: false });
		expect(listed.nodes.map((n) => n.ref?.path)).toEqual(["loose.md"]);
	});

	it("many hierarchies and no name: refused, and the message lists every name", () => {
		const { r, modId } = twoMetaScene();
		expect(() => r.addNode({ path: "loose.md", parentNodeId: modId })).toThrow(/"hierarchy" argument is required.*Disk, Meta, Reading/);
		expect(() => r.createFolder({ label: "X", parentNodeId: modId })).toThrow(/Disk, Meta, Reading/);
		expect(() => r.listNodes({ parentNodeId: modId })).toThrow(/Disk, Meta, Reading/);
		expect(holderOf(r, modId, r.vm.getNode(r.view.id, modId)!.shownHierarchyId!)).toEqual([]);
	});

	it("a module with Disk and Meta counts as two, so the name is required there too", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		ensureMetaHierarchy(r.vm.getNode(r.view.id, mod.id)!);
		expect(() => r.addNode({ path: "loose.md", parentNodeId: mod.id })).toThrow(/Disk, Meta/);
	});

	it("an unknown name fails, lists the names and creates nothing", () => {
		const { r, modId } = twoMetaScene();
		const before = JSON.stringify(r.vm.getViews());
		expect(() => r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "Nope" })).toThrow(/no hierarchy named "Nope".*Disk, Meta, Reading/);
		expect(() => r.moveNode({ nodeId: modId, newParentId: null, hierarchy: "Nope" })).toThrow(/needs a "newParentId"/);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});

	it("an item with exactly one hierarchy needs no name", () => {
		const r = rig({ files: FILES, folders: FOLDERS, root: [{ id: "f", type: "meta", label: "F" } as ViewNode] });
		const reply = r.addNode({ path: "loose.md", parentNodeId: "f" }) as { nodeId: string };
		expect(r.vm.getNode(r.view.id, "f")!.hierarchies![0].children.map((n) => n.id)).toEqual([reply.nodeId]);
	});

	it("an item with one hierarchy accepts its name and refuses another", () => {
		const r = rig({ files: FILES, folders: FOLDERS, root: [{ id: "f", type: "meta", label: "F" } as ViewNode] });
		r.addNode({ path: "loose.md", parentNodeId: "f" });
		r.addNode({ path: "Other/z.md", parentNodeId: "f", hierarchy: "meta" });
		expect(() => r.addNode({ path: "Proj/a.md", parentNodeId: "f", hierarchy: "Reading" })).toThrow(/no hierarchy named "Reading"/);
	});

	it.each([
		["a number", 7],
		["null", null],
		["an empty string", ""],
		["a blank string", "   "],
	])("a hierarchy of %s is an argument error, not a lookup error", (_label, value) => {
		const { r, modId } = twoMetaScene();
		expect(() => r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: value })).toThrow(/"hierarchy" must be a non-empty string/);
	});

	it("hierarchy on a write at the view root is refused (the root has none)", () => {
		const { r } = twoMetaScene();
		expect(() => r.addNode({ path: "loose.md", hierarchy: "Meta" })).toThrow(/needs a "parentNodeId"/);
		expect(() => r.createFolder({ label: "X", hierarchy: "Meta" })).toThrow(/needs a "parentNodeId"/);
		expect(() => r.listNodes({ hierarchy: "Meta" })).toThrow(/needs a "parentNodeId"/);
	});
});

describe("G12 — Disk and data-source hierarchies take no placement", () => {
	it.each([
		["add_node", (r: HierarchyRig, id: string) => r.addNode({ path: "loose.md", parentNodeId: id, hierarchy: "Disk" })],
		["create_folder", (r: HierarchyRig, id: string) => r.createFolder({ label: "X", parentNodeId: id, hierarchy: "Disk" })],
	])("%s into Disk is refused, naming the hierarchy and its type, and nothing moves", (_tool, run) => {
		const { r, modId } = twoMetaScene();
		const before = JSON.stringify(r.vm.getViews());
		expect(() => run(r, modId)).toThrow(/"Disk" hierarchy \(Disk\)/);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});

	it("move_node into Disk is refused and the node stays where it was", () => {
		const { r, modId } = twoMetaScene();
		const reply = r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "Reading" }) as { nodeId: string };
		const target = r.vm.placeUnit(r.view.id, { kind: "folder", path: "Other" }, null)!;
		const before = JSON.stringify(r.vm.getViews());
		expect(() => r.moveNode({ nodeId: reply.nodeId, newParentId: target.id, hierarchy: "Disk" })).toThrow(/"Disk" hierarchy \(Disk\)/);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});

	it.each([
		["API", "api", /\(API\)/],
		["CSV", "csv", /\(CSV\)/],
		["Markdown Table", "markdown-table", /\(Markdown Table\)/],
		["Folder", "folder", /\(Folder\)/],
	])("a %s hierarchy refuses add_node, create_folder and move_node, naming it and its type", (name, type, typeText) => {
		const r = rig({ files: FILES, folders: FOLDERS, root: [sourced("h1", name, type)] });
		const holder = r.vm.getNode(r.view.id, "node-h1")!;
		const loose = r.vm.placeUnit(r.view.id, { kind: "file", path: "loose.md" }, null)!;
		const before = JSON.stringify(r.vm.getViews());
		for (const run of [
			() => r.addNode({ path: "Other/z.md", parentNodeId: holder.id }),
			() => r.addNode({ path: "Other/z.md", parentNodeId: holder.id, hierarchy: name }),
			() => r.createFolder({ label: "X", parentNodeId: holder.id, hierarchy: name }),
			() => r.moveNode({ nodeId: loose.id, newParentId: holder.id, hierarchy: name }),
		]) {
			expect(run).toThrow(new RegExp(`"${name}" hierarchy`));
			expect(run).toThrow(typeText);
		}
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});

	it("a source hierarchy beside a Meta one: naming the Meta one writes, naming the source one is refused", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const node = r.vm.getNode(r.view.id, mod.id)!;
		const meta = { id: ensureMetaHierarchy(node).id };
		node.hierarchies!.push({ id: "api1", name: "API", type: "api", children: [], ...SOURCES.api } as never);
		expect(() => r.addNode({ path: "loose.md", parentNodeId: mod.id, hierarchy: "API" })).toThrow(/"API" hierarchy \(API\).*Meta/);
		r.addNode({ path: "loose.md", parentNodeId: mod.id, hierarchy: "Meta" });
		expect(holderOf(r, mod.id, meta.id)).toHaveLength(1);
	});

	it("move_node refuses a row of a sourced hierarchy as the moved node", () => {
		const holder = sourced("h1", "API", "api");
		const row: ViewNode = { id: "row", type: "unit", ref: { kind: "file", path: "loose.md" } };
		(holder.hierarchies![0] as { children: ViewNode[] }).children.push(row);
		const r = rig({ files: FILES, folders: FOLDERS, root: [holder] });
		const before = JSON.stringify(r.vm.getViews());
		expect(() => r.moveNode({ nodeId: "row", newParentId: null })).toThrow(/data-source hierarchy/);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});

	it("move_node refuses a Disk row id, as the moved node and as the new parent", () => {
		const { r, modId } = twoMetaScene();
		r.vm.switchHierarchy(r.view.id, modId, DISK_HIERARCHY_ID);
		const disk = r.listNodes({ parentNodeId: modId, hierarchy: "Disk" }).nodes[0];
		const loose = r.vm.placeUnit(r.view.id, { kind: "file", path: "loose.md" }, null)!;
		expect(() => r.moveNode({ nodeId: disk.id, newParentId: null })).toThrow(/Disk rows are read-only/);
		expect(() => r.moveNode({ nodeId: loose.id, newParentId: disk.id })).toThrow(/Disk rows are read-only/);
	});
});

describe("G12 — Meta created lazily on a module that has Disk and no Meta", () => {
	it("add_node with no name creates Meta and lands there, as a drop does (Disk not shown)", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		expect(r.vm.getHierarchyEntries(r.view.id, mod.id).map((e) => e.type)).toEqual(["disk"]);
		const reply = r.addNode({ path: "loose.md", parentNodeId: mod.id }) as { nodeId: string };
		const entries = r.vm.getHierarchyEntries(r.view.id, mod.id);
		expect(entries.map((e) => e.name)).toEqual(["Disk", "Meta"]);
		expect(r.vm.getNode(r.view.id, mod.id)!.hierarchies![0].children.map((n) => n.id)).toEqual([reply.nodeId]);
	});

	it("create_folder behaves the same", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const reply = r.createFolder({ label: "Reading", parentNodeId: mod.id }) as { nodeId: string };
		expect(r.vm.getNode(r.view.id, mod.id)!.hierarchies![0].children.map((n) => n.id)).toEqual([reply.nodeId]);
	});

	it("with Disk shown and no Meta the same call is refused naming Disk, and nothing is created", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		r.vm.switchHierarchy(r.view.id, mod.id, DISK_HIERARCHY_ID);
		const before = JSON.stringify(r.vm.getViews());
		expect(() => r.addNode({ path: "loose.md", parentNodeId: mod.id })).toThrow(/"Disk" hierarchy \(Disk\)/);
		expect(() => r.createFolder({ label: "X", parentNodeId: mod.id })).toThrow(/"Disk" hierarchy \(Disk\)/);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});

	it("naming Meta on a module that has none fails with the names, and never creates it", () => {
		const r = rig({ files: FILES, folders: FOLDERS });
		const mod = placeModule(r, "Proj");
		const before = JSON.stringify(r.vm.getViews());
		expect(() => r.addNode({ path: "loose.md", parentNodeId: mod.id, hierarchy: "Meta" })).toThrow(/no hierarchy named "Meta".*Disk/);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});
});

describe("G12 — move_node and create_folder into a named hierarchy", () => {
	it("move_node lands at index in the named Meta hierarchy, shown or not, and reports its actual index", () => {
		const { r, modId, metaId, otherMetaId } = twoMetaScene();
		const first = r.addNode({ path: "Other/z.md", parentNodeId: modId, hierarchy: "Reading" }) as { nodeId: string };
		const mover = r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "Meta" }) as { nodeId: string };
		const reply = r.moveNode({ nodeId: mover.nodeId, newParentId: modId, index: 0, hierarchy: "Reading" }) as { index: number };
		expect(holderOf(r, modId, otherMetaId).map((n) => n.id)).toEqual([mover.nodeId, first.nodeId]);
		expect(holderOf(r, modId, metaId)).toEqual([]);
		expect(reply.index).toBe(0);
		expect(r.vm.getNode(r.view.id, modId)!.shownHierarchyId).toBe(metaId);
	});

	it("create_folder creates the folder in the named hierarchy", () => {
		const { r, modId, otherMetaId } = twoMetaScene();
		const reply = r.createFolder({ label: "Later", parentNodeId: modId, hierarchy: "Reading" }) as { nodeId: string };
		expect(holderOf(r, modId, otherMetaId).map((n) => n.id)).toEqual([reply.nodeId]);
	});
});

describe("G12 — schemas", () => {
	it("the four tools list a string `hierarchy` and keep additionalProperties false", () => {
		const { r } = twoMetaScene();
		for (const tool of [r.tools.add, r.tools.move, r.tools.create, r.tools.list]) {
			const schema = tool.inputSchema as { properties: Record<string, { type: string }>; additionalProperties: boolean };
			expect(schema.properties.hierarchy).toEqual({ type: "string" });
			expect(schema.additionalProperties).toBe(false);
		}
	});

	it("remove_node keeps no `hierarchy` in its schema", () => {
		const { r } = twoMetaScene();
		const schema = r.tools.remove.inputSchema as { properties: Record<string, unknown>; additionalProperties: boolean };
		expect(schema.properties.hierarchy).toBeUndefined();
		expect(schema.additionalProperties).toBe(false);
	});
});

describe("G12 — name matching", () => {
	it('"meta", "META" and "Meta" all name the same hierarchy', () => {
		const { r, modId, metaId } = twoMetaScene();
		for (const name of ["meta", "META", "Meta"]) {
			r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: name });
			expect(holderOf(r, modId, metaId).map((n) => n.ref?.path)).toEqual(["loose.md"]);
			r.removeNode({ nodeId: holderOf(r, modId, metaId)[0].id });
			expect(holderOf(r, modId, metaId)).toEqual([]);
		}
		expect(r.listNodes({ parentNodeId: modId, hierarchy: "mEtA" }).hierarchy).toMatchObject({ name: "Meta", type: "meta" });
	});

	it('a hierarchy renamed to "Example 1" is found by "example 1", and the old name no longer is', () => {
		const { r, modId, otherMetaId } = twoMetaScene();
		expect(r.vm.renameHierarchy(r.view.id, modId, otherMetaId, "Example 1")).toEqual({ ok: true });
		r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "example 1" });
		expect(holderOf(r, modId, otherMetaId).map((n) => n.ref?.path)).toEqual(["loose.md"]);
		expect(r.listNodes({ parentNodeId: modId, hierarchy: "EXAMPLE 1" }).hierarchy).toMatchObject({ name: "Example 1" });
		expect(() => r.addNode({ path: "Other/z.md", parentNodeId: modId, hierarchy: "Reading" })).toThrow(/no hierarchy named "Reading".*Example 1/);
	});

	it('"Boats & 船" round-trips: a write by that name lands there, list_nodes names it back, and the same name finds it again', () => {
		const { r, modId, otherMetaId } = twoMetaScene();
		expect(r.vm.renameHierarchy(r.view.id, modId, otherMetaId, "Boats & 船")).toEqual({ ok: true });
		r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: "Boats & 船" });
		const whole = r.listNodes().nodes.find((n) => n.id === modId)!;
		const entry = whole.hierarchies.find((h) => h.name === "Boats & 船")!;
		expect(entry.children.map((n) => n.ref?.path)).toEqual(["loose.md"]);
		// The name from the reply is a valid argument as it stands.
		expect(r.listNodes({ parentNodeId: modId, hierarchy: entry.name }).nodes.map((n) => n.ref?.path)).toEqual(["loose.md"]);
		// Unicode-equivalent spellings (composed vs decomposed) find it, as they would clash on a rename.
		expect(r.listNodes({ parentNodeId: modId, hierarchy: "Boats & 船".normalize("NFD") }).hierarchy).toMatchObject({ name: "Boats & 船" });
	});

	it.each([[7], [null], [""], ["   "], [true], [["Meta"]]])("a wrong-type hierarchy (%j) fails like the other arguments, on every tool that takes one", (bad) => {
		const { r, modId } = twoMetaScene();
		const other = r.addNode({ path: "Other/z.md", parentNodeId: modId, hierarchy: "Meta" }) as { nodeId: string };
		const before = JSON.stringify(r.vm.getViews());
		expect(() => r.listNodes({ parentNodeId: modId, hierarchy: bad as never })).toThrow(/"hierarchy" must be a non-empty string/);
		expect(() => r.addNode({ path: "loose.md", parentNodeId: modId, hierarchy: bad as never })).toThrow(/"hierarchy" must be a non-empty string/);
		expect(() => r.moveNode({ nodeId: other.nodeId, newParentId: modId, hierarchy: bad as never })).toThrow(/"hierarchy" must be a non-empty string/);
		expect(() => r.createFolder({ label: "X", parentNodeId: modId, hierarchy: bad as never })).toThrow(/"hierarchy" must be a non-empty string/);
		expect(JSON.stringify(r.vm.getViews())).toBe(before);
	});
});
