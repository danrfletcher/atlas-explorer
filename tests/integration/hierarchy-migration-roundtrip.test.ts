import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { App } from "obsidian";
import AtlasPlugin from "../../src/main";
import { BACKUP_FILE } from "../../src/hierarchy-migration";
import { HIERARCHIES_VERSION, flatChildren } from "../../src/hierarchies";
import type { ViewsManager } from "../../src/views";
import { seedPaths } from "../sources-vault";
import { makeSectionHarness, type SectionHarness } from "../explorer-header-fixtures";

const DIR = ".obsidian/plugins/atlas";
const DATA = `${DIR}/data.json`;
const BACKUP = `${DIR}/${BACKUP_FILE}`;
const fixtureText = readFileSync(join(__dirname, "../fixtures/data-hierarchies-multi-view.json"), "utf8");

type Priv = {
	persistNow(): Promise<void>;
	hierarchiesVersion: number | undefined;
	viewsManager: ViewsManager;
};

/** Every file the fixture's rows point at, so each row resolves to a real file, plus a few that no view places (the Inbox). */
function vaultPathsOf(dataText: string): string[] {
	const paths = new Set<string>(["Inbox/one.md", "Inbox/two.md", "Foo.md"]);
	for (const m of dataText.matchAll(/"path":\s*"([^"]+\.md)"/g)) paths.add(m[1]);
	return [...paths].filter((p) => !p.startsWith("Data/"));
}

/** A real `AtlasPlugin` on the mock `App`: `load()` runs its real `onload()` against an in-memory plugin folder
 * (`loadData`/`saveData` read and write `data.json` there, the way Obsidian does), and `log` records every
 * adapter write and every `saveData`, in order. Only the vault, the adapter and Obsidian's own plugin
 * registration calls (`registerView`, `addCommand`, ...) are stand-ins; no step of `onload` is copied here.
 * Each `load()` builds a fresh plugin, as a reload does. */
function rig(files: Record<string, string>, opts: { failBackup?: boolean } = {}) {
	const log: string[] = [];
	const app = new App();
	seedPaths(app, vaultPathsOf(files[DATA] ?? ""));
	(app.workspace as unknown as { on: unknown; getLeftLeaf: unknown }).on = vi.fn(() => ({}));
	// `replaceNativeExplorerOnStartup` opens the explorer at layout-ready; this test opens its own pane instead.
	(app.workspace as unknown as { getLeftLeaf: unknown }).getLeftLeaf = () => null;
	const vaultWrites = { create: vi.fn(), modify: vi.fn(), delete: vi.fn(), rename: vi.fn() };
	Object.assign(app.vault, vaultWrites);
	const adapter = {
		exists: async (p: string) => p in files,
		read: async (p: string) => {
			if (!(p in files)) throw new Error("ENOENT");
			return files[p];
		},
		write: async (p: string, data: string) => {
			log.push(`adapter.write:${p}`);
			if (opts.failBackup && p === BACKUP) throw new Error("read-only");
			files[p] = data;
		},
	};
	(app.vault as unknown as { adapter: unknown; configDir: string }).adapter = adapter;
	(app.vault as unknown as { configDir: string }).configDir = ".obsidian";

	const state: { plugin: AtlasPlugin; flushSave: { mock: { calls: unknown[] } } } = { plugin: undefined as unknown as AtlasPlugin, flushSave: { mock: { calls: [] } } };
	async function load(): Promise<{ migrated: boolean; plugin: AtlasPlugin }> {
		const plugin = new (AtlasPlugin as unknown as new () => AtlasPlugin)();
		Object.assign(plugin, {
			app,
			manifest: { id: "atlas", dir: DIR, version: "0.0.0" },
			loadData: async () => (DATA in files ? JSON.parse(files[DATA]) : null),
			saveData: async (data: unknown) => {
				log.push("saveData");
				files[DATA] = `${JSON.stringify(data, null, "	")}\n`;
			},
		});
		for (const name of ["register", "registerEvent", "registerView", "registerEditorSuggest", "registerEditorExtension", "registerMarkdownPostProcessor", "registerDomEvent", "registerInterval", "addCommand", "addSettingTab"]) {
			(plugin as unknown as Record<string, unknown>)[name] = vi.fn();
		}
		state.flushSave = vi.spyOn(plugin, "flushSave");
		const dataBefore = files[DATA];
		await plugin.onload();
		state.plugin = plugin;
		// Migrated exactly when onload saved through `flushSave` (the data changed shape and was written).
		return { migrated: state.flushSave.mock.calls.length > 0 && files[DATA] !== dataBefore, plugin };
	}
	return {
		get plugin() {
			return state.plugin;
		},
		get priv() {
			return state.plugin as unknown as Priv;
		},
		/** How many times the last loaded plugin's `onload` called `flushSave`. */
		flushSaveCalls: () => state.flushSave.mock.calls.length,
		files,
		log,
		load,
		vaultWrites,
		app,
	};
}

describe("hierarchies migration through the plugin's real onload and save", () => {
	it("backs up the old data.json before the first migrated save, then saves in the new shape", async () => {
		const r = rig({ [DATA]: fixtureText });
		const { migrated } = await r.load();
		expect(migrated).toBe(true);
		expect(r.log).toEqual([`adapter.write:${BACKUP}`, "saveData"]);
		expect(r.files[BACKUP]).toBe(fixtureText);
		const saved = JSON.parse(r.files[DATA]);
		expect(saved.hierarchiesVersion).toBe(HIERARCHIES_VERSION);
		const text = JSON.stringify(saved.views);
		// No row keeps a child list of its own: children live inside a hierarchy, and a row with none stores nothing.
		const rowsWithChildren = (nodes: Array<Record<string, unknown>>): number =>
			nodes.reduce((n, row) => n + ("children" in row ? 1 : 0) + rowsWithChildren(((row.hierarchies as Array<{ children: Array<Record<string, unknown>> }>) ?? []).flatMap((h) => h.children)), 0);
		expect(saved.views.map((v: { root: Array<Record<string, unknown>> }) => rowsWithChildren(v.root))).toEqual([0, 0]);
		expect(text).not.toContain('"disk"');
		expect(text).not.toContain('"depth"');
	});

	it("onload saves a migrated file through flushSave at once, not the 500 ms debounce", async () => {
		const r = rig({ [DATA]: fixtureText });
		await r.load();
		// The data is already in the new shape when onload returns: nothing waited on a timer.
		expect(r.flushSaveCalls()).toBe(1);
		expect(JSON.parse(r.files[DATA]).hierarchiesVersion).toBe(HIERARCHIES_VERSION);
		expect(r.log).toEqual([`adapter.write:${BACKUP}`, "saveData"]);
		// Nothing to migrate: onload saves nothing at all.
		await r.load();
		expect(r.flushSaveCalls()).toBe(0);
	});

	it("a second load does not migrate, back up or rewrite anything", async () => {
		const r = rig({ [DATA]: fixtureText });
		await r.load();
		const afterFirst = { data: r.files[DATA], backup: r.files[BACKUP] };
		r.log.length = 0;
		const { migrated } = await r.load();
		expect(migrated).toBe(false);
		expect(r.log).toEqual([]);
		expect(r.files[DATA]).toBe(afterFirst.data);
		expect(r.files[BACKUP]).toBe(afterFirst.backup);
	});

	it("keeps every row, and re-saving what was loaded changes nothing (the round trip is stable)", async () => {
		const r = rig({ [DATA]: fixtureText });
		await r.load();
		const first = r.files[DATA];
		await r.load();
		await r.priv.persistNow();
		expect(r.files[DATA]).toBe(first);
		const ids = (nodes: Array<{ id: string }>): string[] => nodes.map((n) => n.id);
		const before = JSON.parse(fixtureText).views as Array<{ root: Array<{ id: string }> }>;
		const after = r.priv.viewsManager.getViews();
		expect(after.map((v) => ids(v.root))).toEqual(before.map((v) => ids(v.root)));
		expect(flatChildren(after[0].root.find((n) => n.id === "m-fin")!).map((c) => c.id).sort()).toEqual(["f-1", "f-2", "f-hand"]);
	});

	it("does not run when the backup cannot be written: old data stays loaded and is saved without the version key", async () => {
		const r = rig({ [DATA]: fixtureText }, { failBackup: true });
		const { migrated } = await r.load();
		expect(migrated).toBe(false);
		expect(BACKUP in r.files).toBe(false);
		expect(r.files[DATA]).toBe(fixtureText);
		expect(r.priv.hierarchiesVersion).toBeUndefined();
		// The views are still the old data, readable through the accessor.
		expect(flatChildren(r.priv.viewsManager.getViews()[0].root.find((n) => n.id === "m-fin")!)).toHaveLength(3);
		await r.priv.persistNow();
		expect(JSON.parse(r.files[DATA])).not.toHaveProperty("hierarchiesVersion");
	});

	it("never overwrites an existing backup, even when a later load must migrate again", async () => {
		const r = rig({ [DATA]: fixtureText, [BACKUP]: "an earlier backup" });
		await r.load();
		expect(r.files[BACKUP]).toBe("an earlier backup");
		expect(JSON.parse(r.files[DATA]).hierarchiesVersion).toBe(HIERARCHIES_VERSION);
	});

	it("writes nothing to the vault but the backup: no create, modify, delete or rename", async () => {
		const r = rig({ [DATA]: fixtureText });
		await r.load();
		for (const [name, spy] of Object.entries(r.vaultWrites)) expect(spy, name).not.toHaveBeenCalled();
		expect(r.log.filter((l) => l.startsWith("adapter.write:") && !l.endsWith(BACKUP))).toEqual([]);
	});

	it("no data.json at all (a fresh install) starts in the new shape with no backup and no save", async () => {
		const r = rig({});
		const { migrated } = await r.load();
		expect(migrated).toBe(false);
		expect(r.priv.hierarchiesVersion).toBe(HIERARCHIES_VERSION);
		expect(r.log).toEqual([]);
	});
});

// ---------------------------------------------------------------------------------------------------------
// G14 "Nothing visible changes": the real explorer's render of the 0.11.0 data, before and after the upgrade.

/** The 0.11.0-shaped data to render: the multi-view fixture plus a status set (with a truncation rule), fold
 * state, and a third view of rows that each hold ONE kind of child (the shapes whose render must not change).
 * Hand-placed children beside a source (the fixture's first four rows) are the E1 split, tested separately. */
function oldData(): Record<string, unknown> {
	const data = JSON.parse(fixtureText) as { views: Array<Record<string, unknown> & { root: Array<Record<string, unknown>> }>; [k: string]: unknown };
	data.statusSets = [
		{
			id: "set1",
			name: "Set 1",
			defaultStatusId: "s1",
			statuses: [
				{ id: "s1", label: "Todo", color: "#888888" },
				{ id: "s2", label: "Done", color: "#00cc00", isCompleted: true },
			],
		},
	];
	const rowOf = (view: number, id: string) => data.views[view].root.find((n) => n.id === id)!;
	// A Meta folder that sorts by status and folds its two "Done" rows into one truncation row.
	Object.assign(rowOf(0, "m-hold"), { statusEnabled: true, statusSetId: "set1", sortMode: "status", truncatedStatuses: { s2: { enabled: true, label: "finished" } } });
	for (const child of rowOf(0, "m-hold").children as Array<Record<string, unknown>>) child.explicitStatusId = child.id === "m-sub" ? "s1" : "s2";
	// Fold state: a collapsed module and a collapsed CSV folder.
	rowOf(0, "u-mod").collapsed = true;
	rowOf(0, "m-csv").collapsed = true;
	// A third view: copies of the four source rows with their hand-placed children taken away, so each row holds
	// one thing only (an API, a table, a Folder inside the vault, a Folder outside), under a status governor.
	const rename = (node: Record<string, unknown>): void => {
		node.id = `${String(node.id)}-solo`;
		if (typeof node.folderSourceOwnerId === "string") node.folderSourceOwnerId = `${node.folderSourceOwnerId}-solo`;
		for (const child of (node.children as Array<Record<string, unknown>>) ?? []) rename(child);
	};
	const solo = ["m-api", "m-md", "m-fin", "m-fout"].map((id) => {
		const copy = JSON.parse(JSON.stringify(rowOf(0, id))) as Record<string, unknown>;
		copy.children = (copy.children as Array<Record<string, unknown>>).filter((c) => c.folderSourceManaged === true);
		copy.statusEnabled = true;
		copy.statusSetId = "set1";
		rename(copy);
		return copy;
	});
	solo[0].collapsed = true; // a folded API row
	solo[0].apiItemOrder = ["b", "a"]; // an order that is not the insertion order of apiItemState
	// Explicit statuses that differ from the set's default (s1), so a lost status changes the dot.
	((solo[0].apiItemState as Record<string, Record<string, unknown>>).b).explicitStatusId = "s2";
	for (const child of solo[2].children as Array<Record<string, unknown>>) child.explicitStatusId = "s2";
	data.views.push({ id: "solo", name: "One kind each", inboxMode: "view", statusEnabled: true, statusSetId: "set1", root: solo });
	return data;
}

/** What the explorer drew for the active view, row by row: indent, kind, label, status dot colour, the row's
 * secondary text, and whether each children wrapper is folded; truncation rows are plain rows here. */
function bucketLines(h: SectionHarness): string[] {
	const lines: string[] = [];
	for (const el of h.panel().querySelectorAll<HTMLElement>(".atlas-bucket .atlas-node-list .atlas-row, .atlas-bucket .atlas-node-list .atlas-meta-children")) {
		if (el.classList.contains("atlas-meta-children")) {
			lines.push(`  children:${el.classList.contains("is-collapsed") ? "folded" : "open"}`);
			continue;
		}
		const dot = el.querySelector<HTMLElement>(".atlas-status-dot-circle")?.style.backgroundColor ?? "no-dot";
		const kind = ["atlas-row-meta", "atlas-row-unit", "atlas-row-api-item", "atlas-truncation-row", "atlas-missing"].filter((c) => el.classList.contains(c)).join("+");
		const text = el.querySelector(".atlas-row-text")?.textContent ?? "";
		const extra = el.querySelector(".atlas-row-secondary")?.textContent ?? "";
		lines.push(`${el.style.paddingLeft}|${kind}|${text}|${dot}|${extra}`);
	}
	return lines;
}

/** The Inbox rows drawn (ref key and text), in order. */
function inboxLines(h: SectionHarness): string[] {
	return Array.from(h.panel().querySelectorAll<HTMLElement>(".atlas-inbox .atlas-row-virtual")).map((el) => `${el.dataset.refKey ?? ""}|${el.querySelector(".atlas-row-text")?.textContent ?? ""}`);
}

/** Splits a view's lines into one block per top-level row, keyed by that row's label. */
function byTopRow(lines: string[]): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	let current: string[] = [];
	for (const line of lines) {
		if (line.startsWith("0px|")) {
			current = [];
			out[line.split("|")[2]] = current;
		}
		current.push(line);
	}
	return out;
}

interface Drawn {
	bucket: string[];
	inbox: string[];
}

/** Opens the real explorer on `plugin`'s real members, and draws each view in turn. */
async function drawViews(plugin: AtlasPlugin): Promise<{ drawn: Record<string, Drawn>; close: () => Promise<void> }> {
	const h = makeSectionHarness({ real: plugin as unknown as Record<string, unknown> });
	const explorer = h.explorer as unknown as {
		leaf: unknown;
		registerEvent: unknown;
		registerDomEvent: (el: EventTarget, type: string, cb: (evt: Event) => void, opts?: boolean | AddEventListenerOptions) => void;
		onOpen: () => Promise<void>;
		onClose: () => Promise<void>;
		awaitRenderSettled: () => Promise<void>;
	};
	const removers: Array<() => void> = [];
	explorer.leaf = {};
	explorer.registerEvent = vi.fn();
	explorer.registerDomEvent = (el, type, cb, opts) => {
		el.addEventListener(type, cb, opts);
		removers.push(() => el.removeEventListener(type, cb, opts));
	};
	await explorer.onOpen();
	const drawn: Record<string, Drawn> = {};
	for (const view of plugin.viewsManager.getViews()) {
		plugin.viewsManager.setActiveViewId(view.id);
		await new Promise((resolve) => setTimeout(resolve, 0)); // a queued render is a zero-delay timeout
		await explorer.awaitRenderSettled();
		await h.render();
		drawn[view.id] = { bucket: bucketLines(h), inbox: inboxLines(h) };
	}
	return {
		drawn,
		close: async () => {
			await explorer.onClose().catch(() => {});
			for (const remove of removers) remove();
			h.teardown();
		},
	};
}

describe("G14 nothing visible changes: the real explorer, before and after the upgrade", () => {
	let closers: Array<() => Promise<void>> = [];
	afterEach(async () => {
		for (const close of closers) await close();
		closers = [];
	});
	async function draw(plugin: AtlasPlugin): Promise<Record<string, Drawn>> {
		const { drawn, close } = await drawViews(plugin);
		closers.push(close);
		return drawn;
	}

	/** before: the 0.11.0 data loaded as it is (the backup cannot be written, so it stays in the old shape);
	 * after: the real onload migrated it and saved; reloaded: a second real onload from what was saved. */
	async function threeDraws() {
		const text = `${JSON.stringify(oldData(), null, "\t")}\n`;
		const old = rig({ [DATA]: text }, { failBackup: true });
		await old.load();
		const before = await draw(old.plugin);
		const files = { [DATA]: text };
		const first = rig(files);
		const { migrated } = await first.load();
		expect(migrated).toBe(true);
		const after = await draw(first.plugin);
		const second = rig(files);
		const again = await second.load();
		expect(again.migrated).toBe(false);
		const reloaded = await draw(second.plugin);
		return { before, after, reloaded, saved: JSON.parse(files[DATA]) };
	}

	it("the old data renders real rows to compare: statuses, folds, a truncation row, an Inbox", async () => {
		const { before } = await threeDraws();
		const lines = before.default.bucket.join("\n");
		expect(lines).toContain("rgb(0, 204, 0)"); // a status dot
		expect(lines).toContain("children:folded");
		expect(before.default.bucket.some((l) => l.includes("atlas-truncation-row") && l.includes("2 finished"))).toBe(true);
		expect(before.default.inbox.length).toBeGreaterThan(0);
		expect(before.solo.bucket.length).toBeGreaterThan(0);
	});

	it("rows holding one kind of child (Meta only, a source only, a module, an empty module) draw exactly as before, in every view", async () => {
		const { before, after } = await threeDraws();
		const same = ["CSV only", "Hand-placed Meta", "Empty", "Full"];
		const topBefore = byTopRow(before.default.bucket);
		const topAfter = byTopRow(after.default.bucket);
		for (const label of same) {
			expect(topBefore[label], label).toBeDefined();
			expect(topAfter[label], label).toEqual(topBefore[label]);
		}
		// The second view (two modules) and the view of single-kind source rows (API, table, Folder inside, Folder outside).
		expect(after.second.bucket).toEqual(before.second.bucket);
		expect(after.solo.bucket).toEqual(before.solo.bucket);
	});

	it("the Inbox is the same in every view", async () => {
		const { before, after } = await threeDraws();
		for (const id of Object.keys(before)) expect(after[id].inbox, id).toEqual(before[id].inbox);
	});

	it("a row holding a source and hand-placed children (the E1 split) shows its Meta rows, which were already drawn before", async () => {
		const { before, after } = await threeDraws();
		const topBefore = byTopRow(before.default.bucket);
		const topAfter = byTopRow(after.default.bucket);
		const hand: Record<string, string> = { "API with notes": "Hand placed", "Table with child": "Beside table", "Folder inside": "Hand in folder" };
		for (const [label, child] of Object.entries(hand)) {
			expect(topAfter[label].some((l) => l.includes(`|${child}`)), label).toBe(true);
			// Everything drawn after was drawn before, in the same order: only the source rows left the shown hierarchy.
			let at = 0;
			for (const line of topAfter[label]) {
				const found = topBefore[label].indexOf(line, at);
				expect(found, `${label}: ${line}`).toBeGreaterThanOrEqual(at);
				at = found + 1;
			}
		}
		expect(topAfter["Folder outside"].filter((l) => !l.startsWith("0px|") && !l.startsWith("  children:"))).toEqual([]);
		// The status dot and indent of the row itself never change.
		for (const label of Object.keys(topAfter)) expect(topAfter[label][0], label).toEqual(topBefore[label][0]);
	});

	it("save, reload and render again gives the same trees and Inbox as the first render after the upgrade", async () => {
		const { after, reloaded, saved } = await threeDraws();
		expect(saved.hierarchiesVersion).toBe(HIERARCHIES_VERSION);
		expect(reloaded).toEqual(after);
	});
});
