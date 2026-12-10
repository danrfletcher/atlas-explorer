import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BACKUP_FILE, backupDataFile, migrateHierarchies, needsHierarchyMigration, type BackupAdapter } from "../../src/hierarchy-migration";
import { HIERARCHIES_VERSION, flatChildren, shownHierarchyOf, sourceFieldsOf } from "../../src/hierarchies";
import type { Hierarchy, View, ViewNode } from "../../src/types";

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "../fixtures", name), "utf8"));
const mapping = { idField: "id", labelField: "name" };
const unit = (id: string, path: string, extra: Record<string, unknown> = {}) => ({ id, type: "unit", ref: { kind: "file", path }, children: [], ...extra });
const meta = (id: string, children: unknown[] = [], extra: Record<string, unknown> = {}) => ({ id, type: "meta", label: id, children, ...extra });
const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id, kind: "placeholder", ...extra });
const FOLDER = { type: "folder", location: "inside", path: "Projects", showFiles: true, showFolders: true };
const API = { type: "api", url: "https://api.example.com/items", method: "GET", mapping, mode: "merge" };
const CSV = { type: "csv", path: "Data/items.csv", mapping, mode: "merge" };
const MD = { type: "markdown-table", path: "Data/table.md", tableIndex: 0, mapping, mode: "merge" };

/** Runs the migration over one view holding `root` and returns the migrated root. */
function migrateRoot(root: unknown[]): ViewNode[] {
	const result = migrateHierarchies({ views: [{ id: "v", name: "V", root }] });
	expect(result.migrated).toBe(true);
	return ((result.data as { views: View[] }).views[0].root);
}

const names = (node: ViewNode) => (node.hierarchies ?? []).map((h) => `${h.name}:${h.type}`);

describe("migrateHierarchies — the shape rules (G14)", () => {
	const staticRows = { apiItemState: { a: row("a") }, apiItemOrder: ["a"] };
	const table: { name: string; node: Record<string, unknown>; hierarchies: string[]; shown: string | undefined }[] = [
		{ name: "an empty row stores nothing", node: unit("x", "A.md"), hierarchies: [], shown: undefined },
		{ name: "an empty module (no hand-placed items) stores nothing", node: meta("x"), hierarchies: [], shown: undefined },
		{ name: "hand-placed children only → Meta", node: meta("x", [unit("c", "C.md")]), hierarchies: ["Meta:meta"], shown: "Meta" },
		{ name: "Folder source only → Folder", node: meta("x", [], { folderSource: FOLDER }), hierarchies: ["Folder:folder"], shown: "Folder" },
		{ name: "API source only → API", node: meta("x", [], { apiSource: API, ...staticRows }), hierarchies: ["API:api"], shown: "API" },
		{ name: "CSV source only → CSV", node: meta("x", [], { csvSource: CSV, ...staticRows }), hierarchies: ["CSV:csv"], shown: "CSV" },
		{ name: "Markdown Table source only → Markdown Table", node: meta("x", [], { markdownTableSource: MD, ...staticRows }), hierarchies: ["Markdown Table:markdown-table"], shown: "Markdown Table" },
		{ name: "API source plus hand-placed children → both, Meta shown", node: meta("x", [unit("c", "C.md")], { apiSource: API, ...staticRows }), hierarchies: ["Meta:meta", "API:api"], shown: "Meta" },
		{ name: "CSV source plus hand-placed children → both, Meta shown", node: meta("x", [unit("c", "C.md")], { csvSource: CSV, ...staticRows }), hierarchies: ["Meta:meta", "CSV:csv"], shown: "Meta" },
		{ name: "Markdown Table plus hand-placed children → both, Meta shown", node: meta("x", [unit("c", "C.md")], { markdownTableSource: MD, ...staticRows }), hierarchies: ["Meta:meta", "Markdown Table:markdown-table"], shown: "Meta" },
		{
			name: "Folder source (inside) plus a hand-placed child → both, Meta shown, managed rows in Folder",
			node: meta("x", [unit("m", "Projects/a.md", { folderSourceManaged: true, folderSourceOwnerId: "x" }), unit("c", "C.md")], { folderSource: FOLDER }),
			hierarchies: ["Meta:meta", "Folder:folder"],
			shown: "Meta",
		},
		{
			name: "Folder source (outside) plus a hand-placed child → both, Meta shown",
			node: meta("x", [unit("m", "Other/a.md", { folderSourceManaged: true, folderSourceOwnerId: "x" }), unit("c", "C.md")], { folderSource: { ...FOLDER, location: "outside", path: "" } }),
			hierarchies: ["Meta:meta", "Folder:folder"],
			shown: "Meta",
		},
		{ name: "static rows left by a removed source stay with Meta", node: meta("x", [], { ...staticRows }), hierarchies: ["Meta:meta"], shown: "Meta" },
	];

	for (const { name, node, hierarchies, shown } of table) {
		it(name, () => {
			const [migrated] = migrateRoot([node]);
			expect(names(migrated)).toEqual(hierarchies);
			expect(shown === undefined ? undefined : (shownHierarchyOf(migrated) as Hierarchy).name).toBe(shown);
			// Nothing of the old shape is left on the row.
			for (const key of ["children", "apiSource", "csvSource", "markdownTableSource", "folderSource", "apiCache", "apiItemState", "apiItemOrder", "apiAwaitingConfirmation"]) {
				expect(migrated, key).not.toHaveProperty(key);
			}
			if (hierarchies.length === 0) {
				expect(migrated).not.toHaveProperty("hierarchies");
				expect(migrated).not.toHaveProperty("shownHierarchyId");
			}
		});
	}

	it("a source hierarchy keeps its config, cache, static rows and awaiting-confirmation flag", () => {
		const cache = { fetchedAt: 1, ok: true, error: null, rows: [{ id: "a", label: "a" }], skippedCount: 0, truncated: false };
		const [node] = migrateRoot([meta("x", [unit("c", "C.md")], { apiSource: API, apiCache: cache, apiItemState: { a: row("a") }, apiItemOrder: ["a"], apiAwaitingConfirmation: true })]);
		const fields = sourceFieldsOf(node);
		expect(fields.apiSource).toMatchObject({ url: API.url, mode: "merge" });
		expect(fields.apiCache).toEqual(cache);
		expect(fields.apiItemOrder).toEqual(["a"]);
		expect(fields.apiItemState?.a.label).toBe("a");
		expect(fields.apiAwaitingConfirmation).toBe(true);
		// The hand-placed child is in Meta, which has none of the source's state.
		const metaH = node.hierarchies?.find((h) => h.type === "meta");
		expect(metaH?.children.map((c) => c.id)).toEqual(["c"]);
		expect(metaH).not.toHaveProperty("apiCache");
		expect(metaH).not.toHaveProperty("apiItemState");
	});

	it("hand-placed rows keep their order, and nested rows are migrated too", () => {
		const [node] = migrateRoot([meta("x", [unit("a", "A.md"), meta("sub", [unit("b", "B.md")], { csvSource: CSV }), unit("z", "Z.md")])]);
		expect(flatChildren(node).map((c) => c.id)).toEqual(["a", "sub", "z"]);
		const sub = flatChildren(node)[1];
		expect(names(sub)).toEqual(["Meta:meta", "CSV:csv"]);
	});

	it("keeps unknown extra fields on rows and on the data", () => {
		const result = migrateHierarchies({ extraTopLevel: { a: 1 }, views: [{ id: "v", name: "V", extraView: true, root: [meta("x", [unit("c", "C.md", { mystery: [1, 2] })], { mystery: "kept" })] }] });
		const data = result.data as { extraTopLevel: unknown; views: (View & { extraView: boolean })[] };
		expect(data.extraTopLevel).toEqual({ a: 1 });
		expect(data.views[0].extraView).toBe(true);
		const node = data.views[0].root[0] as ViewNode & { mystery: string };
		expect(node.mystery).toBe("kept");
		expect((flatChildren(node)[0] as ViewNode & { mystery: number[] }).mystery).toEqual([1, 2]);
	});
});

describe("migrateHierarchies — rows dragged out of a Folder source (E23)", () => {
	const owner = (children: unknown[]) => meta("owner", children, { folderSource: FOLDER });
	const managed = (id: string, ownerId: string, extra: Record<string, unknown> = {}) => unit(id, `Projects/${id}.md`, { folderSourceManaged: true, folderSourceOwnerId: ownerId, ...extra });
	const markers = ["folderSourceManaged", "folderSourceOwnerId", "folderSourceHiddenAtSave"];

	const cases: { name: string; relocated: Record<string, unknown>; check: (n: ViewNode) => void }[] = [
		{ name: "with no extras", relocated: managed("r", "owner", { folderSourceHiddenAtSave: true }), check: () => {} },
		{ name: "with children of its own", relocated: managed("r", "owner", { children: [unit("kid", "Kid.md")] }), check: (n) => expect(flatChildren(n).map((c) => c.id)).toEqual(["kid"]) },
		{ name: "with an explicit status", relocated: managed("r", "owner", { explicitStatusId: "s1" }), check: (n) => expect(n.explicitStatusId).toBe("s1") },
		{ name: "with a note", relocated: managed("r", "owner", { noteRef: { kind: "file", path: "Note.md" } }), check: (n) => expect((n as unknown as { noteRef: unknown }).noteRef).toEqual({ kind: "file", path: "Note.md" }) },
	];

	for (const { name, relocated, check } of cases) {
		it(`a relocated row ${name} becomes a plain row in the Meta hierarchy where it sits`, () => {
			const root = migrateRoot([owner([managed("home", "owner")]), meta("holder", [relocated])]);
			const holder = root[1];
			expect(names(holder)).toEqual(["Meta:meta"]);
			const [moved] = flatChildren(holder);
			expect(moved.id).toBe("r");
			for (const key of markers) expect(moved, key).not.toHaveProperty(key);
			check(moved);
		});
	}

	it("a managed row still directly under its owner stays in the owner's Folder hierarchy and stays managed", () => {
		const root = migrateRoot([owner([managed("home", "owner", { explicitStatusId: "s1" }), unit("hand", "Hand.md")]), meta("holder", [managed("gone", "owner")])]);
		const [ownerNode] = root;
		expect(names(ownerNode)).toEqual(["Meta:meta", "Folder:folder"]);
		const folderH = ownerNode.hierarchies?.find((h) => h.type === "folder");
		expect(folderH?.children.map((c) => c.id)).toEqual(["home"]);
		expect(folderH?.children[0]).toMatchObject({ folderSourceManaged: true, folderSourceOwnerId: "owner", explicitStatusId: "s1" });
		expect(ownerNode.hierarchies?.find((h) => h.type === "meta")?.children.map((c) => c.id)).toEqual(["hand"]);
	});

	it("a relocated row at the top of the view is a plain row too", () => {
		const root = migrateRoot([owner([]), managed("top", "owner")]);
		expect(root[1]).not.toHaveProperty("folderSourceManaged");
		expect(root[1].id).toBe("top");
	});

	it("a managed row whose owner is not in the view is left as it was", () => {
		const root = migrateRoot([meta("holder", [managed("lost", "nowhere")])]);
		const [lost] = flatChildren(root[0]);
		expect(lost).toMatchObject({ folderSourceManaged: true, folderSourceOwnerId: "nowhere" });
	});
});

describe("migrateHierarchies — one source per row", () => {
	it("a node with both apiSource and csvSource keeps the one the load sanitiser keeps (api), as one source hierarchy", () => {
		const [node] = migrateRoot([meta("x", [], { apiSource: API, csvSource: CSV })]);
		expect(names(node)).toEqual(["API:api"]);
		expect(sourceFieldsOf(node).csvSource).toBeUndefined();
	});

	it("folder wins over api, and csv over markdown table", () => {
		expect(names(migrateRoot([meta("x", [], { apiSource: API, folderSource: FOLDER })])[0])).toEqual(["Folder:folder"]);
		expect(names(migrateRoot([meta("x", [], { csvSource: CSV, markdownTableSource: MD })])[0])).toEqual(["CSV:csv"]);
	});

	it("a source the sanitiser drops as unusable is not made a hierarchy", () => {
		const [node] = migrateRoot([meta("x", [unit("c", "C.md")], { apiSource: { url: 5 } })]);
		expect(names(node)).toEqual(["Meta:meta"]);
	});
});

describe("migrateHierarchies — version key and idempotency", () => {
	it("stamps the version and leaves the loaded object untouched", () => {
		const input = { views: [{ id: "v", name: "V", root: [meta("x", [unit("c", "C.md")])] }] };
		const before = JSON.stringify(input);
		const result = migrateHierarchies(input);
		expect((result.data as { hierarchiesVersion: number }).hierarchiesVersion).toBe(HIERARCHIES_VERSION);
		expect(JSON.stringify(input)).toBe(before);
	});

	it("migrating already-migrated data returns it unchanged (the same object)", () => {
		const once = migrateHierarchies(fixture("data-hierarchies-multi-view.json"));
		expect(once.migrated).toBe(true);
		const twice = migrateHierarchies(once.data);
		expect(twice.migrated).toBe(false);
		expect(twice.data).toBe(once.data);
	});

	it("migrating data that has the new shape but no version key changes nothing but the key", () => {
		const once = migrateHierarchies(fixture("data-hierarchies-multi-view.json")).data as Record<string, unknown>;
		const stripped = structuredClone(once);
		delete stripped.hierarchiesVersion;
		const again = migrateHierarchies(stripped);
		expect(again.migrated).toBe(true);
		expect(again.data).toEqual(once);
	});

	it("needsHierarchyMigration is false for no data and for versioned data", () => {
		expect(needsHierarchyMigration(null)).toBe(false);
		expect(needsHierarchyMigration(undefined)).toBe(false);
		expect(needsHierarchyMigration({ hierarchiesVersion: 1, views: [] })).toBe(false);
		expect(needsHierarchyMigration({ views: [] })).toBe(true);
	});
});

describe("migrateHierarchies — malformed input", () => {
	it("loads data with no views, a view with no root, an empty view and a non-array root without throwing", () => {
		for (const data of [{}, { views: [] }, { views: [{ id: "v" }] }, { views: [{ id: "v", root: [] }] }, { views: [{ id: "v", root: "no" }] }, { views: "no" }, { views: [null, 5] }]) {
			expect(() => migrateHierarchies(data), JSON.stringify(data)).not.toThrow();
		}
	});

	it("a row with children missing or not an array, null entries and primitives in a list, all load", () => {
		const root = migrateRoot([meta("a", [], { children: undefined }), { id: "b", type: "meta", children: "oops" }, { id: "c", type: "meta" }, null, 7, meta("d", [null, "x", unit("ok", "Ok.md")])]);
		const kept = root.filter((n) => n && typeof n === "object");
		expect(kept.map((n) => n.id)).toEqual(["a", "b", "c", "d"]);
		expect(flatChildren(kept[3]).map((c) => c.id)).toEqual(["ok"]);
		expect(kept[1]).not.toHaveProperty("children");
	});

	it("duplicate ids and a repeated row object never loop, and every well-formed row survives", () => {
		const shared = unit("s", "S.md");
		const root = migrateRoot([meta("a", [shared, shared, unit("s", "Other.md")]), meta("a", [unit("z", "Z.md")])]);
		expect(flatChildren(root[0]).map((c) => c.id)).toEqual(["s", "s", "s"]);
		expect(flatChildren(root[1]).map((c) => c.id)).toEqual(["z"]);
	});

	it("a cycle (a child that is its own ancestor) terminates and keeps every row", () => {
		const a = meta("a", []);
		const b = meta("b", [a]);
		(a.children as unknown[]).push(b);
		const root = migrateRoot([a]);
		expect(root).toHaveLength(1);
		expect(flatChildren(root[0]).map((c) => c.id)).toEqual(["b"]);
	});

	it("5,000 rows and three sources migrate in under a second", () => {
		const rows = Array.from({ length: 5000 }, (_, i) => unit(`r${i}`, `Notes/${i}.md`));
		const root = [
			meta("m1", rows.slice(0, 1700), { apiSource: API, apiItemState: { a: row("a") }, apiItemOrder: ["a"] }),
			meta("m2", rows.slice(1700, 3400), { csvSource: CSV }),
			meta("m3", rows.slice(3400), { markdownTableSource: MD }),
		];
		const started = performance.now();
		const migrated = migrateRoot(root);
		expect(performance.now() - started).toBeLessThan(1000);
		expect(migrated.reduce((n, node) => n + flatChildren(node).length, 0)).toBe(5000);
	});
});

describe("migrateHierarchies — the multi-view fixture (all five source types)", () => {
	const result = migrateHierarchies(fixture("data-hierarchies-multi-view.json"));
	const views = (result.data as { views: View[] }).views;
	const byId = (viewIndex: number, id: string) => views[viewIndex].root.find((n) => n.id === id)!;

	it("splits each source type and nothing disappears", () => {
		expect(names(byId(0, "m-api"))).toEqual(["Meta:meta", "API:api"]);
		expect(names(byId(0, "m-csv"))).toEqual(["CSV:csv"]);
		expect(names(byId(0, "m-md"))).toEqual(["Meta:meta", "Markdown Table:markdown-table"]);
		expect(names(byId(0, "m-fin"))).toEqual(["Meta:meta", "Folder:folder"]);
		expect(names(byId(0, "m-fout"))).toEqual(["Folder:folder"]);
		expect(names(byId(0, "u-empty"))).toEqual([]);
		expect(names(byId(0, "u-mod"))).toEqual(["Meta:meta"]);
		const original = fixture("data-hierarchies-multi-view.json") as { views: View[] };
		const ids = (nodes: ViewNode[]): string[] => nodes.flatMap((n) => [n.id, ...ids(flatChildren(n))]);
		const legacyIds = (nodes: Array<ViewNode & { children?: ViewNode[] }>): string[] => nodes.flatMap((n) => [n.id, ...legacyIds(n.children ?? [])]);
		for (let v = 0; v < views.length; v++) expect(ids(views[v].root).sort()).toEqual(legacyIds(original.views[v].root as never).sort());
	});

	it("keeps the Folder source's managed rows, status and the relocated rows' extras", () => {
		const fin = byId(0, "m-fin");
		expect(fin.hierarchies?.find((h) => h.type === "folder")?.children.map((c) => c.id)).toEqual(["f-1", "f-2"]);
		expect(fin.hierarchies?.find((h) => h.type === "folder")?.children[0].explicitStatusId).toBe("s1");
		const [plain, rich] = flatChildren(byId(0, "m-hold"));
		expect(plain).not.toHaveProperty("folderSourceManaged");
		expect(rich).not.toHaveProperty("folderSourceOwnerId");
		expect(rich.explicitStatusId).toBe("s1");
		expect(flatChildren(rich).map((c) => c.id)).toEqual(["rel-2-kid"]);
	});

	it("two views showing the same module keep their own hierarchy list and shown id (E16)", () => {
		const a = byId(0, "u-mod");
		const b = views[1].root.find((n) => n.id === "u-mod-b")!;
		expect(a.ref).toEqual(b.ref);
		expect(a.hierarchies).not.toBe(b.hierarchies);
		a.shownHierarchyId = "elsewhere";
		expect(b.shownHierarchyId).not.toBe("elsewhere");
	});

	it("never stores a Disk hierarchy or a depth value", () => {
		const text = JSON.stringify(result.data);
		expect(text).not.toContain('"disk"');
		expect(text).not.toContain('"depth"');
	});
});

function fakeAdapter(files: Record<string, string>, opts: { failWrite?: boolean } = {}): BackupAdapter & { files: Record<string, string>; writes: string[]; order: string[] } {
	const order: string[] = [];
	const writes: string[] = [];
	return {
		files,
		writes,
		order,
		async exists(path) {
			return path in files;
		},
		async read(path) {
			order.push(`read:${path}`);
			if (!(path in files)) throw new Error("ENOENT");
			return files[path];
		},
		async write(path, data) {
			order.push(`write:${path}`);
			if (opts.failWrite) throw new Error("disk full");
			writes.push(path);
			files[path] = data;
		},
	};
}

describe("backupDataFile (G14 backup)", () => {
	const DIR = ".obsidian/plugins/atlas";
	const old = `${JSON.stringify(fixture("data-hierarchies-multi-view.json"), null, "\t")}\n`;

	it("writes the previous data.json byte for byte to the backup file, reading it first", async () => {
		const adapter = fakeAdapter({ [`${DIR}/data.json`]: old });
		expect(await backupDataFile(adapter, DIR)).toBe(true);
		expect(adapter.files[`${DIR}/${BACKUP_FILE}`]).toBe(old);
		expect(adapter.order).toEqual([`read:${DIR}/data.json`, `write:${DIR}/${BACKUP_FILE}`]);
		expect(adapter.files[`${DIR}/data.json`]).toBe(old);
	});

	it("never overwrites an existing backup", async () => {
		const adapter = fakeAdapter({ [`${DIR}/data.json`]: old, [`${DIR}/${BACKUP_FILE}`]: "the original" });
		expect(await backupDataFile(adapter, DIR)).toBe(true);
		expect(adapter.writes).toEqual([]);
		expect(adapter.files[`${DIR}/${BACKUP_FILE}`]).toBe("the original");
	});

	it("reports failure when the write fails, the read fails, or there is no adapter", async () => {
		expect(await backupDataFile(fakeAdapter({ [`${DIR}/data.json`]: old }, { failWrite: true }), DIR)).toBe(false);
		const unreadable = fakeAdapter({ [`${DIR}/data.json`]: old });
		unreadable.read = async () => {
			throw new Error("EACCES");
		};
		expect(await backupDataFile(unreadable, DIR)).toBe(false);
		expect(await backupDataFile(undefined, DIR)).toBe(false);
	});

	it("has nothing to back up when no data.json exists", async () => {
		const adapter = fakeAdapter({});
		expect(await backupDataFile(adapter, DIR)).toBe(true);
		expect(adapter.writes).toEqual([]);
	});
});
