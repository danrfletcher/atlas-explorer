import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { Menu } from "obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { LONG_PRESS_MS } from "../../src/long-press";
import { makeSectionHarness, SectionHarness } from "../explorer-header-fixtures";
import { makeStatusesManager } from "./explorer-view-sort-truncate-helpers";
import { fileRef, folderRef, makeModuleRig, ModuleRig } from "./module-contents-fixtures";
import type { View, ViewNode } from "../../src/types";

/** G16 (PR-9) fence: F9 (retired and replaced: nothing says the popup is desktop-only), F1 (no row-menu entry),
 * F2 (a hold never writes), F5 (no pill), and no change to the saved views. */

const ROOT = join(__dirname, "..", "..");

describe("F9 (replaced by G16) no wording says the popup is desktop only or that touch cannot open it", () => {
	/** Each pattern is one way of saying it. They are proved against sample sentences below, so a pattern that
	 * stops matching cannot let the grep pass for nothing. */
	const BAD: Array<[string, RegExp]> = [
		["popup/hierarchy + desktop only", /(hierarchy popup|hierarchies|chevron)[^\n]{0,80}desktop[- ]only|desktop[- ]only[^\n]{0,80}(hierarchy popup|hierarchies|chevron)/i],
		["touch has no way to open it", /touch[^\n]{0,80}\bno way (to|of|in)\b|no way (to|of|for)[^\n]{0,60}touch/i],
		["no hover chevron yet", /no hover chevron yet|no chevron (yet )?on touch/i],
		["touch is a later PR's", /(popup|chevron)[^\n]{0,80}touch[^\n]{0,80}later PR|touch[^\n]{0,80}(is|are) (a )?later PR|later PR'?s?[^\n]{0,40}press-and-hold/i],
		["touch opens nothing / is ignored", /on touch[^\n]{0,40}(nothing|cannot|can't|is not|isn't)[^\n]{0,40}(popup|open)/i],
	];

	const SAMPLES: Array<[string, string]> = [
		["popup/hierarchy + desktop only", "The hierarchy popup is desktop only."],
		["popup/hierarchy + desktop only", "Desktop only: the hierarchy popup opens by right-click."],
		["touch has no way to open it", "On touch there is no way to open the popup."],
		["no hover chevron yet", "On touch screens there is no hover chevron yet."],
		["touch is a later PR's", "Opening the popup on touch (press-and-hold) is a later PR's."],
		["touch opens nothing / is ignored", "On touch, nothing opens the popup."],
	];
	it.each(SAMPLES)("the %s pattern matches %j", (name, sample) => {
		expect(BAD.find(([n]) => n === name)![1].test(sample)).toBe(true);
	});

	const walk = (dir: string, out: string[] = []): string[] => {
		for (const name of readdirSync(dir)) {
			if (name === "node_modules" || name === ".git") continue;
			const p = join(dir, name);
			if (statSync(p).isDirectory()) walk(p, out);
			else if (/\.(ts|md|css)$/.test(name)) out.push(p);
		}
		return out;
	};
	const files = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "tests")), ...walk(join(ROOT, "docs")), join(ROOT, "README.md")].filter(
		(f) => f !== __filename && !f.endsWith(join("docs", "decisions.md")) // the decisions log is history, dated entries stay as written
	);

	it("scans src, tests, README.md and docs", () => {
		const rel = files.map((f) => relative(ROOT, f));
		expect(rel).toContain("README.md");
		expect(rel).toContain(join("src", "hierarchy-chevron.ts"));
		expect(rel).toContain(join("docs", "using-the-explorer.md"));
		expect(rel.some((f) => f.startsWith("tests"))).toBe(true);
	});

	it("finds no such wording in any of them", () => {
		const hits: string[] = [];
		for (const f of files) {
			const lines = readFileSync(f, "utf8").split("\n");
			lines.forEach((line, i) => {
				for (const [name, re] of BAD) if (re.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1} (${name}): ${line.trim().slice(0, 120)}`);
			});
		}
		expect(hits).toEqual([]);
	});

	it("the docs say what opens the popup on touch", () => {
		const doc = readFileSync(join(ROOT, "docs", "using-the-explorer.md"), "utf8");
		expect(doc).toMatch(/press and hold/i);
		expect(readFileSync(join(ROOT, "README.md"), "utf8")).toMatch(/pressing and holding the chevron/i);
	});
});

const FILES = ["FDE Play/Weekly Review.md", "Project Plan.md"];
const FOLDERS = ["FDE Play"];

let rig: ModuleRig;
let h: SectionHarness;
let view: View;
let nodes: Record<string, ViewNode>;
let openPopup: ReturnType<typeof vi.spyOn>;
let writes: string[];

const downAs = (el: Element, pointerType: string): void => {
	const evt = new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, button: 0 });
	Object.defineProperty(evt, "pointerType", { value: pointerType });
	el.dispatchEvent(evt);
};
const hold = (el: Element): void => {
	downAs(el, "touch");
	vi.advanceTimersByTime(LONG_PRESS_MS);
	el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
	// the OS raises contextmenu for the same long press; the hold swallows it
	el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
};
const API_SOURCE = { url: "https://x", method: "GET" as const, mapping: { idField: "id", labelField: "name" }, mode: "merge" as const, refreshOnViewLoad: false };

beforeEach(async () => {
	vi.useFakeTimers();
	rig = makeModuleRig(FILES, FOLDERS);
	Object.assign(rig.plugin, {
		statusesManager: makeStatusesManager(),
		folderSourcePathStore: { get: () => undefined },
		apiHeadersStore: { get: () => undefined, set: () => {}, delete: () => {}, getAll: () => ({}) },
		freeBlockTextCache: undefined,
		isModuleFolderExpanded: vi.fn(() => false),
		setModuleFolderExpanded: vi.fn(),
		isModuleItemHidden: vi.fn(() => false),
		moduleHiddenBy: vi.fn(() => null),
		isShowHiddenInModule: vi.fn(() => false),
		getVaultBasePath: () => "",
	});
	const vm = rig.views;
	view = vm.getViews()[0];
	nodes = {};
	nodes.module = vm.placeUnit(view.id, folderRef("FDE Play"), null)!;
	nodes.file = vm.placeUnit(view.id, fileRef("Project Plan.md"), null)!;
	nodes.meta = vm.addMetaFolder(view.id, null, "Plans")!;
	nodes.api = vm.addMetaFolder(view.id, null, "Linear")!;
	vm.setApiSource(view.id, nodes.api.id, API_SOURCE);
	// The source rows live on the API hierarchy `setApiSource` made, not on the node.
	Object.assign(vm.getNode(view.id, nodes.api.id)!.hierarchies![0], { apiItemState: { "1": { id: "1", label: "Issue one" } }, apiItemOrder: ["1"] });
	vm.setNodeCollapsed(view.id, nodes.api.id, false);
	h = makeSectionHarness({ real: rig.plugin as unknown as Record<string, unknown> });
	openPopup = vi.spyOn(AtlasExplorerView.prototype as unknown as Record<string, () => void>, "openHierarchyPopupFor").mockImplementation(() => {});
	await h.render();
	writes = [];
});

afterEach(() => {
	h?.teardown();
	vi.restoreAllMocks();
	vi.useRealTimers();
	document.body.replaceChildren();
});

const rowOf = (n: ViewNode): HTMLElement => h.panel().querySelector<HTMLElement>(`[data-select-key="${n.id}"]`)!;
const slotOf = (n: ViewNode): HTMLElement => rowOf(n).querySelector<HTMLElement>(":scope > .atlas-chevron")!;

/** The titles of the menu a real right-click on the row builds. */
function menuTitlesOf(row: HTMLElement): string[] {
	let built: (Menu & { titles(): string[] }) | undefined;
	const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this as Menu & { titles(): string[] };
		return this;
	});
	row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	show.mockRestore();
	return built ? built.titles() : [];
}

describe("F1 no row-menu entry for hierarchies (a snapshot of the titles, before and after a hold)", () => {
	const apiRow = (): HTMLElement => h.panel().querySelector<HTMLElement>(".atlas-row-api-item")!;

	/** Captured by running these same three right-clicks on the slice's base commit (1c1b2cc), before this PR changed
	 * anything; the run on this PR's code gave the same lists. */
	const BASE = {
		unit: ["Open", "Open in new tab", "Reveal in native explorer", "Copy link", "Sort children…", "Data source…", "Add under…", "Duplicate (Meta)", "Swap with…", "Swap for Atlas folder", "Remove from view", "Place in view…", "Create Module"],
		meta: ["Click action…", "Duplicate (Meta)", "Rename folder", "Add under…", "Replace with…", "Swap with…", "Sort children…", "Data source…", "Delete folder"],
		api: ["Click action…", "Add note", "Add block", "Add module"],
	};

	it("the unit, Folder and API item menus list exactly the titles they listed on the base commit; none is a hierarchy entry", () => {
		const titles = { unit: menuTitlesOf(rowOf(nodes.file)), meta: menuTitlesOf(rowOf(nodes.meta)), api: menuTitlesOf(apiRow()) };
		expect(titles).toEqual(BASE);
		for (const [kind, list] of Object.entries(titles)) expect(list.filter((t) => /hierarch|popup|chevron/i.test(t)), kind).toEqual([]);
	});

	it("the titles are identical before and after holding every row's chevron slot", () => {
		const before = { unit: menuTitlesOf(rowOf(nodes.file)), meta: menuTitlesOf(rowOf(nodes.meta)), module: menuTitlesOf(rowOf(nodes.module)), api: menuTitlesOf(apiRow()) };
		for (const n of [nodes.file, nodes.meta, nodes.module]) hold(slotOf(n));
		expect(openPopup).toHaveBeenCalledTimes(3);
		const after = { unit: menuTitlesOf(rowOf(nodes.file)), meta: menuTitlesOf(rowOf(nodes.meta)), module: menuTitlesOf(rowOf(nodes.module)), api: menuTitlesOf(apiRow()) };
		expect(after).toEqual(before);
	});

	it("a hold opens no row menu at all (the OS contextmenu is swallowed)", () => {
		const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(() => new Menu());
		hold(slotOf(nodes.file));
		expect(show).not.toHaveBeenCalled();
		expect(openPopup).toHaveBeenCalledTimes(1);
	});
});

describe("F2 a hold never touches disk or note content", () => {
	it("no vault write, rename, delete or fileManager call across a hold on every kind of row", () => {
		const vault = rig.plugin.app.vault as unknown as { calls: string[] };
		const before = vault.calls.length;
		for (const n of [nodes.file, nodes.meta, nodes.module]) hold(slotOf(n));
		expect(openPopup).toHaveBeenCalledTimes(3);
		const made = vault.calls.slice(before).filter((c) => !/^(read|cachedRead)$/.test(c));
		expect(made).toEqual([]);
	});

	it("the adapter and fileManager are never reached either", () => {
		const app = rig.plugin.app as unknown as { fileManager: Record<string, unknown>; vault: { adapter?: unknown } };
		const spies = ["renameFile", "trashFile", "processFrontMatter"].map((m) => (typeof app.fileManager[m] === "function" ? vi.spyOn(app.fileManager as never, m as never) : null));
		for (const n of [nodes.file, nodes.meta, nodes.module]) hold(slotOf(n));
		for (const s of spies) if (s) expect(s).not.toHaveBeenCalled();
		expect(app.vault.adapter).toBeUndefined();
	});
});

describe("F5 and the saved state", () => {
	it("no pill or extra indicator is drawn on any row, in the bucket or the inbox, by a hold", () => {
		const snapshot = (): string => h.panel().innerHTML.replace(/\s+class="[^"]*atlas-chevron-hold[^"]*"/g, "");
		hold(slotOf(nodes.file));
		expect(h.panel().querySelectorAll(".atlas-pill, .atlas-row-pill, .atlas-row-badge").length).toBe(0);
		expect(snapshot()).not.toMatch(/atlas-pill|hierarch/i);
	});

	it("the saved views are identical before and after a hold on every kind of row", () => {
		const before = JSON.stringify(rig.views.getViews());
		for (const n of [nodes.file, nodes.meta, nodes.module]) hold(slotOf(n));
		expect(JSON.stringify(rig.views.getViews())).toBe(before);
	});

	it("the hold registers no command and adds no setting", () => {
		const src = readFileSync(join(ROOT, "src", "hierarchy-chevron.ts"), "utf8");
		expect(src).not.toMatch(/addCommand|addSetting|registerMcp|data\.json|saveData/);
	});
});
