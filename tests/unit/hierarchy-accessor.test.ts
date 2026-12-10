import { describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import {
	allChildLists,
	childrenOf,
	ensureMetaHierarchy,
	flatChildren,
	hasSource,
	mutableChildren,
	pruneEmptyHierarchies,
	sanitizeHierarchyShape,
	shownFieldsOf,
	shownHierarchyOf,
	sourceFieldsOf,
} from "../../src/hierarchies";
import { migrateHierarchies } from "../../src/hierarchy-migration";
import { ViewsManager } from "../../src/views";
import type { Hierarchy, View, ViewNode } from "../../src/types";

const unit = (id: string, path = `${id}.md`): ViewNode => ({ id, type: "unit", ref: { kind: "file", path } });
const meta = (id: string, extra: Partial<ViewNode> = {}): ViewNode => ({ id, type: "meta", label: id, ...extra });
const h = (id: string, type: Hierarchy["type"], children: ViewNode[] = [], extra: Partial<Hierarchy> = {}): Hierarchy => ({ id, name: id, type, children, ...extra });
const FOLDER = { type: "folder" as const, location: "inside" as const, path: "P", showFiles: true, showFolders: true };

describe("shown-hierarchy reads", () => {
	it("a row with no hierarchy reads as having no children, and the list cannot be pushed into", () => {
		const node = meta("m");
		expect(childrenOf(node)).toEqual([]);
		expect(() => childrenOf(node).push(unit("x"))).toThrow();
		expect(node.hierarchies).toBeUndefined();
	});

	it("reads the hierarchy named by shownHierarchyId", () => {
		const node = meta("m", { hierarchies: [h("a", "meta", [unit("1")]), h("b", "folder", [unit("2")], { folderSource: FOLDER })], shownHierarchyId: "b" });
		expect(childrenOf(node).map((c) => c.id)).toEqual(["2"]);
	});

	it("a missing shown id falls back to Meta, then to the first hierarchy", () => {
		const withMeta = meta("m", { hierarchies: [h("f", "folder", [unit("2")], { folderSource: FOLDER }), h("a", "meta", [unit("1")])], shownHierarchyId: "gone" });
		expect((shownHierarchyOf(withMeta) as Hierarchy).id).toBe("a");
		expect(childrenOf(withMeta).map((c) => c.id)).toEqual(["1"]);
		const noMeta = meta("m", { hierarchies: [h("f", "folder", [unit("2")], { folderSource: FOLDER }), h("c", "csv", [])], shownHierarchyId: "gone" });
		expect((shownHierarchyOf(noMeta) as Hierarchy).id).toBe("f");
		const noId = meta("m", { hierarchies: [h("f", "folder", [unit("2")], { folderSource: FOLDER }), h("a", "meta", [unit("1")])] });
		expect((shownHierarchyOf(noId) as Hierarchy).id).toBe("a");
	});

	it("flatChildren and allChildLists cover every hierarchy, the shown one first", () => {
		const node = meta("m", { hierarchies: [h("a", "meta", [unit("1")]), h("b", "folder", [unit("2"), unit("3")], { folderSource: FOLDER })], shownHierarchyId: "b" });
		expect(flatChildren(node).map((c) => c.id)).toEqual(["2", "3", "1"]);
		expect(allChildLists(node)).toHaveLength(2);
	});

	it("a row still in the old shape (own children list) reads as one implicit hierarchy", () => {
		const legacy = { id: "m", type: "meta", children: [unit("1")], folderSource: FOLDER } as unknown as ViewNode;
		expect(childrenOf(legacy).map((c) => c.id)).toEqual(["1"]);
		expect(hasSource(legacy)).toBe(true);
		expect(sourceFieldsOf(legacy).folderSource).toBe(FOLDER);
	});
});

describe("writes", () => {
	it("mutableChildren creates the Meta hierarchy on first placement, and keeps using it", () => {
		const node = meta("m");
		mutableChildren(node).push(unit("1"));
		mutableChildren(node).push(unit("2"));
		expect(node.hierarchies).toHaveLength(1);
		expect(node.hierarchies?.[0]).toMatchObject({ name: "Meta", type: "meta" });
		expect(childrenOf(node).map((c) => c.id)).toEqual(["1", "2"]);
	});

	it("a placement on a row that shows only its source goes into that hierarchy, as before hierarchies", () => {
		const node = meta("m", { hierarchies: [h("f", "folder", [unit("2")], { folderSource: FOLDER })] });
		mutableChildren(node).push(unit("hand"));
		expect(node.hierarchies?.[0].children.map((c) => c.id)).toEqual(["2", "hand"]);
		expect(node.hierarchies).toHaveLength(1);
	});

	it("ensureMetaHierarchy returns the existing Meta hierarchy rather than a second one", () => {
		const node = meta("m", { hierarchies: [h("a", "meta", [unit("1")])] });
		expect(ensureMetaHierarchy(node)).toBe(node.hierarchies?.[0]);
		expect(node.hierarchies).toHaveLength(1);
	});

	it("source fields read from the source hierarchy even while Meta is shown; rendering reads the shown one", () => {
		const node = meta("m", { hierarchies: [h("a", "meta", [unit("1")]), h("api", "api", [], { apiItemOrder: ["x"] })] });
		expect(sourceFieldsOf(node).apiItemOrder).toEqual(["x"]);
		expect(shownFieldsOf(node).apiItemOrder).toBeUndefined();
	});

	it("pruneEmptyHierarchies drops a lone empty default-named Meta hierarchy and a stale shown id, and keeps everything else", () => {
		const parent = meta("p", { hierarchies: [h("a", "meta", [], { name: "Meta" })], shownHierarchyId: "a" });
		const keeper = meta("k", { hierarchies: [h("a", "meta", [unit("1")]), h("f", "folder", [], { folderSource: FOLDER })], shownHierarchyId: "f" });
		pruneEmptyHierarchies([parent, keeper]);
		expect(parent).not.toHaveProperty("hierarchies");
		expect(parent).not.toHaveProperty("shownHierarchyId");
		expect(keeper.hierarchies).toHaveLength(2);
		expect(keeper.shownHierarchyId).toBe("f");
	});

	it("sanitizeHierarchyShape repairs hand-edited hierarchy lists without throwing", () => {
		const node = meta("m", { hierarchies: [null, 5, { id: "a" }, h("ok", "meta", [unit("1")]), h("ok", "meta", []), { id: "d", name: "D", type: "disk", children: [] }, { id: "n", type: "csv" }] as unknown as Hierarchy[], shownHierarchyId: "zzz" });
		sanitizeHierarchyShape(node);
		expect(node.hierarchies?.map((x) => x.id)).toEqual(["ok", "n"]);
		expect(node.hierarchies?.[1]).toMatchObject({ name: "CSV", children: [] });
		expect(node.shownHierarchyId).toBeUndefined();
		const broken = meta("b", { hierarchies: "no" as unknown as Hierarchy[] });
		sanitizeHierarchyShape(broken);
		expect(broken).not.toHaveProperty("hierarchies");
	});
});

describe("per-view isolation (E16)", () => {
	const old = {
		views: [
			{ id: "va", name: "A", root: [{ id: "a1", type: "unit", ref: { kind: "folder", path: "Mod" }, children: [{ id: "c1", type: "unit", ref: { kind: "file", path: "Mod/x.md" }, children: [] }] }] },
			{ id: "vb", name: "B", root: [{ id: "b1", type: "unit", ref: { kind: "folder", path: "Mod" }, children: [{ id: "c2", type: "unit", ref: { kind: "file", path: "Mod/y.md" }, children: [] }] }] },
		],
	};
	const load = (views: View[]) => new ViewsManager(new App(), views, "va", () => {});

	it("two views showing the same module keep their own shown hierarchy and hierarchy list through save/reload, duplicate view and a rename", () => {
		const migrated = migrateHierarchies(old).data as { views: View[] };
		const vm = load(migrated.views);
		const a = vm.getNode("va", "a1")!;
		const b = vm.getNode("vb", "b1")!;
		expect(a.ref).toEqual(b.ref);
		// A second hierarchy on A only, and A shows it.
		a.hierarchies!.push(h("extra", "csv", [], { csvSource: { type: "csv", path: "d.csv", mapping: { idField: "id", labelField: "n" }, mode: "merge" } }));
		a.shownHierarchyId = "extra";
		expect(b.hierarchies).toHaveLength(1);
		expect(b.shownHierarchyId).not.toBe("extra");

		// Save and reload.
		const reloaded = load(JSON.parse(JSON.stringify(vm.getViews())));
		expect(reloaded.getNode("va", "a1")?.shownHierarchyId).toBe("extra");
		expect(reloaded.getNode("vb", "b1")?.shownHierarchyId).not.toBe("extra");
		expect(reloaded.getNode("vb", "b1")?.hierarchies).toHaveLength(1);

		// Duplicate the module row in view B (the plugin's duplicate path): the copy owns its own hierarchies
		// with new ids, and neither A nor the original in B changes. (There is no duplicate-view command in
		// the plugin; a plain deep copy of a view is checked below.)
		const original = reloaded.getNode("vb", "b1")!;
		const copied = reloaded.duplicateNode("vb", "b1")!;
		expect(copied.hierarchies).not.toBe(original.hierarchies);
		expect(copied.hierarchies?.[0].id).not.toBe(original.hierarchies?.[0].id);
		expect(copied.hierarchies?.[0].children[0]).not.toBe(original.hierarchies?.[0].children[0]);
		expect(flatChildren(copied).map((c) => c.ref)).toEqual(flatChildren(original).map((c) => c.ref));
		copied.shownHierarchyId = "elsewhere";
		expect(original.shownHierarchyId).not.toBe("elsewhere");
		expect(reloaded.getNode("va", "a1")?.shownHierarchyId).toBe("extra");
		const copyOfView = load(structuredClone(reloaded.getViews()));
		expect(copyOfView.getNode("va", "a1")?.shownHierarchyId).toBe("extra");
		expect(copyOfView.getNode("vb", "b1")?.shownHierarchyId).not.toBe("extra");

		// A vault rename rewrites refs in every view without touching either view's hierarchy choice.
		reloaded.onVaultRename("Mod/x.md", "Mod/z.md");
		expect(reloaded.getNode("va", "a1")?.shownHierarchyId).toBe("extra");
		expect(reloaded.getNode("va", "a1")?.hierarchies).toHaveLength(2);
		expect(flatChildren(reloaded.getNode("va", "a1")!).map((c) => c.ref?.path)).toEqual(["Mod/z.md"]);
		expect(flatChildren(reloaded.getNode("vb", "b1")!).map((c) => c.ref?.path)).toEqual(["Mod/y.md"]);
	});
});

describe("renames and deletes reach every hierarchy, shown or not", () => {
	it("rewrites refs, a Folder source path and an item note ref inside a hierarchy that is not shown", () => {
		const hidden = h("f", "folder", [unit("m1", "Proj/a.md")], {
			folderSource: { ...FOLDER, path: "Proj" },
			apiItemState: { r: { id: "r", label: "r", kind: "placeholder", noteRef: { kind: "file", path: "Proj/note.md" } } as never },
			apiItemOrder: ["r"],
		});
		const node = meta("m", { hierarchies: [h("a", "meta", [unit("hand", "Proj/hand.md")]), hidden], shownHierarchyId: "a" });
		const vm = new ViewsManager(new App(), [{ id: "v", name: "V", root: [node] } as View], "v", vi.fn());
		vm.onVaultRename("Proj", "Renamed");
		expect(hidden.children[0].ref?.path).toBe("Renamed/a.md");
		expect(hidden.folderSource?.path).toBe("Renamed");
		expect(hidden.apiItemState?.r.noteRef?.path).toBe("Renamed/note.md");
		expect(node.hierarchies?.[0].children[0].ref?.path).toBe("Renamed/hand.md");
	});
});
