/** Hierarchies per item (PR-1): the ViewsManager's mutations behave as on 0.11.0 for a row with Meta only, a
 * source only, and both. Drives the real `ViewsManager` on data loaded through the migration. */
import { describe, expect, it } from "vitest";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { migrateHierarchies } from "../../src/hierarchy-migration";
import { childrenOf, flatChildren, sourceFieldsOf } from "../../src/hierarchies";
import type { FolderSourceConfig, View, ViewNode } from "../../src/types";

const unit = (id: string, path: string, extra: Record<string, unknown> = {}) => ({ id, type: "unit", ref: { kind: "file", path }, children: [], ...extra });
const FOLDER: FolderSourceConfig = { type: "folder", location: "inside", path: "Proj", showFiles: true, showFolders: true } as FolderSourceConfig;

/** One module per shape, in the old (0.11.0) stored form, loaded through the migration. */
function load() {
	const old = {
		views: [
			{
				id: "v",
				name: "V",
				root: [
					{ id: "meta-only", type: "meta", label: "Meta only", children: [unit("m1", "A.md"), unit("m2", "B.md")] },
					{ id: "src-only", type: "meta", label: "Source only", children: [unit("s1", "Proj/a.md", { folderSourceManaged: true, folderSourceOwnerId: "src-only" })], folderSource: FOLDER },
					{
						id: "both",
						type: "meta",
						label: "Both",
						children: [unit("b-s", "Proj/x.md", { folderSourceManaged: true, folderSourceOwnerId: "both" }), unit("b-m", "Hand.md")],
						folderSource: FOLDER,
					},
				],
			},
		],
	};
	const data = migrateHierarchies(old).data as { views: View[] };
	return new ViewsManager(new App() as never, data.views, "v", () => {});
}
const ids = (nodes: ViewNode[]) => nodes.map((n) => n.id);

describe("the shown hierarchy is what placement and drag use", () => {
	it("placing into a Meta-only row appends to Meta; into a source-only row appends beside the managed rows", () => {
		const vm = load();
		vm.placeUnit("v", { kind: "file", path: "New.md" }, "meta-only");
		expect(ids(childrenOf(vm.getNode("v", "meta-only")!)).length).toBe(3);
		vm.placeUnit("v", { kind: "file", path: "New2.md" }, "src-only");
		expect(flatChildren(vm.getNode("v", "src-only")!)).toHaveLength(2);
		expect(vm.getNode("v", "src-only")!.hierarchies).toHaveLength(1);
	});

	it("a row with both shows Meta, so a placement lands in Meta and the Folder hierarchy is untouched", () => {
		const vm = load();
		vm.placeUnit("v", { kind: "file", path: "New.md" }, "both");
		const node = vm.getNode("v", "both")!;
		expect(node.hierarchies?.map((h) => `${h.type}:${h.children.length}`)).toEqual(["meta:2", "folder:1"]);
	});

	it("moveNode reorders inside the shown hierarchy", () => {
		const vm = load();
		expect(vm.moveNode("v", "m2", "meta-only", 0)).toBe(true);
		expect(ids(childrenOf(vm.getNode("v", "meta-only")!))).toEqual(["m2", "m1"]);
	});

	it("moveNode out of a row with both, then into another row, leaves the other hierarchy alone", () => {
		const vm = load();
		expect(vm.moveNode("v", "b-m", "meta-only", 0)).toBe(true);
		const both = vm.getNode("v", "both")!;
		expect(both.hierarchies?.find((h) => h.type === "folder")?.children.map((c) => c.id)).toEqual(["b-s"]);
		expect(ids(childrenOf(vm.getNode("v", "meta-only")!))).toEqual(["b-m", "m1", "m2"]);
	});
});

describe("remove from view follows the one removal rule (PR-3)", () => {
	it("a Meta-only row lifts its children to where the row sat", () => {
		const vm = load();
		vm.unplaceNode("v", "meta-only");
		expect(ids(vm.getView("v")!.root)).toEqual(expect.arrayContaining(["m1", "m2"]));
		expect(vm.getNode("v", "meta-only")).toBeNull();
	});

	// PR-3 changes this rule: 0.11.0 lifted every child, managed or not. Now only the shown Meta hierarchy lifts;
	// the Folder source's rows are deleted with the row (they are mirrors of the folder, so they simply reappear
	// as inbox rows).
	it("a row with both and an Inside Vault Folder source, showing Meta, lifts the hand-placed rows and deletes the source rows", () => {
		const vm = load();
		vm.unplaceNode("v", "both");
		const rootIds = ids(vm.getView("v")!.root);
		expect(rootIds).toEqual(["meta-only", "src-only", "b-m"]);
		expect(vm.getNode("v", "b-s")).toBeNull();
	});

	// PR-3 changes this rule too: setFolderSource makes the source the shown hierarchy, and with a sourced hierarchy
	// shown nothing lifts, so the hand-placed row goes back to the inbox with the managed ones deleted.
	it("an Outside Vault Folder source that is shown lifts nothing: the hand-placed row goes to the inbox", () => {
		const vm = load();
		vm.setFolderSource("v", "both", { ...FOLDER, location: "outside" } as FolderSourceConfig);
		vm.unplaceNode("v", "both");
		const rootIds = ids(vm.getView("v")!.root);
		expect(rootIds).not.toContain("b-m");
		expect(rootIds).not.toContain("b-s");
		expect(vm.getNode("v", "b-m")).toBeNull();
	});

	it("an Outside Vault Folder source with Meta shown lifts the hand-placed row and drops the managed ones", () => {
		const vm = load();
		vm.setFolderSource("v", "both", { ...FOLDER, location: "outside" } as FolderSourceConfig);
		const meta = vm.getNode("v", "both")!.hierarchies!.find((h) => h.type === "meta")!;
		vm.switchHierarchy("v", "both", meta.id);
		vm.unplaceNode("v", "both");
		const rootIds = ids(vm.getView("v")!.root);
		expect(rootIds).toContain("b-m");
		expect(rootIds).not.toContain("b-s");
	});
});

describe("sources reconcile into their own hierarchy and never create a second one", () => {
	it("setting a Folder source twice, and clearing it, leaves one source hierarchy", () => {
		const vm = load();
		vm.setFolderSource("v", "meta-only", FOLDER);
		vm.setFolderSource("v", "meta-only", { ...FOLDER, showFolders: false });
		const node = vm.getNode("v", "meta-only")!;
		expect(node.hierarchies?.filter((h) => h.type === "folder")).toHaveLength(1);
		expect(node.hierarchies?.filter((h) => h.type === "meta")).toHaveLength(1);
		expect(sourceFieldsOf(node).folderSource?.showFolders).toBe(false);
		// The source the user just set is what the row shows (there is no other way to see its rows yet), and
		// the hand-placed rows are untouched in Meta.
		expect(ids(node.hierarchies!.find((h) => h.type === "meta")!.children)).toEqual(["m1", "m2"]);
	});

	it("moving a row's source to another type replaces the source hierarchy rather than adding one", () => {
		const vm = load();
		vm.setCsvSource("v", "src-only", { type: "csv", path: "d.csv", mapping: { idField: "id", labelField: "n" }, mode: "merge" } as never);
		const node = vm.getNode("v", "src-only")!;
		expect(node.hierarchies?.filter((h) => h.type !== "meta")).toHaveLength(1);
		expect(sourceFieldsOf(node).csvSource).toBeDefined();
		expect(sourceFieldsOf(node).folderSource).toBeUndefined();
	});

	it("deleting the Folder hierarchy of a row with both deletes its managed rows and leaves Meta's rows in place", () => {
		const vm = load();
		const folder = vm.getNode("v", "both")!.hierarchies!.find((h) => h.type === "folder")!;
		vm.deleteHierarchy("v", "both", folder.id);
		const node = vm.getNode("v", "both")!;
		expect(ids(childrenOf(node))).toEqual(["b-m"]);
		expect(sourceFieldsOf(node).folderSource).toBeUndefined();
	});
});

describe("duplicate copies every hierarchy with new ids", () => {
	it("a row with both copies Meta and the Folder hierarchy, sharing nothing", () => {
		const vm = load();
		const clone = vm.duplicateNode("v", "both")!;
		const original = vm.getNode("v", "both")!;
		expect(clone.hierarchies?.map((h) => h.type)).toEqual(original.hierarchies?.map((h) => h.type));
		expect(clone.id).not.toBe(original.id);
		const allIds = (n: ViewNode): string[] => [n.id, ...flatChildren(n).flatMap(allIds)];
		const cloneIds = new Set(allIds(clone));
		for (const id of allIds(original)) expect(cloneIds.has(id), id).toBe(false);
		expect(clone.hierarchies?.[0]).not.toBe(original.hierarchies?.[0]);
		// The clone's managed rows now belong to the clone's own source.
		const managed = clone.hierarchies?.find((h) => h.type === "folder")?.children[0];
		expect((managed as ViewNode & { folderSourceOwnerId?: string }).folderSourceOwnerId).toBe(clone.id);
	});
});
