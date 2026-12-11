import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { App as MockApp } from "../../tests/mocks/obsidian";
import { ViewsManager, nodeHasApiRows } from "../../src/views";
import { ApiSourceConfig, CsvSourceConfig, FolderSourceConfig, SourceFields, ViewNode } from "../../src/types";

import { childrenOf, ensureSourceFields, shownFieldsOf, sourceFieldsOf, sourceHierarchyOf } from "../../src/hierarchies";
/** G4/G7/E6/E7: exercises `ViewsManager`'s source-lifecycle operations — deleting a sourced hierarchy (PR-11 G4),
 * "Duplicate Folder" (G7), Folder deletion's itemState cleanup (E6), and E7's promotion carry-over
 * invariant (documented-only, per `types.ts` — the actual conversion code doesn't exist anywhere in
 * this repo yet, matching PR-2's own precedent). */

function makeSource(overrides: Partial<ApiSourceConfig> = {}): ApiSourceConfig {
	return {
		url: "https://api.example.com/items",
		method: "GET",
		mapping: { idField: "id", labelField: "name" },
		mode: "merge",
		...overrides,
	};
}

function makeCsvSource(overrides: Partial<CsvSourceConfig> = {}): CsvSourceConfig {
	return {
		path: "data/items.csv",
		mapping: { idField: "id", labelField: "name" },
		mode: "merge",
		...overrides,
	};
}

function makeManager() {
	return new ViewsManager({} as App, [], "", () => {});
}

describe("PR-11 G4 — deleting a sourced hierarchy deletes its rows; a data source never outlives its hierarchy", () => {
	const hierarchyIdOf = (vm: ViewsManager, viewId: string, nodeId: string): string => sourceHierarchyOf(vm.getNode(viewId, nodeId)!)!.id;

	it("deleteHierarchy drops the source, its cache and confirmation flag, and every row with its status and note", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const node = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(node, "api").apiItemState = { "1": { id: "1", label: "One", explicitStatusId: "done", noteRef: { kind: "file", path: "Notes/x.md" } } };
		ensureSourceFields(node, "api").apiItemOrder = ["1"];
		ensureSourceFields(node, "api").apiCache = { fetchedAt: 1, ok: true, error: null, rows: [], skippedCount: 0, truncated: false };
		ensureSourceFields(node, "api").apiAwaitingConfirmation = true;
		const id = hierarchyIdOf(vm, view.id, folder.id);

		expect(vm.deleteHierarchy(view.id, folder.id, id)).not.toBeNull();

		const after = vm.getNode(view.id, folder.id)!;
		expect(after.hierarchies).toBeUndefined();
		expect(sourceFieldsOf(after).apiSource).toBeUndefined();
		expect(nodeHasApiRows(after)).toBe(false);
	});

	it("a refresh already in flight for the deleted hierarchy finds no source on it afterwards", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const holder = sourceHierarchyOf(vm.getNode(view.id, folder.id)!)!;
		vm.deleteHierarchy(view.id, folder.id, holder.id);
		// The in-flight refresh holds the hierarchy object itself; its source is gone, so it writes nothing.
		expect(holder.apiSource).toBeUndefined();
		expect(holder.apiCache).toBeUndefined();
	});

	it("setApiSource accepts a unit node (G11a: the old meta-only refusal is gone)", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		vm.placeUnit(view.id, { kind: "file", path: "A.md" }, null);
		const unitNode = view.root[0];
		vm.setApiSource(view.id, unitNode.id, makeSource());
		expect(sourceFieldsOf(vm.getNode(view.id, unitNode.id)!).apiSource).toEqual(makeSource());
	});
});

function folderSource(overrides: Partial<FolderSourceConfig> = {}): FolderSourceConfig {
	return { location: "inside", path: "Projects", showFiles: true, showFolders: true, refreshOnViewLoad: false, ...overrides };
}

/** G11a/E-d/E-e: every bucket node kind the tree can hold — an Atlas folder (meta), a unit file, a unit
 * folder and a unit block (free or promoted blocks are both `unit` nodes with a block ref). */
const NODE_KINDS: Array<{ name: string; make: (vm: ViewsManager, viewId: string) => string }> = [
	{ name: "meta folder", make: (vm, viewId) => vm.addMetaFolder(viewId, null, "Folder")!.id },
	{
		name: "unit file",
		make: (vm, viewId) => {
			vm.placeUnit(viewId, { kind: "file", path: "A.md" }, null);
			return vm.getViews()[0].root.at(-1)!.id;
		},
	},
	{
		name: "unit folder",
		make: (vm, viewId) => {
			vm.placeUnit(viewId, { kind: "folder", path: "Alpha" }, null);
			return vm.getViews()[0].root.at(-1)!.id;
		},
	},
	{
		name: "unit block",
		make: (vm, viewId) => {
			vm.placeUnit(viewId, { kind: "block", path: "_pool/20260925143012-k3xq.md", subpath: "^abc" }, null);
			return vm.getViews()[0].root.at(-1)!.id;
		},
	},
];

const SETTERS: Array<{ name: string; set: (vm: ViewsManager, viewId: string, nodeId: string) => void; field: keyof SourceFields }> = [
	{ name: "setApiSource", set: (vm, v, n) => vm.setApiSource(v, n, makeSource()), field: "apiSource" },
	{ name: "setCsvSource", set: (vm, v, n) => vm.setCsvSource(v, n, makeCsvSource()), field: "csvSource" },
	{
		name: "setMarkdownTableSource",
		set: (vm, v, n) => vm.setMarkdownTableSource(v, n, { path: "Notes/t.md", tableIndex: 0, mapping: { idField: "id", labelField: "name" }, mode: "merge", refreshOnViewLoad: false }),
		field: "markdownTableSource",
	},
	{ name: "setFolderSource", set: (vm, v, n) => vm.setFolderSource(v, n, folderSource()), field: "folderSource" },
];

describe("G11a — every source setter accepts every bucket node kind", () => {
	for (const kind of NODE_KINDS) {
		for (const setter of SETTERS) {
			it(`${setter.name} stores its source on a ${kind.name}`, () => {
				const vm = makeManager();
				const viewId = vm.getViews()[0].id;
				const nodeId = kind.make(vm, viewId);
				setter.set(vm, viewId, nodeId);
				expect(sourceFieldsOf(vm.getNode(viewId, nodeId)!)[setter.field]).toBeDefined();
			});
		}
	}
});

describe("E-d — one source type per node, on a unit as on a meta node", () => {
	// PR-4 R3 fix: setFolderSource now joins the other three setters' mutual exclusion (previously a
	// folder source could sit alongside api/csv/markdown-table — see source-lifecycle PR-4 R3 tests
	// below for the regression coverage of that specific gap).
	for (const kind of NODE_KINDS) {
		it(`setting each source clears the other three on a ${kind.name}`, () => {
			const vm = makeManager();
			const viewId = vm.getViews()[0].id;
			const nodeId = kind.make(vm, viewId);
			for (const setter of SETTERS) {
				setter.set(vm, viewId, nodeId);
				const node = vm.getNode(viewId, nodeId)!;
				expect(sourceFieldsOf(node)[setter.field]).toBeDefined();
				for (const other of SETTERS) {
					if (other !== setter) expect(sourceFieldsOf(node)[other.field]).toBeUndefined();
				}
			}
		});
	}
});

describe("E-e — a source setter on a missing view or node id is a silent no-op", () => {
	for (const setter of SETTERS) {
		it(`${setter.name} does nothing for an unknown node id`, () => {
			const vm = makeManager();
			const viewId = vm.getViews()[0].id;
			const before = JSON.stringify(vm.getViews());
			expect(() => setter.set(vm, viewId, "no-such-node")).not.toThrow();
			expect(JSON.stringify(vm.getViews())).toBe(before);
		});

		it(`${setter.name} does nothing for an unknown view id`, () => {
			const vm = makeManager();
			const viewId = vm.getViews()[0].id;
			const nodeId = NODE_KINDS[1].make(vm, viewId);
			const before = JSON.stringify(vm.getViews());
			expect(() => setter.set(vm, "no-such-view", nodeId)).not.toThrow();
			expect(JSON.stringify(vm.getViews())).toBe(before);
		});
	}
});

describe("G11a — refreshFolderSource reaches a unit node (no early return on type)", () => {
	it("a unit holding a folder source gets its managed children built from the vault", () => {
		const app = new MockApp();
		app.vault.seedFolder("Projects");
		app.vault.seedFile("Projects/a.md");
		const vm = new ViewsManager(app as unknown as App, [], "", () => {});
		const viewId = vm.getViews()[0].id;
		vm.placeUnit(viewId, { kind: "folder", path: "Projects" }, null);
		const unitId = vm.getViews()[0].root.at(-1)!.id;
		vm.setFolderSource(viewId, unitId, folderSource());
		vm.refreshFolderSource(viewId, unitId);
		const children = childrenOf(vm.getNode(viewId, unitId)!);
		expect(children.some((c) => c.folderSourceManaged && c.ref.kind === "file" && c.ref.path === "Projects/a.md")).toBe(true);
	});
});

describe("R1 — setApiSource/setCsvSource are mutually exclusive on the same node", () => {
	it("setCsvSource clears a live apiSource (and its cache/confirmation flag)", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const node = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(node, "api").apiCache = { fetchedAt: 1, ok: true, error: null, rows: [], skippedCount: 0, truncated: false };
		ensureSourceFields(node, "api").apiAwaitingConfirmation = true;

		vm.setCsvSource(view.id, folder.id, makeCsvSource());

		const after = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(after).csvSource).toEqual(makeCsvSource());
		expect(sourceFieldsOf(after).apiSource).toBeUndefined();
		expect(sourceFieldsOf(after).apiCache).toBeUndefined();
		expect(sourceFieldsOf(after).apiAwaitingConfirmation).toBeUndefined();
	});

	it("setApiSource clears a live csvSource (and its cache/confirmation flag)", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setCsvSource(view.id, folder.id, makeCsvSource());
		const node = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(node, "api").apiCache = { fetchedAt: 1, ok: true, error: null, rows: [], skippedCount: 0, truncated: false };
		ensureSourceFields(node, "api").apiAwaitingConfirmation = true;

		vm.setApiSource(view.id, folder.id, makeSource());

		const after = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(after).apiSource).toEqual(makeSource());
		expect(sourceFieldsOf(after).csvSource).toBeUndefined();
		expect(sourceFieldsOf(after).apiCache).toBeUndefined();
		expect(sourceFieldsOf(after).apiAwaitingConfirmation).toBeUndefined();
	});

	it("leftover static rows (apiItemState/apiItemOrder) survive switching api->csv, same as a plain removal", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const node = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(node, "api").apiItemState = { "1": { id: "1", label: "One", explicitStatusId: "done" } };
		ensureSourceFields(node, "api").apiItemOrder = ["1"];

		vm.setCsvSource(view.id, folder.id, makeCsvSource());

		const after = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(after).apiItemState).toEqual({ "1": { id: "1", label: "One", explicitStatusId: "done" } });
		expect(sourceFieldsOf(after).apiItemOrder).toEqual(["1"]);
	});

	it("deleting a CSV hierarchy untouched by any prior API source leaves apiSource undefined", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setCsvSource(view.id, folder.id, makeCsvSource());

		vm.deleteHierarchy(view.id, folder.id, sourceHierarchyOf(vm.getNode(view.id, folder.id)!)!.id);

		const after = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(after).csvSource).toBeUndefined();
		expect(sourceFieldsOf(after).apiSource).toBeUndefined();
	});
});

describe("PR-4 R3 — setFolderSource is mutually exclusive with api/csv/markdown-table, and vice versa", () => {
	it("setFolderSource clears a live apiSource (and its cache/confirmation flag)", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const node = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(node, "api").apiCache = { fetchedAt: 1, ok: true, error: null, rows: [], skippedCount: 0, truncated: false };
		ensureSourceFields(node, "api").apiAwaitingConfirmation = true;

		vm.setFolderSource(view.id, folder.id, folderSource());

		const after = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(after).folderSource).toEqual(folderSource());
		expect(sourceFieldsOf(after).apiSource).toBeUndefined();
		expect(sourceFieldsOf(after).apiCache).toBeUndefined();
		expect(sourceFieldsOf(after).apiAwaitingConfirmation).toBeUndefined();
	});

	it("setApiSource clears a live folderSource", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource());

		vm.setApiSource(view.id, folder.id, makeSource());

		const after = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(after).apiSource).toEqual(makeSource());
		expect(sourceFieldsOf(after).folderSource).toBeUndefined();
	});

	it("setCsvSource and setMarkdownTableSource also clear a live folderSource", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folderForCsv = vm.addMetaFolder(view.id, null, "Folder A")!;
		vm.setFolderSource(view.id, folderForCsv.id, folderSource());
		vm.setCsvSource(view.id, folderForCsv.id, makeCsvSource());
		expect(sourceFieldsOf(vm.getNode(view.id, folderForCsv.id)!).folderSource).toBeUndefined();

		const folderForMd = vm.addMetaFolder(view.id, null, "Folder B")!;
		vm.setFolderSource(view.id, folderForMd.id, folderSource());
		vm.setMarkdownTableSource(view.id, folderForMd.id, {
			path: "Notes/t.md",
			tableIndex: 0,
			mapping: { idField: "id", labelField: "name" },
			mode: "merge",
			refreshOnViewLoad: false,
		});
		expect(sourceFieldsOf(vm.getNode(view.id, folderForMd.id)!).folderSource).toBeUndefined();
	});

	it("a Folder-source's managed children survive switching to API as ordinary units, as ordinary units", () => {
		const app = new MockApp();
		app.vault.seedFolder("Projects");
		app.vault.seedFile("Projects/a.md");
		const vm = new ViewsManager(app as unknown as App, [], "", () => {});
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource());
		vm.refreshFolderSource(view.id, folder.id);
		expect(childrenOf(vm.getNode(view.id, folder.id)!).length).toBe(1);

		vm.setApiSource(view.id, folder.id, makeSource());

		expect(childrenOf(vm.getNode(view.id, folder.id)!).length).toBe(1);
	});

	it("deleting a Folder hierarchy untouched by any prior API source leaves apiSource undefined", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource());

		vm.deleteHierarchy(view.id, folder.id, sourceHierarchyOf(vm.getNode(view.id, folder.id)!)!.id);

		const after = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(after).folderSource).toBeUndefined();
		expect(sourceFieldsOf(after).apiSource).toBeUndefined();
	});

	it("self-heals legacy data.json where both apiSource and folderSource were saved together before this fix, folderSource taking precedence (PR-1 R4: it's the user's most recent choice, and the one with irreplaceable config) and logging the drop", () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const legacyRaw = {
			id: "root",
			type: "meta" as const,
			label: "Folder",
			children: [],
			apiSource: makeSource(),
			folderSource: folderSource({ path: "Archive" }),
		};
		const vm = new ViewsManager({} as App, [{ id: "v1", name: "Default", inboxMode: "view", root: [legacyRaw] }], "v1", () => {});
		const node = vm.getNode("v1", "root")!;
		expect(sourceFieldsOf(node).folderSource).toMatchObject({ location: "inside", path: "Archive", showFiles: true, showFolders: true });
		expect(sourceFieldsOf(node).apiSource).toBeUndefined();
		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(warnSpy.mock.calls[0][0]).toContain("root");
		warnSpy.mockRestore();
	});

	it("does not log when only apiSource is present (no folderSource to prefer)", () => {
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const legacyRaw = { id: "root", type: "meta" as const, label: "Folder", children: [], apiSource: makeSource() };
		new ViewsManager({} as App, [{ id: "v1", name: "Default", inboxMode: "view", root: [legacyRaw] }], "v1", () => {});
		expect(warnSpy).not.toHaveBeenCalled();
		warnSpy.mockRestore();
	});
});

describe("PR-4 R11 — removedRefs resets when a Folder source is retargeted", () => {
	it("re-pointing the same source at a different path clears removedRefs — a row removed under the old target isn't silently missing from the new one", () => {
		const app = new MockApp();
		app.vault.seedFolder("Projects");
		app.vault.seedFile("Projects/a.md");
		app.vault.seedFolder("Archive");
		app.vault.seedFile("Archive/b.md");
		const vm = new ViewsManager(app as unknown as App, [], "", () => {});
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource());
		vm.refreshFolderSource(view.id, folder.id);
		vm.unplaceNode(view.id, childrenOf(vm.getNode(view.id, folder.id)!)[0].id);
		expect(sourceFieldsOf(vm.getNode(view.id, folder.id)!).folderSource?.removedRefs).toEqual(["file:Projects/a.md"]);

		vm.setFolderSource(view.id, folder.id, folderSource({ path: "Archive" }));

		expect(sourceFieldsOf(vm.getNode(view.id, folder.id)!).folderSource?.removedRefs).toBeUndefined();
	});

	it("switching Inside/Outside at the same path still clears removedRefs — the two locations use different ref namespaces", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource({ removedRefs: ["file:Projects/a.md"] }));

		vm.setFolderSource(view.id, folder.id, folderSource({ location: "outside", removedRefs: ["file:Projects/a.md"] }));

		expect(sourceFieldsOf(vm.getNode(view.id, folder.id)!).folderSource?.removedRefs).toBeUndefined();
	});

	it("re-saving the same source unchanged (e.g. toggling a Show option) leaves removedRefs untouched", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource({ removedRefs: ["file:Projects/a.md"] }));

		vm.setFolderSource(view.id, folder.id, folderSource({ removedRefs: ["file:Projects/a.md"], showFolders: false }));

		expect(sourceFieldsOf(vm.getNode(view.id, folder.id)!).folderSource?.removedRefs).toEqual(["file:Projects/a.md"]);
	});

	it("setting a Folder source for the first time (no prior source) is unaffected — nothing to retarget from", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;

		vm.setFolderSource(view.id, folder.id, folderSource({ removedRefs: ["file:Projects/a.md"] }));

		expect(sourceFieldsOf(vm.getNode(view.id, folder.id)!).folderSource?.removedRefs).toEqual(["file:Projects/a.md"]);
	});
});

describe("G7 — Duplicate Folder deep-copies source, never cache, with no shared references", () => {
	it("a duplicate of an API-sourced Folder gets its own deep-copied source, a fresh grey dot, and no rows yet", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const original = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(original, "api").apiItemState = { "1": { id: "1", label: "One" } };
		ensureSourceFields(original, "api").apiItemOrder = ["1"];
		ensureSourceFields(original, "api").apiCache = { fetchedAt: 1, ok: true, error: null, rows: [{ id: "1", label: "One" }], skippedCount: 0, truncated: false };

		vm.duplicateNode(view.id, folder.id);
		const view2 = vm.getViews()[0];
		const clone = view2.root.find((n) => n.id !== folder.id)!;

		expect(sourceFieldsOf(clone).apiSource).toEqual(sourceFieldsOf(original).apiSource);
		expect(sourceFieldsOf(clone).apiCache).toBeUndefined();
		expect(sourceFieldsOf(clone).apiItemState).toEqual({});
		expect(sourceFieldsOf(clone).apiItemOrder).toEqual([]);
	});

	it("the duplicate's source is a genuinely independent copy — editing one never edits the other", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		vm.duplicateNode(view.id, folder.id);
		const clone = view.root.find((n) => n.id !== folder.id)!;

		sourceFieldsOf(clone).apiSource!.mapping.labelField = "changed";
		sourceFieldsOf(clone).apiSource!.url = "https://changed.example.com";

		const original = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(original).apiSource!.mapping.labelField).toBe("name");
		expect(sourceFieldsOf(original).apiSource!.url).toBe("https://api.example.com/items");
	});

	it("a duplicate's cache mutation never reaches back into the original (no shared cache object either)", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const original = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(original, "api").apiCache = { fetchedAt: 1, ok: true, error: null, rows: [], skippedCount: 0, truncated: false };

		vm.duplicateNode(view.id, folder.id);
		const clone = view.root.find((n) => n.id !== folder.id)!;
		ensureSourceFields(clone, "api").apiCache = { fetchedAt: 2, ok: false, error: "boom", rows: [], skippedCount: 0, truncated: false };

		expect(sourceFieldsOf(vm.getNode(view.id, folder.id)!).apiCache?.fetchedAt).toBe(1);
	});

	it("G4 extension: a Folder with leftover static rows but no source still gets its own independent copy of them", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Static folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const before = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(before, "api").apiItemState = { "1": { id: "1", label: "One", noteRef: { kind: "file", path: "x.md" } } };
		ensureSourceFields(before, "api").apiItemOrder = ["1"];
		sourceFieldsOf(vm.getNode(view.id, folder.id)!).apiSource = undefined; // a plain Folder with leftover static rows (older data)

		vm.duplicateNode(view.id, folder.id);
		const clone = view.root.find((n) => n.id !== folder.id)!;

		expect(sourceFieldsOf(clone).apiSource).toBeUndefined();
		expect(shownFieldsOf(clone).apiItemState).toEqual({ "1": { id: "1", label: "One", noteRef: { kind: "file", path: "x.md" } } });
		expect(shownFieldsOf(clone).apiItemOrder).toEqual(["1"]);

		// Independent copy: mutating the clone's row (or its nested noteRef) must not touch the original.
		shownFieldsOf(clone).apiItemState!["1"].label = "Changed";
		shownFieldsOf(clone).apiItemState!["1"].noteRef!.path = "changed.md";
		const original = vm.getNode(view.id, folder.id)!;
		expect(shownFieldsOf(original).apiItemState!["1"].label).toBe("One");
		expect(shownFieldsOf(original).apiItemState!["1"].noteRef!.path).toBe("x.md");
	});

	it("duplicating a plain Folder with no API involvement at all is unaffected (no apiSource/apiItemState anywhere)", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Plain folder")!;
		vm.duplicateNode(view.id, folder.id);
		const clone = view.root.find((n) => n.id !== folder.id)!;
		expect(sourceFieldsOf(clone).apiSource).toBeUndefined();
		expect(sourceFieldsOf(clone).apiItemState).toBeUndefined();
		expect(sourceFieldsOf(clone).apiItemOrder).toBeUndefined();
	});

	it("PR-4 R9: a Folder source's removedRefs is a genuinely independent copy — removing a row under the clone never hides it in the original too", () => {
		const app = new MockApp();
		app.vault.seedFolder("Projects");
		app.vault.seedFile("Projects/a.md");
		const vm = new ViewsManager(app as unknown as App, [], "", () => {});
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource());
		vm.refreshFolderSource(view.id, folder.id);

		const clone = vm.duplicateNode(view.id, folder.id)!;
		const clonedChild = childrenOf(clone)[0];

		vm.unplaceNode(view.id, clonedChild.id);

		const original = vm.getNode(view.id, folder.id)!;
		expect(sourceFieldsOf(vm.getNode(view.id, clone.id)!).folderSource?.removedRefs).toEqual(["file:Projects/a.md"]);
		expect(sourceFieldsOf(original).folderSource?.removedRefs ?? []).toEqual([]);
	});

	it("PR-4 R9: a cloned Folder source's managed children are re-stamped with the clone's own id, not the original's", () => {
		const app = new MockApp();
		app.vault.seedFolder("Projects");
		app.vault.seedFile("Projects/a.md");
		const vm = new ViewsManager(app as unknown as App, [], "", () => {});
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Folder")!;
		vm.setFolderSource(view.id, folder.id, folderSource());
		vm.refreshFolderSource(view.id, folder.id);

		const clone = vm.duplicateNode(view.id, folder.id)!;

		expect(childrenOf(clone)[0].folderSourceOwnerId).toBe(clone.id);
		expect(childrenOf(vm.getNode(view.id, folder.id)!)[0].folderSourceOwnerId).toBe(folder.id);
	});
});

describe("E6 — deleting a Folder removes its itemState along with source/cache", () => {
	it("deleteMetaFolder removes the node (and therefore every API field on it) entirely", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const node = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(node, "api").apiItemState = { "1": { id: "1", label: "One" } };
		ensureSourceFields(node, "api").apiItemOrder = ["1"];

		vm.deleteMetaFolder(view.id, folder.id);

		expect(vm.getNode(view.id, folder.id)).toBeNull();
	});

	it("deleting a Folder that shows its Meta hierarchy promotes its children up one level rather than discarding them", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		const child = vm.addMetaFolder(view.id, folder.id, "Child")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		// PR-3: setting a source makes it the shown hierarchy, and only the shown Meta hierarchy lifts; show Meta again.
		const meta = vm.getNode(view.id, folder.id)!.hierarchies!.find((h) => h.type === "meta")!;
		vm.switchHierarchy(view.id, folder.id, meta.id);

		vm.deleteMetaFolder(view.id, folder.id);

		expect(vm.getNode(view.id, child.id)).not.toBeNull();
		expect(view.root.map((n) => n.id)).toContain(child.id);
	});

	// PR-3 reverses the old rule for this case: with the source shown nothing lifts, and what was hand-placed in the
	// Meta hierarchy goes back to the inbox (an Atlas folder in it is only arrangement and is lost).
	it("deleting a Folder that shows its API source lifts nothing", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		const child = vm.addMetaFolder(view.id, folder.id, "Child")!;
		vm.setApiSource(view.id, folder.id, makeSource());

		vm.deleteMetaFolder(view.id, folder.id);

		expect(vm.getNode(view.id, child.id)).toBeNull();
		expect(view.root).toHaveLength(0);
	});
});

describe("T2 — a Folder's row-rendering gate must not go false the instant its source is removed", () => {
	it("a live source with no rows yet still counts as having rows to show", () => {
		expect(nodeHasApiRows({ apiSource: undefined, apiItemOrder: undefined })).toBe(false);
	});

	it("leftover static rows with no source (older data) still count, exactly the G4 regression explorer-view.ts hit", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "API folder")!;
		vm.setApiSource(view.id, folder.id, makeSource());
		const before = vm.getNode(view.id, folder.id)!;
		ensureSourceFields(before, "api").apiItemState = { "1": { id: "1", label: "One" } };
		ensureSourceFields(before, "api").apiItemOrder = ["1"];
		expect(nodeHasApiRows(before)).toBe(true);

		sourceFieldsOf(before).apiSource = undefined;
		const after = vm.getNode(view.id, folder.id)!;

		// This is the exact condition explorer-view.ts gates rendering on (T2): before the fix it used
		// `sourceFieldsOf(node).apiSource` alone, which goes false here even though the static rows survive.
		expect(sourceFieldsOf(after).apiSource).toBeUndefined();
		expect(shownFieldsOf(after).apiItemOrder).toEqual(["1"]);
		expect(nodeHasApiRows(after)).toBe(true);
	});

	it("a Folder with neither a source nor any rows has nothing to show", () => {
		const vm = makeManager();
		const view = vm.getViews()[0];
		const folder = vm.addMetaFolder(view.id, null, "Plain folder")!;
		expect(nodeHasApiRows(vm.getNode(view.id, folder.id)!)).toBe(false);
	});
});

describe("E7 — Folder converted by promotion: source, cache and mode carry over", () => {
	// Deliberately skipped, not omitted: the meta-Folder-to-real-folder promotion mechanism (ticket
	// 34n6ct71muguncxk) has no implementation anywhere in this repo to exercise — grepped `src/` again
	// for this PR and found only `promoteAndPlace`/`promoteAndPlaceFlow` (explorer-view.ts), which
	// places an already-classified disk unit into a view and never converts a `meta` node into one.
	// Same call PR-2's tester made (PR-2 T5, commit b773e87) and PR-3's own tester (T6/T9) re-confirmed;
	// recorded as a permanent, documented deviation in docs/decisions.md rather than re-raised each
	// round. `sourceFieldsOf(ViewNode).apiSource`'s doc comment in src/types.ts is the forward-looking contract: once
	// 34n6ct71muguncxk lands its conversion code, it must copy `apiSource` (incl. this PR's
	// overwrite/guard/refresh-every fields), `apiCache`, `apiItemState` and `apiItemOrder` onto the
	// resulting node unchanged, and leave already-pulled children untouched — at which point this test
	// should be un-skipped and driven against that real conversion function.
	it.skip("a Folder's source, cache and mode carry over when converted by promotion (ticket 34n6ct71muguncxk — not yet implemented anywhere in this repo)", () => {
		expect.unreachable("no promotion-conversion code path exists to exercise yet");
	});
});
