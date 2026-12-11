import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, TFile } from "obsidian";
import AtlasPlugin from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { StatusesManager } from "../../src/statuses";
import { MOD, names, rig, rowFor } from "../integration/disk-rig";
import type { Rig } from "../integration/disk-rig";

/** PR-6 (G20, G21): Hide / Unhide on a Disk row and Show hidden on the Disk entry, through the real row menu, the
 * real `AtlasPlugin` methods and the real `UnitIndex` hide list, then through the real `persistNow` / `loadFromData`.
 * Same pattern as `module-contents-hide.test.ts`; the rows are the real `renderDiskRows` / `renderDiskRow` over an
 * in-memory vault (`tests/integration/disk-rig.ts`). */

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

const FILES = [`${MOD}/a.md`, `${MOD}/b.md`, `${MOD}/_drafts/d.md`, `${MOD}/_drafts/deep/e.md`, `Other/x.md`];
const FOLDERS = [MOD, `${MOD}/_drafts`, `${MOD}/_drafts/deep`, "Other"];

/** Right-clicks `row` and returns the menu it showed. */
function rightClick(row: HTMLElement): Menu {
	const shown: Menu[] = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		shown.push(this);
	});
	row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	vi.restoreAllMocks();
	if (shown.length !== 1) throw new Error(`expected one menu, got ${shown.length}`);
	return shown[0];
}
const titles = (menu: Menu) => menu.items.map((i) => i.title);
const pick = (menu: Menu, title: string) => {
	const item = menu.items.find((i) => i.title === title);
	if (!item?.clickHandler) throw new Error(`no menu item "${title}" in [${titles(menu).join(", ")}]`);
	item.clickHandler();
};

/** One render of the module's Disk rows, returning the container and the explorer fake that drew it. */
async function draw(r: Rig) {
	const container = document.body.createDiv();
	const fake = await r.renderInto(container);
	return { container, fake };
}

describe("G20 — Hide / Unhide on a Disk row's right-click", () => {
	it("a visible file row offers Hide (not Unhide) beside today's entries and nothing else is added", async () => {
		const r = rig(FILES, FOLDERS);
		const { container } = await draw(r);
		expect(titles(rightClick(rowFor(container, `${MOD}/a.md`)))).toEqual(["Open", "Reveal in native explorer", "Hide"]);
		expect(titles(rightClick(rowFor(container, `${MOD}/_drafts`)))).toEqual(["View module contents", "Reveal in native explorer", "Hide"]);
	});

	it("no eye button is rendered on a Disk row", async () => {
		const r = rig(FILES, FOLDERS);
		const { container } = await draw(r);
		for (const row of Array.from(container.querySelectorAll(".atlas-row-disk-item"))) {
			expect(row.querySelector(".atlas-row-action, .atlas-eye, [data-icon='eye'], [data-icon='eye-off'], button")).toBeNull();
		}
	});

	it("Hide records the item under the module, asks for a repaint, and the next render no longer lists the row (GP12)", async () => {
		const r = rig(FILES, FOLDERS);
		const { container, fake } = await draw(r);
		pick(rightClick(rowFor(container, `${MOD}/_drafts`)), "Hide");
		expect(r.index.getHiddenModuleItems()).toEqual({ [MOD]: [`${MOD}/_drafts`] });
		expect(r.persistDebounced).toHaveBeenCalledTimes(1);
		expect(fake.queueRender).toHaveBeenCalled();
		expect(names(await r.render())).toEqual(["a.md", "b.md"]);
	});

	it("a hidden folder hides everything under it: its subtree is not listed and the files inside read hidden", async () => {
		const r = rig(FILES, FOLDERS);
		const { container } = await draw(r);
		pick(rightClick(rowFor(container, `${MOD}/_drafts`)), "Hide");
		expect(r.index.isModuleItemHidden(`${MOD}/_drafts/d.md`)).toBe(true);
		expect(r.index.isModuleItemHidden(`${MOD}/_drafts/deep/e.md`)).toBe(true);
		expect(r.index.isModuleItemHidden(`${MOD}/a.md`)).toBe(false);
	});

	it("with Show hidden on the hidden row is back, dimmed, and its menu offers Unhide and not Hide (GP12b/c)", async () => {
		const r = rig(FILES, FOLDERS, { hidden: { [MOD]: [`${MOD}/_drafts`] } });
		expect(names(await r.render())).toEqual(["a.md", "b.md"]);
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		const { container } = await draw(r);
		expect(names(container)).toEqual(["_drafts", "a.md", "b.md"]);
		const dimmed = rowFor(container, `${MOD}/_drafts`);
		expect(dimmed.classList.contains("atlas-row-disk-hidden")).toBe(true);
		expect(rowFor(container, `${MOD}/a.md`).classList.contains("atlas-row-disk-hidden")).toBe(false);
		const menu = rightClick(dimmed);
		expect(titles(menu)).toContain("Unhide");
		expect(titles(menu)).not.toContain("Hide");
	});

	it("Unhide clears the item, the row is no longer dimmed on the next render, and the hide list key is dropped", async () => {
		const r = rig(FILES, FOLDERS, { hidden: { [MOD]: [`${MOD}/a.md`] } });
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		const { container } = await draw(r);
		pick(rightClick(rowFor(container, `${MOD}/a.md`)), "Unhide");
		expect(r.index.getHiddenModuleItems()).toEqual({});
		const again = await r.render();
		expect(rowFor(again, `${MOD}/a.md`).classList.contains("atlas-row-disk-hidden")).toBe(false);
	});

	it("the same hide list is what Module contents uses: an item hidden from Disk is hidden there and the reverse", async () => {
		const r = rig(FILES, FOLDERS);
		const { container } = await draw(r);
		pick(rightClick(rowFor(container, `${MOD}/b.md`)), "Hide");
		expect(r.plugin.isModuleItemHidden(`${MOD}/b.md`)).toBe(true);
		r.plugin.setModuleItemHidden(MOD, `${MOD}/a.md`, true); // what Module contents' own menu calls
		expect(names(await r.render())).toEqual(["_drafts"]);
	});

	it("rapid double Hide / Unhide of one row ends in the last state with a single persisted entry", async () => {
		const r = rig(FILES, FOLDERS);
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		for (let i = 0; i < 5; i++) {
			const { container } = await draw(r);
			const row = rowFor(container, `${MOD}/a.md`);
			pick(rightClick(row), row.classList.contains("atlas-row-disk-hidden") ? "Unhide" : "Hide");
			container.remove();
		}
		// five toggles from visible: hidden, visible, hidden, visible, hidden
		expect(r.index.getHiddenModuleItems()).toEqual({ [MOD]: [`${MOD}/a.md`] });
		r.plugin.setModuleItemHidden(MOD, `${MOD}/a.md`, true);
		r.plugin.setModuleItemHidden(MOD, `${MOD}/a.md`, true);
		expect(r.index.getHiddenModuleItems()[MOD]).toEqual([`${MOD}/a.md`]);
	});

	it("a row whose file was renamed in Obsidian stays hidden under its new name (hide list rewritten as today)", async () => {
		const r = rig(FILES, FOLDERS, { hidden: { [MOD]: [`${MOD}/a.md`] } });
		Object.assign(r.plugin, {
			graduation: { handleDelete: () => {}, handleRename: () => undefined, handleModify: () => {} },
			folderLiveRefresh: { schedule: () => {} },
		});
		const file = r.app.vault.getAbstractFileByPath(`${MOD}/a.md`) as TFile;
		const oldPath = file.path;
		await r.app.fileManager.renameFile(file, `${MOD}/renamed.md`);
		r.plugin.onVaultRenameEvent(file, oldPath); // the handler main.ts registers for the vault's rename event
		expect(r.index.getHiddenModuleItems()).toEqual({ [MOD]: [`${MOD}/renamed.md`] });
		expect(names(await r.render())).toEqual(["_drafts", "b.md"]);
	});
});

describe("G21 — Show hidden is stored per module per view, off by default", () => {
	it("is off for a fresh plugin, and switching it on for one module of one view leaves every other pair off", () => {
		const r = rig(FILES, FOLDERS);
		expect(r.plugin.isShowHiddenInModule(r.view.id, MOD)).toBe(false);
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		expect(r.plugin.isShowHiddenInModule(r.view.id, MOD)).toBe(true);
		expect(r.plugin.isShowHiddenInModule(r.view.id, "Other")).toBe(false);
		expect(r.plugin.isShowHiddenInModule("another-view", MOD)).toBe(false);
	});

	it("two views showing the same module hold separate choices, and the rows follow each", async () => {
		const r = rig(FILES, FOLDERS, { hidden: { [MOD]: [`${MOD}/a.md`] } });
		r.plugin.setShowHiddenInModule("view-b", MOD, true);
		expect(names(await r.render())).toEqual(["_drafts", "b.md"]); // this view: off
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		expect(names(await r.render())).toEqual(["_drafts", "a.md", "b.md"]);
		r.plugin.setShowHiddenInModule(r.view.id, MOD, false);
		expect(r.plugin.isShowHiddenInModule("view-b", MOD)).toBe(true); // the other view is untouched
	});

	it("setting the value it already has changes and saves nothing", () => {
		const r = rig(FILES, FOLDERS);
		r.plugin.setShowHiddenInModule(r.view.id, MOD, false);
		expect(r.persistDebounced).not.toHaveBeenCalled();
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		expect(r.persistDebounced).toHaveBeenCalledTimes(1);
	});

	it("a module with Show hidden on still lists visible rows once, hidden ones flagged, in the Disk order", async () => {
		const r = rig(FILES, FOLDERS, { hidden: { [MOD]: [`${MOD}/b.md`, `${MOD}/_drafts`] } });
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		const c = await r.render();
		expect(names(c)).toEqual(["_drafts", "a.md", "b.md"]);
		expect(Array.from(c.querySelectorAll(".atlas-row-disk-hidden .atlas-row-text")).map((el) => el.textContent)).toEqual(["_drafts", "b.md"]);
	});
});

describe("G21 — reload through persistNow and loadFromData", () => {
	async function roundTrip(r: Rig): Promise<AtlasPlugin> {
		const saved: Record<string, unknown>[] = [];
		Object.assign(r.plugin, {
			statusesManager: new StatusesManager([], [], () => {}),
			saveData: async (d: Record<string, unknown>) => void saved.push(d),
		});
		await (r.plugin as unknown as { persistNow(): Promise<void> }).persistNow();
		const onDisk = JSON.parse(JSON.stringify(saved[0])) as Record<string, unknown>;
		const reloaded = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		(reloaded as unknown as { loadFromData(d: unknown): void }).loadFromData(onDisk);
		return reloaded;
	}

	it("the Show hidden choice and the hidden list survive, and the rows draw the same after the reload", async () => {
		const r = rig(FILES, FOLDERS);
		const { container } = await draw(r);
		pick(rightClick(rowFor(container, `${MOD}/_drafts`)), "Hide");
		r.plugin.setShowHiddenInModule(r.view.id, MOD, true);
		const reloaded = await roundTrip(r);
		expect(reloaded.isShowHiddenInModule(r.view.id, MOD)).toBe(true);
		expect(reloaded.isShowHiddenInModule(r.view.id, "Other")).toBe(false);
		const again = rig(FILES, FOLDERS, { hidden: (reloaded as unknown as { hiddenModuleItems: Record<string, string[]> }).hiddenModuleItems, showHidden: (reloaded as unknown as { showHiddenModuleItems: Record<string, Record<string, true>> }).showHiddenModuleItems });
		// the reloaded rig has its own view id, so carry the stored choice over to it for the render
		again.plugin.setShowHiddenInModule(again.view.id, MOD, reloaded.isShowHiddenInModule(r.view.id, MOD));
		expect(Array.from((await again.render()).querySelectorAll(".atlas-row-disk-hidden .atlas-row-text")).map((el) => el.textContent)).toEqual(["_drafts"]);
	});

	it.each<[string, unknown, string[]]>([
		["missing", undefined, []],
		["null", null, []],
		["a string", "yes", []],
		["an array", [true], []],
		["a map of views to anything but true", { v1: { [MOD]: "yes", Other: 1, Good: true } }, ["Good"]],
	])("a %s showHiddenModuleItems in data.json reads as off (except a real true) and never throws", (_label, value, on) => {
		const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		const data = { settings: DEFAULT_SETTINGS, manualPromotions: [], views: [], activeViewId: "default", expandedModuleFolders: [], statusSets: [], colorPalette: [], showHiddenModuleItems: value };
		expect(() => (plugin as unknown as { loadFromData(d: unknown): void }).loadFromData(data)).not.toThrow();
		for (const path of [MOD, "Other", "Good"]) expect(plugin.isShowHiddenInModule("v1", path)).toBe(on.includes(path));
	});
});
