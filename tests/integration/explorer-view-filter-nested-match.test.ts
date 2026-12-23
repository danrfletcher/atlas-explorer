/** The Explorer filter keeps, unfolds and un-hides every parent of a match. The real `renderNodeList` of a real
 * `AtlasExplorerView`, over the real `ViewsManager` and `UnitIndex` on an in-memory vault. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceLeaf } from "obsidian";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import AtlasPlugin from "../../src/main";
import { AtlasExplorerView } from "../../src/explorer-view";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { UnitIndex } from "../../src/unit-index";
import { ViewsManager } from "../../src/views";
import { childrenOf, DISK_HIERARCHY_ID } from "../../src/hierarchies";
import type { ApiItemState, FolderSourceConfig, Hierarchy, HierarchyDepth, View, ViewNode } from "../../src/types";
import { listOutsideChildrenUnder } from "../../src/folder-source-outside";
import { App, Notice } from "../mocks/obsidian";
import { makeStatusesManager } from "../unit/explorer-view-sort-truncate-helpers";
import { seedRoot } from "../helpers";

// The mock's `setIcon` draws nothing; record the icon so a chevron's open or closed state can be asserted.
vi.mock("obsidian", async (original) => ({
	...(await original<Record<string, unknown>>()),
	setIcon: (el: HTMLElement, icon: string) => el.setAttribute("data-icon", icon),
}));
// A passthrough, so the reads of Outside-Vault folders can be counted.
vi.mock("../../src/folder-source-outside", async (original) => {
	const real = await original<typeof import("../../src/folder-source-outside")>();
	return { ...real, listOutsideChildrenUnder: vi.fn(real.listOutsideChildrenUnder) };
});

type Internals = {
	filterText: string;
	renderNodeList: (nodes: ViewNode[], container: HTMLElement, view: View, depth: number, ancestors: unknown[]) => Promise<void>;
	restoreFoldStateAfterFilterClear: () => void;
	subtreeHasMatch: (...args: unknown[]) => Promise<boolean>;
	matchesBeneath: (...args: unknown[]) => Promise<boolean>;
	rowNameMatches: (...args: unknown[]) => Promise<boolean>;
};

const tmpDirs: string[] = [];
afterEach(() => {
	vi.restoreAllMocks();
	for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface World {
	app: App;
	vm: ViewsManager;
	plugin: AtlasPlugin;
	explorer: Internals;
	view: () => View;
	/** A module (a vault-root or nested folder placed as a unit). */
	module: (path: string, parent?: ViewNode) => ViewNode;
	note: (path: string, parent?: ViewNode) => ViewNode;
	folder: (label: string, parent?: ViewNode) => ViewNode;
	get: (node: ViewNode) => ViewNode;
	fold: (...nodes: ViewNode[]) => void;
	render: (query?: string) => Promise<HTMLElement>;
	outsideRoot: { path: string };
}

function world(files: string[] = [], folders: string[] = [], cache: Record<string, Record<string, unknown>> = {}): World {
	const app = new App();
	seedRoot(app as never, files, folders);
	app.metadataCache.getFileCache = ((file: { path: string }) => (cache[file.path] ? { frontmatter: cache[file.path] } : null)) as never;
	const index = new UnitIndex(app as never, { ...DEFAULT_SETTINGS }, [], {}, [], [], {});
	index.rebuild();
	const vm = new ViewsManager(app as never, [], "", () => undefined);
	const outsideRoot = { path: "" };
	const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
	Object.assign(plugin, {
		app,
		settings: { ...DEFAULT_SETTINGS },
		statusesManager: makeStatusesManager(),
		viewsManager: vm,
		unitIndex: index,
		persistDebounced: vi.fn(),
		expandedModuleFolders: new Set<string>(),
		showHiddenModuleItems: {},
		freeBlockTextCache: new Map(),
		folderSourcePathStore: { get: () => outsideRoot.path },
	});
	const explorer = new AtlasExplorerView({} as WorkspaceLeaf, plugin as never) as unknown as Internals;
	const view = (): View => vm.getViews()[0]!;
	const place = (kind: "file" | "folder", p: string, parent?: ViewNode): ViewNode => vm.placeUnit(view().id, { kind, path: p }, parent?.id ?? null)!;
	const get = (node: ViewNode): ViewNode => vm.getNode(view().id, node.id)!;
	return {
		app,
		vm,
		plugin,
		explorer,
		view,
		module: (p, parent) => place("folder", p, parent),
		note: (p, parent) => place("file", p, parent),
		folder: (label, parent) => vm.addMetaFolder(view().id, parent?.id ?? null, label)!,
		get,
		fold: (...nodes) => nodes.forEach((n) => vm.setNodeCollapsed(view().id, n.id, true)),
		render: async (query = "") => {
			const wasActive = !!explorer.filterText.trim();
			explorer.filterText = query;
			if (wasActive && !query.trim()) explorer.restoreFoldStateAfterFilterClear();
			const container = document.createElement("div");
			await explorer.renderNodeList(view().root, container, view(), 0, [view()]);
			return container;
		},
		outsideRoot,
	};
}

const textOf = (row: Element): string => row.querySelector(".atlas-row-text")?.textContent ?? "";
const rows = (c: HTMLElement): HTMLElement[] => Array.from(c.querySelectorAll<HTMLElement>(".atlas-row"));
/** Every row in the DOM, folded away or not. */
const drawn = (c: HTMLElement): string[] => rows(c).map(textOf);
/** The rows on screen: those with no folded ancestor. */
const shown = (c: HTMLElement): string[] => rows(c).filter((r) => !r.closest(".atlas-meta-children.is-collapsed")).map(textOf);
const row = (c: HTMLElement, text: string): HTMLElement => rows(c).find((r) => textOf(r) === text)!;
const isFolded = (c: HTMLElement, text: string): boolean => !!row(c, text).nextElementSibling?.classList.contains("is-collapsed");

function addApiRows(node: ViewNode, ...labels: (string | [string, string])[]): void {
	const items: ApiItemState[] = labels.map((l, i) => (typeof l === "string" ? { id: `row${i}`, label: l } : { id: `row${i}`, label: l[0], secondary: l[1] }));
	node.apiItemOrder = items.map((i) => i.id);
	node.apiItemState = Object.fromEntries(items.map((i) => [i.id, i]));
}

function tableHierarchy(w: World, node: ViewNode, ...labels: string[]): void {
	const draft = { id: "h-table", name: "Table", type: "markdown-table", markdownTableSource: { type: "markdown-table", path: "table.md" }, children: [] } as unknown as Hierarchy;
	const made = w.vm.createSourcedHierarchy(w.view().id, node.id, draft);
	if (!made.ok) throw new Error(made.message);
	addApiRows(w.get(node).hierarchies!.find((h) => h.id === made.id) as unknown as ViewNode, ...labels);
}

function showDisk(w: World, node: ViewNode): void {
	w.vm.switchHierarchy(w.view().id, node.id, DISK_HIERARCHY_ID);
}

/** The setup of the spec's user journey, every row with something under it saved folded. */
function journey() {
	const w = world(["Study.md", "Presentation Course.md", "Cabinet/Presentation.md"], ["People", "Brand", "Cabinet", "Ledger", "Shelf"]);
	const home = w.folder("Home");
	const people = w.module("People", home);
	const study = w.note("Study.md", people);
	const brand = w.module("Brand", study);
	const courses = w.folder("Courses", brand);
	w.note("Presentation Course.md", courses);
	const cabinet = w.module("Cabinet");
	showDisk(w, cabinet);
	const ledger = w.module("Ledger");
	tableHierarchy(w, ledger, "Presentation");
	const shelf = w.module("Shelf");
	w.folder("Presentation Ideas", shelf);
	w.fold(home, people, study, brand, courses, cabinet, ledger, shelf);
	return { w, home, people, study, brand, courses, cabinet, ledger, shelf };
}

describe("golden path", () => {
	it("GP1: with no filter every row saved folded shows closed", async () => {
		const { w } = journey();
		const c = await w.render();
		expect(shown(c)).toEqual(["Home", "Cabinet", "Ledger", "Shelf"]);
	});

	it("GP2: the whole chain to a nested match is on screen, although no parent matches", async () => {
		const { w } = journey();
		const c = await w.render("Presentation");
		for (const name of ["Home", "People", "Study", "Brand", "Courses", "Presentation Course"]) expect(shown(c)).toContain(name);
	});

	it("GP3: clearing the filter folds the opened parents again", async () => {
		const { w } = journey();
		const before = (await w.render()).innerHTML;
		await w.render("Presentation");
		expect((await w.render()).innerHTML).toBe(before);
	});

	it("GP1: typing one key at a time and clearing returns the same tree", async () => {
		const { w } = journey();
		const before = (await w.render()).innerHTML;
		const query = "Presentation";
		for (let i = 1; i <= query.length; i++) await w.render(query.slice(0, i));
		expect((await w.render()).innerHTML).toBe(before);
	});

	it("GP4: a module showing Disk is unfolded with its matching file", async () => {
		const { w } = journey();
		const c = await w.render("Presentation");
		expect(shown(c)).toContain("Cabinet");
		expect(shown(c)).toContain("Presentation.md");
	});

	it("GP5: a module is unfolded with its matching table row", async () => {
		const { w } = journey();
		const c = await w.render("Presentation");
		expect(shown(c)).toContain("Ledger");
		expect(shown(c)).toContain("Presentation");
	});

	it("GP7: a module is unfolded with the matching empty Folder", async () => {
		const { w } = journey();
		const c = await w.render("Presentation");
		expect(shown(c)).toContain("Shelf");
		expect(shown(c)).toContain("Presentation Ideas");
	});
});

describe("one match-beneath rule, for each kind of match", () => {
	const KINDS: Record<string, { seen: string; build: (w: World, alpha: ViewNode) => void }> = {
		"placed item three levels down": {
			seen: "Zebra note",
			build: (w, alpha) => void w.note("Zebra note.md", w.folder("Inner", w.module("Delta", alpha))),
		},
		"API row label": { seen: "Zebra row", build: (w, alpha) => tableHierarchy(w, alpha, "Zebra row") },
		"Disk file": { seen: "zebra.pdf", build: (w, alpha) => showDisk(w, alpha) },
		"Disk folder name": { seen: "Zebra box", build: (w, alpha) => showDisk(w, alpha) },
		"Folder name": { seen: "Zebra Ideas", build: (w, alpha) => void w.folder("Zebra Ideas", alpha) },
	};

	const DISK_FILES: Record<string, { files: string[]; folders: string[] }> = {
		"Disk file": { files: ["Alpha/zebra.pdf"], folders: [] },
		"Disk folder name": { files: [], folders: ["Alpha/Zebra box"] },
	};

	/** Three completed modules; only `Alpha` can hold the match. */
	function scene(kind: string | null, governance: Record<string, unknown> = {}) {
		const disk = DISK_FILES[kind ?? ""] ?? { files: [], folders: [] };
		const w = world(["Zebra note.md", ...disk.files], ["Alpha", "Beta", "Gamma", "Delta", ...disk.folders]);
		const [alpha, beta, gamma] = ["Alpha", "Beta", "Gamma"].map((p) => w.module(p));
		if (kind) KINDS[kind]!.build(w, alpha!);
		else w.note("Zebra note.md");
		w.vm.updateStatusGovernance(w.view().id, null, { statusEnabled: true, statusSetId: "S", ...governance });
		for (const m of [alpha!, beta!, gamma!]) w.vm.setExplicitStatus(w.view().id, m.id, m === gamma ? "cancelled" : "done");
		return { w, alpha: alpha!, beta: beta!, gamma: gamma! };
	}

	for (const kind of Object.keys(KINDS)) {
		const { seen } = KINDS[kind]!;
		describe(kind, () => {
			it("keep: the module whose own name does not match is drawn", async () => {
				const { w } = scene(kind);
				const c = await w.render("zebra");
				expect(shown(c)).toContain("Alpha");
				expect(shown(c)).toContain(seen);
				expect(drawn(c)).not.toContain("Beta");
			});

			it("unfold: every parent of the match opens although saved folded, and closes again", async () => {
				const { w, alpha } = scene(kind);
				w.fold(alpha);
				const folderOrModule = childrenOf(w.get(alpha))[0];
				if (folderOrModule) w.fold(folderOrModule);
				expect(shown(await w.render("zebra"))).toContain(seen);
				const cleared = await w.render();
				expect(shown(cleared)).not.toContain(seen);
				expect(isFolded(cleared, "Alpha")).toBe(true);
			});

			it.each([
				["Hide completed", { hideCompleted: true }, "done"],
				["Hide cancelled", { hideCancelled: true }, "cancelled"],
			])("%s: the parent is drawn while filtering and hidden again after", async (_label, governance, status) => {
				const { w, alpha } = scene(kind, governance);
				w.vm.setExplicitStatus(w.view().id, alpha.id, status);
				expect(drawn(await w.render())).not.toContain("Alpha");
				expect(shown(await w.render("zebra"))).toContain("Alpha");
				expect(drawn(await w.render())).not.toContain("Alpha");
			});

			it("Truncate: the parent renders alone and the placeholder still counts the others (F3)", async () => {
				const { w, gamma } = scene(kind, { truncatedStatuses: { done: { enabled: true, label: "Finished" } } });
				w.vm.setExplicitStatus(w.view().id, gamma.id, "done");
				expect(drawn(await w.render())).toContain("3 Finished");
				const c = await w.render("zebra");
				expect(shown(c)).toContain("Alpha");
				expect(drawn(c)).toContain("2 Finished");
			});
		});
	}

	it("no-match control: the module is dropped, hidden and truncated as on the base", async () => {
		const { w, alpha } = scene(null, { truncatedStatuses: { done: { enabled: true, label: "Finished" } }, hideCancelled: true });
		w.fold(alpha);
		const c = await w.render("zebra");
		expect(drawn(c)).not.toContain("Alpha");
		expect(drawn(c)).not.toContain("Gamma");
		expect(drawn(c)).toContain("2 Finished");
	});

	it("matches an API row's secondary text", async () => {
		const w = world([], ["Alpha"]);
		tableHierarchy(w, w.module("Alpha"), "Plain");
		const holder = w.view().root[0]!.hierarchies!.find((h) => h.id === "h-table") as unknown as ViewNode;
		addApiRows(holder, ["Plain", "zebra crossing"]);
		expect(shown(await w.render("zebra"))).toEqual(["Alpha", "Plain"]);
	});

	it("a completed Folder named for the query is drawn while filtering", async () => {
		const w = world();
		const done = w.folder("Zebra archive");
		w.vm.updateStatusGovernance(w.view().id, null, { statusEnabled: true, statusSetId: "S", hideCompleted: true });
		w.vm.setExplicitStatus(w.view().id, done.id, "done");
		expect(drawn(await w.render())).toEqual([]);
		expect(drawn(await w.render("zebra"))).toEqual(["Zebra archive"]);
	});

	it("opens a folded Folder above a matching Folder name", async () => {
		const w = world();
		const outer = w.folder("Outer");
		const inner = w.folder("Inner", outer);
		w.folder("Zebra", inner);
		w.fold(outer, inner);
		expect(shown(await w.render("zebra"))).toEqual(["Outer", "Inner", "Zebra"]);
	});

	it("a (missing) row with a match beneath is kept, badge unchanged", async () => {
		const w = world(["Zebra note.md"]);
		const gone = w.note("Gone.md");
		w.note("Zebra note.md", gone);
		w.fold(gone);
		const c = await w.render("zebra");
		expect(shown(c)).toContain("Zebra note");
		expect(row(c, "Gone.md").textContent).toContain("(missing)");
	});
});

/** A Folder source over `Jobs/` inside a module `Wrap`, rules `status = active` in overwrite mode. */
function sourced(files: Record<string, string>) {
	const cache: Record<string, Record<string, unknown>> = {};
	for (const [name, status] of Object.entries(files)) cache[`Jobs/${name}.md`] = { status };
	const w = world([...Object.keys(cache), "Zebra note.md", "Other.md"], ["Jobs", "Wrap"], cache);
	const wrap = w.module("Wrap");
	const jobs = w.folder("Job search", wrap);
	const source: FolderSourceConfig = { type: "folder", location: "inside", path: "Jobs", showFiles: true, showFolders: false, refreshOnViewLoad: false, mode: "overwrite" };
	w.vm.setFolderSource(w.view().id, jobs.id, source);
	w.vm.refreshFolderSource(w.view().id, jobs.id);
	w.vm.onMetadataResolved();
	const managed = (name: string): ViewNode => childrenOf(w.get(jobs)).find((n) => n.ref?.path === `Jobs/${name}.md`)!;
	const applyRules = () => {
		w.vm.setFolderSource(w.view().id, jobs.id, { ...source, filters: { files: { yaml: { rules: [{ key: "status", value: "active" }] } } } });
		w.vm.onMetadataResolved();
	};
	w.fold(wrap, jobs);
	return { w, wrap, jobs, managed, applyRules, cache };
}

describe("edge cases", () => {
	it.each(["", "   "])("E1: the query %j draws the unfiltered tree and walks nothing", async (query) => {
		const { w } = journey();
		const before = (await w.render()).innerHTML;
		const spies = (["subtreeHasMatch", "matchesBeneath", "rowNameMatches"] as const).map((m) => vi.spyOn(w.explorer, m));
		expect((await w.render(query)).innerHTML).toBe(before);
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	it("E2: a hidden row never counts by its own name or its API rows", async () => {
		const { w, managed, applyRules } = sourced({ "zebra-hidden": "done", plain: "active" });
		addApiRows(managed("zebra-hidden"), "zebra row");
		applyRules();
		const c = await w.render("zebra");
		expect(drawn(c)).toEqual([]);
	});

	it("E2: a child lifted from a hidden row counts, and so does what is under it", async () => {
		const { w, managed, applyRules } = sourced({ parent: "done" });
		const lifted = w.folder("Lifted", managed("parent"));
		w.note("Zebra note.md", lifted);
		applyRules();
		const c = await w.render("zebra");
		expect(shown(c)).toEqual(["Wrap", "Job search", "Lifted", "Zebra note"]);
	});

	it("E2: a hidden child of a hidden row is neither drawn nor counted, nor is anything under it", async () => {
		const { w, managed, applyRules } = sourced({ parent: "done", child: "done" });
		w.vm.moveNode(w.view().id, managed("child").id, managed("parent").id, 0);
		const child = childrenOf(managed("parent"))[0]!;
		w.note("Zebra note.md", child);
		addApiRows(w.get(child), "zebra row");
		applyRules();
		const c = await w.render("zebra");
		expect(drawn(c)).not.toContain("Wrap");
		expect(drawn(c)).not.toContain("Zebra note");
		expect(drawn(c)).not.toContain("zebra row");
	});

	it("a filtered-out row with a match beneath is kept, badge unchanged", async () => {
		const { w, jobs, managed, cache } = sourced({ acme: "active" });
		w.note("Zebra note.md", managed("acme"));
		w.vm.setFolderSource(w.view().id, jobs.id, {
			type: "folder", location: "inside", path: "Jobs", showFiles: true, showFolders: false, refreshOnViewLoad: false, mode: "merge",
			filters: { files: { yaml: { rules: [{ key: "status", value: "active" }] } } },
		});
		w.vm.onMetadataResolved();
		cache["Jobs/acme.md"] = { status: "done" };
		w.vm.onMetadataResolved();
		const c = await w.render("zebra");
		expect(shown(c)).toContain("Zebra note");
		expect(row(c, "acme").textContent).toContain("filtered out");
	});

	/** An Outside-the-vault source on the Folder `Away` inside a module `Wrap`, over a real temp folder. */
	function outside(files: string[]) {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-filter-"));
		tmpDirs.push(root);
		for (const f of files) fs.writeFileSync(path.join(root, f), "");
		const w = world(["Zebra note.md", "notes.md"], ["Wrap"]);
		w.outsideRoot.path = root;
		const wrap = w.module("Wrap");
		const away = w.folder("Away", wrap);
		w.vm.setFolderSource(w.view().id, away.id, { type: "folder", location: "outside", showFiles: true, showFolders: true, refreshOnViewLoad: false, mode: "merge" } as FolderSourceConfig);
		w.vm.refreshFolderSource(w.view().id, away.id, root);
		w.fold(wrap, away);
		return { w, wrap, away, root };
	}

	it("E3: an unresolved Outside row and a child nested under it do not count", async () => {
		const { w, away, root } = outside(["zebra.txt"]);
		w.note("Zebra note.md", childrenOf(w.get(away))[0]!);
		expect(shown(await w.render("zebra"))).toEqual(["Wrap", "Away", "zebra.txt", "Zebra note"]);
		await w.render();
		fs.rmSync(root, { recursive: true, force: true });
		// The resolve check is cached per render pass; a real render starts with an empty cache.
		Object.assign(w.explorer, { outsideResolvedCache: new Map() });
		const c = await w.render("zebra");
		expect(drawn(c)).not.toContain("Wrap");
		expect(drawn(c)).not.toContain("Zebra note");
	});

	it("E9: an Outside row is tested on the file name it draws", async () => {
		const { w } = outside(["notes.md"]);
		const c = await w.render("notes.md");
		expect(shown(c)).toEqual(["Wrap", "Away", "notes.md"]);
	});

	it("E4: a module showing Disk does not count its stored Meta children", async () => {
		const w = world(["Zebra note.md"], ["Cabinet"]);
		const cabinet = w.module("Cabinet");
		w.note("Zebra note.md", cabinet);
		showDisk(w, cabinet);
		expect(drawn(await w.render("zebra"))).toEqual([]);
	});

	it("E4: a module with two hierarchies counts only the shown one", async () => {
		const w = world(["Zebra note.md"], ["Ledger"]);
		const ledger = w.module("Ledger");
		w.note("Zebra note.md", ledger);
		const meta = w.get(ledger).hierarchies?.[0]?.id ?? w.get(ledger).shownHierarchyId;
		tableHierarchy(w, ledger, "Yak row");
		expect(drawn(await w.render("zebra"))).toEqual([]);
		expect(shown(await w.render("yak"))).toEqual(["Ledger", "Yak row"]);
		await w.render();
		w.vm.switchHierarchy(w.view().id, ledger.id, meta ?? w.get(ledger).hierarchies!.find((h) => h.type === "meta")!.id);
		expect(drawn(await w.render("yak"))).toEqual([]);
		expect(shown(await w.render("zebra"))).toEqual(["Ledger", "Zebra note"]);
	});

	it("E5: a match deeper than the depth lists does not count; All levels shows the path; Off lists nothing", async () => {
		const w = world(["Cabinet/Box/Zebra.pdf"], ["Cabinet", "Cabinet/Box"]);
		const cabinet = w.module("Cabinet");
		showDisk(w, cabinet);
		w.fold(cabinet);
		const depth = (p: string, d: "off" | "one" | "all") => w.vm.setDiskDepth(w.view().id, cabinet.id, p, d);
		expect(drawn(await w.render("zebra"))).toEqual([]);
		depth("Cabinet", "all");
		expect(shown(await w.render("zebra"))).toEqual(["Cabinet", "Box", "Zebra.pdf"]);
		depth("Cabinet", "one");
		depth("Cabinet/Box", "one");
		expect(shown(await w.render("zebra"))).toEqual(["Cabinet", "Box", "Zebra.pdf"]);
		depth("Cabinet", "all");
		depth("Cabinet/Box", "off");
		expect(drawn(await w.render("zebra"))).toEqual([]);
		expect(shown(await w.render("box"))).toEqual(["Cabinet", "Box"]);
	});

	it.each([
		["a hidden item", "Cabinet/zebra.pdf", "Cabinet/zebra.pdf"],
		["an item inside a hidden folder", "Cabinet/Box/zebra.pdf", "Cabinet/Box"],
	])("E6: %s counts only with Show hidden on, then dimmed", async (_label, file, hidden) => {
		const w = world([file], ["Cabinet", "Cabinet/Box"]);
		const cabinet = w.module("Cabinet");
		showDisk(w, cabinet);
		w.vm.setDiskDepth(w.view().id, cabinet.id, "Cabinet", "all");
		w.plugin.setModuleItemHidden("Cabinet", hidden, true);
		expect(drawn(await w.render("zebra"))).toEqual([]);
		w.plugin.setShowHiddenInModule(w.view().id, "Cabinet", true);
		const c = await w.render("zebra");
		expect(shown(c)).toContain("Cabinet");
		expect(shown(c)).toContain("zebra.pdf");
		expect(c.querySelector(".atlas-row-disk-hidden")).not.toBeNull();
	});

	it("E8: a row whose only match is its own name stays folded", async () => {
		const w = world(["Zebra note.md", "Other one.md", "Other two.md", "Other three.md"], ["Zebra module"]);
		const mod = w.module("Zebra module");
		const note = w.note("Zebra note.md");
		const folder = w.folder("Zebra folder");
		[mod, note, folder].forEach((parent, i) => w.note(`Other ${["one", "two", "three"][i]}.md`, parent));
		w.fold(mod, note, folder);
		const c = await w.render("zebra");
		for (const name of ["Zebra module", "Zebra note", "Zebra folder"]) {
			expect(isFolded(c, name), name).toBe(true);
			expect(row(c, name).querySelector(".atlas-chevron")!.getAttribute("data-icon"), name).toBe("chevron-right");
		}
		// F5: the non-matching note under each is not listed.
		expect(drawn(c).filter((t) => t.startsWith("Other"))).toEqual([]);
	});

	it("E9: a row is tested on the name it shows", async () => {
		const w = world(["Deck.md", "Cabinet/Presentation.md"], ["Cabinet", "Holder"]);
		w.note("Deck.md", w.module("Holder"));
		showDisk(w, w.module("Cabinet"));
		expect(drawn(await w.render("deck.md"))).toEqual([]);
		expect(shown(await w.render("presentation.md"))).toEqual(["Cabinet", "Presentation.md"]);
	});

	it("a query matching nothing draws only Folders, and a deleted Disk module folder is no error", async () => {
		const { w } = journey();
		const error = vi.spyOn(console, "error");
		await w.app.vault.delete(w.app.vault.getAbstractFileByPath("Cabinet") as never, true);
		const c = await w.render("qqq");
		for (const r of rows(c)) expect(r.classList.contains("atlas-row-meta"), textOf(r)).toBe(true);
		expect(drawn(c)).toEqual(["Home"]);
		expect(error).not.toHaveBeenCalled();
	});

	it("F2/F4: a Folder with nothing matching is still drawn in a kept module, and parents keep their classes", async () => {
		const w = world(["Zebra note.md"], ["Holder"]);
		const holder = w.module("Holder");
		w.folder("Empty", holder);
		w.note("Zebra note.md", holder);
		const plain = await w.render();
		const c = await w.render("zebra");
		expect(shown(c)).toEqual(["Holder", "Empty", "Zebra note"]);
		for (const name of shown(c)) expect(row(c, name).className).toBe(row(plain, name).className);
	});
});

/** The Folder-source tree of the live-listing cases: `clients/acme/presentation.pdf` and `clients/beta/invoice.pdf`. */
const WORK = ["clients/acme/presentation.pdf", "clients/beta/invoice.pdf"];

function tmpRoot(files: string[]): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-filter-"));
	tmpDirs.push(root);
	for (const f of files) {
		fs.mkdirSync(path.join(root, path.dirname(f)), { recursive: true });
		fs.writeFileSync(path.join(root, f), "");
	}
	return root;
}

type Location = "inside" | "outside";

interface LiveOptions {
	files?: string[];
	showFiles?: boolean;
	/** The source sits on an Atlas Folder `Hub` instead of on a note. */
	onFolder?: boolean;
	/** The depth set on `clients`; `null` leaves it unset. */
	clients?: HierarchyDepth | null;
	/** Atlas Folders above `Hub`, outermost first. */
	above?: string[];
	excluded?: string[];
}

const parentsOf = (files: string[]): string[] => [
	...new Set(files.flatMap((f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/")))),
];

/** `Areas` > `Hub`, which has a Folder source on `Work`, inside the vault or in a real temp folder. `paint` runs the
 * view's own `render()`, so each call starts with the per-render caches a real render starts with. */
function live(location: Location, opts: LiveOptions = {}) {
	const files = opts.files ?? WORK;
	const inside = location === "inside";
	const vaultFiles = inside ? files.map((f) => `Work/${f}`) : [];
	const w = world(["Hub.md", ...vaultFiles], inside ? ["Work", ...parentsOf(vaultFiles).filter((p) => p !== "Work")] : []);
	const root = inside ? "" : tmpRoot(files);
	w.outsideRoot.path = root;
	// The test DOM has no ResizeObserver, which the real render() uses for the pane's height.
	vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
	// The mock app has no active file to highlight.
	w.plugin.settings.highlightOpenNote = false;
	if (opts.excluded) (w.plugin.unitIndex as unknown as { settings: { excludedFolders: string[] } }).settings.excludedFolders = opts.excluded;
	let parent: ViewNode | undefined;
	const above = (opts.above ?? ["Areas"]).map((label) => (parent = w.folder(label, parent)));
	const hub = opts.onFolder ? w.folder("Hub", parent) : w.note("Hub.md", parent);
	const source = addSource(w, hub, location, root, opts.showFiles ?? true);
	const hubNode = (): ViewNode => w.get(hub);
	const key = (rel: string): string => (inside ? `Work/${rel}` : `outside:/${rel}`);
	const depth = (rel: string, d: HierarchyDepth | undefined) => w.vm.setFolderDepth(w.view().id, hub.id, source, key(rel), d);
	if (opts.clients !== null) depth("clients", opts.clients ?? "all");
	const clients = (): ViewNode => childrenOf(hubNode()).find((n) => n.ref?.path.endsWith("clients"))!;
	const fold = (rel: string) => w.vm.setDiskRowCollapsed(w.view().id, hub.id, key(rel), true, source);
	w.fold(...above, hub);
	return { w, hub, above, root, source, key, depth, clients, fold, paint: paintOf(w) };
}

function addSource(w: World, host: ViewNode, location: Location, root: string, showFiles: boolean): string {
	const folderSource: FolderSourceConfig = { type: "folder", location, path: location === "inside" ? "Work" : "", showFiles, showFolders: true, refreshOnViewLoad: false, mode: "merge" };
	const made = w.vm.createSourcedHierarchy(w.view().id, host.id, { id: `h-${host.id}`, name: "Src", type: "folder", folderSource, children: [] } as unknown as Hierarchy);
	if (!made.ok) throw new Error(made.message);
	w.vm.refreshFolderSource(w.view().id, host.id, location === "outside" ? root : undefined);
	return made.id;
}

/** The view's real `render()` on a pane of its own, returning the tree section (not the Inbox). */
function paintOf(w: World): (query?: string) => Promise<HTMLElement> {
	const explorer = w.explorer as unknown as Internals & { containerEl: HTMLElement; render: () => Promise<void> };
	const pane = document.createElement("div");
	pane.append(document.createElement("div"), document.createElement("div"));
	explorer.containerEl = pane;
	return async (query = "") => {
		const wasActive = !!explorer.filterText.trim();
		explorer.filterText = query;
		if (wasActive && !query.trim()) explorer.restoreFoldStateAfterFilterClear();
		await explorer.render();
		return pane.querySelector<HTMLElement>(".atlas-bucket .atlas-meta-children-inner")!;
	};
}

/** The rows on screen with their indent level. */
const tree = (c: HTMLElement): string[] =>
	rows(c)
		.filter((r) => !r.closest(".atlas-meta-children .atlas-meta-children.is-collapsed, .atlas-meta-children.is-collapsed"))
		.map((r) => `${parseInt(r.style.paddingLeft || "0", 10) / 16} ${textOf(r)}`);
const outsidePaths = (c: HTMLElement): string[] => rows(c).flatMap((r) => (r.dataset.outsidePath ? [r.dataset.outsidePath] : []));

const GP6 = ["0 Areas", "1 Hub", "2 clients", "3 acme", "4 presentation.pdf"];

describe.each<Location>(["inside", "outside"])("a Folder source's sub-folder, %s the vault", (location) => {
	const inside = location === "inside";

	it.each([
		["a note", false],
		["an Atlas Folder", true],
	])("GP6: the whole path to the match is on screen, unfolded, with the source on %s", async (_label, onFolder) => {
		const s = live(location, { onFolder });
		const c = await s.paint("presentation");
		expect(tree(c)).toEqual(GP6);
		expect(drawn(c)).not.toContain("beta");
		expect(drawn(c)).not.toContain("invoice.pdf");
		if (!inside) expect(outsidePaths(c)).toEqual(["outside:/clients/acme", "outside:/clients/acme/presentation.pdf"]);
	});

	it.each(["clients", "clients/acme"])("GP6 and F6: with %s folded by the user the path opens, and clearing puts it back", async (rel) => {
		const s = live(location);
		s.fold(rel);
		const before = (await s.paint()).innerHTML;
		const saved = JSON.stringify(s.w.view());
		expect(tree(await s.paint("presentation"))).toEqual(GP6);
		expect((await s.paint()).innerHTML).toBe(before);
		expect(JSON.stringify(s.w.view())).toBe(saved);
	});

	it.each([
		["Hide completed", { hideCompleted: true }, "done"],
		["Hide cancelled", { hideCancelled: true }, "cancelled"],
	])("%s: clients and Hub are hidden without a filter and drawn while the query matches beneath", async (_label, hide, status) => {
		const s = live(location);
		const governance = { statusEnabled: true, statusSetId: "S", ...hide };
		s.w.vm.updateStatusGovernance(s.w.view().id, s.hub.id, governance);
		s.w.vm.setExplicitStatus(s.w.view().id, s.clients().id, status);
		s.w.fold();
		s.w.vm.setNodeCollapsed(s.w.view().id, s.above[0]!.id, false);
		s.w.vm.setNodeCollapsed(s.w.view().id, s.hub.id, false);
		expect(tree(await s.paint())).toEqual(["0 Areas", "1 Hub"]);
		s.w.vm.updateStatusGovernance(s.w.view().id, s.above[0]!.id, governance);
		s.w.vm.setExplicitStatus(s.w.view().id, s.hub.id, status);
		expect(drawn(await s.paint())).toEqual(["Areas"]);
		expect(tree(await s.paint("presentation"))).toEqual(GP6);
		expect(drawn(await s.paint())).toEqual(["Areas"]);
	});

	it("Truncate: clients is its own row, not part of the placeholder, while it holds a match", async () => {
		const s = live(location, { files: [...WORK, "admin/a.txt", "sales/s.txt"] });
		s.w.vm.updateStatusGovernance(s.w.view().id, s.hub.id, { statusEnabled: true, statusSetId: "S", truncatedStatuses: { done: { enabled: true, label: "Finished" } } });
		for (const n of childrenOf(s.w.get(s.hub))) s.w.vm.setExplicitStatus(s.w.view().id, n.id, "done");
		s.w.vm.setNodeCollapsed(s.w.view().id, s.above[0]!.id, false);
		s.w.vm.setNodeCollapsed(s.w.view().id, s.hub.id, false);
		expect(tree(await s.paint())).toEqual(["0 Areas", "1 Hub", "2 3 Finished"]);
		const c = await s.paint("presentation");
		expect(tree(c).filter((t) => t !== "2 2 Finished")).toEqual(GP6);
		expect(drawn(c)).toContain("2 Finished");
	});

	it.each<[string, Partial<Record<string, HierarchyDepth>>, string, string | null]>([
		["clients Off (unset under a One level root)", {}, "presentation", null],
		["clients Off (unset) for its direct child", {}, "acme", null],
		["clients One level, a deeper match", { clients: "one" }, "presentation", null],
		["clients One level, a direct child", { clients: "one" }, "acme", "3 acme"],
		["clients All levels, any depth", { clients: "all" }, "deepfile", "5 deepfile.pdf"],
		["All levels with acme Off", { clients: "all", "clients/acme": "off" }, "presentation", null],
		["All levels with acme Off, acme's own name", { clients: "all", "clients/acme": "off" }, "acme", "3 acme"],
		["All levels with acme One level, a direct file", { clients: "all", "clients/acme": "one" }, "presentation", "4 presentation.pdf"],
		["All levels with acme One level, deeper", { clients: "all", "clients/acme": "one" }, "deepfile", null],
		["clients unset under an All levels root", { "": "all" }, "deepfile", "5 deepfile.pdf"],
	])("E5: %s", async (_label, depths, query, last) => {
		const s = live(location, { files: [...WORK, "clients/acme/old/deepfile.pdf"], clients: null });
		for (const [rel, d] of Object.entries(depths)) {
			const key = rel === "" ? (inside ? "Work" : "outside:") : s.key(rel);
			expect(s.w.vm.setFolderDepth(s.w.view().id, s.hub.id, s.source, key, d)).toBe(true);
		}
		const c = await s.paint(query);
		if (last === null) {
			expect(tree(c)).toEqual(["0 Areas"]);
			expect(row(c, "Areas").querySelector(".atlas-chevron")!.getAttribute("data-icon")).toBe("chevron-right");
		} else expect(tree(c).at(-1)).toBe(last);
	});

	it("E5: a sub-folder showing an empty Meta hierarchy of its own draws no listing, so nothing beneath counts", async () => {
		const s = live(location);
		const made = s.w.vm.createHierarchy(s.w.view().id, s.clients().id, "Own", "meta");
		if (!made.ok) throw new Error(made.message);
		s.w.vm.switchHierarchy(s.w.view().id, s.clients().id, made.id);
		expect(tree(await s.paint("presentation"))).toEqual(["0 Areas"]);
	});

	it("F5: a sub-folder matching by its own name only lists none of its non-matching rows", async () => {
		const s = live(location);
		expect(tree(await s.paint("clients"))).toEqual(["0 Areas", "1 Hub", "2 clients"]);
	});

	it("F6: a chevron click on a listed sub-folder while filtering stays saved after clearing", async () => {
		const s = live(location);
		const c = await s.paint("presentation");
		row(c, "acme").querySelector<HTMLElement>(".atlas-chevron")!.click();
		const after = await s.paint();
		expect(tree(after)).toEqual(["0 Areas"]);
		expect(s.w.vm.getDiskRowState(s.w.view().id, s.hub.id, s.key("clients/acme"), s.source)?.collapsed).toBe(true);
	});

	it("F4: rows kept as parents have the classes they have without a filter", async () => {
		const s = live(location);
		s.w.vm.setNodeCollapsed(s.w.view().id, s.above[0]!.id, false);
		s.w.vm.setNodeCollapsed(s.w.view().id, s.hub.id, false);
		const plain = await s.paint();
		const c = await s.paint("presentation");
		for (const name of ["Areas", "Hub", "clients", "acme"]) {
			expect(row(c, name).className, name).toBe(row(plain, name).className);
			expect(row(c, name).getAttribute("style"), name).toBe(row(plain, name).getAttribute("style"));
		}
	});

	it("a match after 500 non-matching siblings keeps its parents and is listed", async () => {
		const many = Array.from({ length: 501 }, (_, i) => `clients/acme/a${String(i).padStart(3, "0")}.txt`);
		const s = live(location, { files: [...many, "clients/acme/zz-presentation.pdf"] });
		expect(tree(await s.paint("presentation"))).toEqual(["0 Areas", "1 Hub", "2 clients", "3 acme", "4 zz-presentation.pdf"]);
	});

	it("a dot-folder or excluded folder holding the only match does not count", async () => {
		if (!inside) return;
		const s = live(location, { files: ["clients/.cache/presentation.pdf", "clients/skip/presentation.pdf"], excluded: ["Work/clients/skip"] });
		expect(tree(await s.paint("presentation"))).toEqual(["0 Areas"]);
	});

	it("a hidden item does not count", async () => {
		if (!inside) return;
		const s = live(location);
		s.w.plugin.setModuleItemHidden("Work", "Work/clients/acme", true);
		expect(tree(await s.paint("presentation"))).toEqual(["0 Areas"]);
	});

	it("with Show files off, files count only inside the vault, whose listing draws them", async () => {
		const s = live(location, { showFiles: false });
		expect(tree(await s.paint("presentation"))).toEqual(inside ? GP6 : ["0 Areas"]);
	});
});

describe("Outside-Vault listings while filtering", () => {
	const reads = vi.mocked(listOutsideChildrenUnder);

	it.each([
		["the root is removed", (s: ReturnType<typeof live>) => fs.rmSync(s.root, { recursive: true, force: true })],
		["no path is stored on this device", (s: ReturnType<typeof live>) => void (s.w.outsideRoot.path = "")],
	])("E7: when %s nothing from the source counts, persisted rows included, with no error", async (_label, lose) => {
		const s = live("outside");
		const error = vi.spyOn(console, "error");
		Notice.reset();
		expect(tree(await s.paint("clients"))).toContain("2 clients");
		lose(s);
		for (const query of ["clients", "presentation"]) expect(tree(await s.paint(query))).toEqual(["0 Areas"]);
		expect(childrenOf(s.w.get(s.hub)).length).toBeGreaterThan(0);
		expect(error).not.toHaveBeenCalled();
		expect(Notice.instances).toEqual([]);
	});

	it.skipIf(process.getuid?.() === 0)("E7: an unreadable folder counts only by its own name, and a readable sibling is still found", async () => {
		const s = live("outside", { files: [...WORK, "open/presentation.txt"] });
		s.depth("open", "all");
		const error = vi.spyOn(console, "error");
		Notice.reset();
		const locked = path.join(s.root, "clients");
		fs.chmodSync(locked, 0o000);
		try {
			expect(tree(await s.paint("presentation"))).toEqual(["0 Areas", "1 Hub", "2 open", "3 presentation.txt"]);
			expect(tree(await s.paint("clients"))).toEqual(["0 Areas", "1 Hub", "2 clients"]);
		} finally {
			fs.chmodSync(locked, 0o755);
		}
		expect(error).not.toHaveBeenCalled();
		expect(Notice.instances).toEqual([]);
	});

	it("a symlink back to the root neither loops nor throws", async () => {
		const s = live("outside");
		fs.symlinkSync(s.root, path.join(s.root, "clients", "loop"));
		expect(tree(await s.paint("presentation"))).toEqual(GP6);
		expect(tree(await s.paint("qqq"))).toEqual(["0 Areas"]);
	});

	it("reads each folder at most twice in one filtered render, with Hub three Folders deep", async () => {
		const s = live("outside", { above: ["Areas", "Mid", "Low"] });
		reads.mockClear();
		expect(tree(await s.paint("presentation"))).toEqual(["0 Areas", "1 Mid", "2 Low", "3 Hub", "4 clients", "5 acme", "6 presentation.pdf"]);
		const counts = new Map<string, number>();
		for (const [root, rel] of reads.mock.calls) counts.set(`${root}|${rel}`, (counts.get(`${root}|${rel}`) ?? 0) + 1);
		expect(counts.size).toBeGreaterThan(1);
		for (const [folder, n] of counts) expect(n, folder).toBeLessThanOrEqual(2);
	});

	it("answers from the folder as it is at each render, and for the query of that render", async () => {
		const s = live("outside");
		const file = path.join(s.root, "clients", "acme", "presentation.pdf");
		expect(tree(await s.paint("presentation"))).toEqual(GP6);
		fs.rmSync(file);
		expect(tree(await s.paint("presentation"))).toEqual(["0 Areas"]);
		fs.writeFileSync(file, "");
		expect(tree(await s.paint("presentation"))).toEqual(GP6);
		expect(tree(await s.paint("invoice"))).toEqual(["0 Areas", "1 Hub", "2 clients", "3 beta", "4 invoice.pdf"]);
	});

	it.each<[string, boolean, HierarchyDepth]>([
		["depth", true, "one"],
		["Show files", false, "all"],
	])("two hierarchies on one folder with different %s each get their own answer", async (_label, showFiles, depth) => {
		const s = live("outside");
		const other = s.w.folder("Other", s.above[0]);
		const source = addSource(s.w, other, "outside", s.root, showFiles);
		s.w.vm.setFolderDepth(s.w.view().id, other.id, source, "outside:/clients", depth);
		// `Other` is a Folder, so its own row is drawn either way; nothing under it is.
		expect(tree(await s.paint("presentation"))).toEqual([...GP6, "1 Other"]);
	});

	it.each(["", "   "])("E1: the query %j reads only what the unfolded listings draw and runs no match walk", async (query) => {
		const s = live("outside");
		s.w.vm.setNodeCollapsed(s.w.view().id, s.above[0]!.id, false);
		s.w.vm.setNodeCollapsed(s.w.view().id, s.hub.id, false);
		reads.mockClear();
		const before = (await s.paint()).innerHTML;
		const drawReads = reads.mock.calls.map((call) => call[1]);
		const walk = vi.spyOn(s.w.explorer as unknown as { outsideFolderHasMatch: () => boolean }, "outsideFolderHasMatch");
		reads.mockClear();
		expect((await s.paint(query)).innerHTML).toBe(before);
		expect(reads.mock.calls.map((call) => call[1])).toEqual(drawReads);
		expect(walk).not.toHaveBeenCalled();
	});
});
