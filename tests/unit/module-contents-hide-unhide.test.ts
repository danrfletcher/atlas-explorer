import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AtlasPlugin from "../../src/main";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { UnitIndex, sanitizeHiddenModuleItems } from "../../src/unit-index";
import { ViewsManager } from "../../src/views";
import { StatusesManager } from "../../src/statuses";
import { App } from "obsidian";
import { unitRefKey, unitToRef } from "../../src/types";
import { buildFixture } from "../auto-promotion-fixtures";
import { clickMenuItem, fileRef, itemRow, makeModuleRig, rightClick } from "./module-contents-fixtures";

const FILES = ["Mod/a.md", "Mod/b.md", "Mod/sub/c.md"];
const FOLDERS = ["Mod", "Mod/sub"];

afterEach(() => {
	document.body.innerHTML = "";
	vi.useRealTimers();
});

const rowNames = (modal: ReturnType<ReturnType<typeof makeModuleRig>["openModal"]>) =>
	Array.from(modal.contentEl.querySelectorAll<HTMLElement>(".atlas-row-internal .atlas-row-text")).map((el) => el.textContent);
/** Right-clicks the row and returns its menu's titles. */
const menuTitles = (modal: ReturnType<ReturnType<typeof makeModuleRig>["openModal"]>, name: string) => rightClick(itemRow(modal, name)).titles();
const hideViaMenu = (modal: ReturnType<ReturnType<typeof makeModuleRig>["openModal"]>, name: string) => clickMenuItem(rightClick(itemRow(modal, name)), "Hide");
const unhideViaMenu = (modal: ReturnType<ReturnType<typeof makeModuleRig>["openModal"]>, name: string) => clickMenuItem(rightClick(itemRow(modal, name)), "Unhide");

describe("G20 hide/unhide: the right-click entry on a Module Contents row", () => {
	it("the menu offers Hide on a visible row (file or folder) next to the three existing entries, and never Unhide with it", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const modal = rig.openModal();
		for (const name of ["a.md", "sub"]) {
			const titles = menuTitles(modal, name);
			expect(titles, name).toContain("Hide");
			expect(titles, name).not.toContain("Unhide");
			expect(titles, name).toContain("Reveal in native explorer");
			expect(titles, name).toContain("Promote to inbox");
			expect(titles.some((t) => t.startsWith("Promote and place in view")), name).toBe(true);
		}
	});

	it("choosing Hide records the path under the module key, saves once, and the row is gone from the DOM", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const modal = rig.openModal();
		hideViaMenu(modal, "a.md");

		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/a.md"] });
		expect(rig.persistDebounced).toHaveBeenCalledTimes(1);
		expect([...rowNames(modal)].sort()).toEqual(["b.md", "c.md", "sub"]);
		expect(rowNames(modal)).not.toContain("a.md");
		expect(modal.contentEl.querySelector(".atlas-module-item-hide")).toBeNull();
	});

	it("a hidden row offers Unhide (not Hide) when Show hidden is on; Unhide clears the path and the module's now-empty key", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const modal = rig.openModal();
		hideViaMenu(modal, "a.md");
		rig.plugin.setShowHiddenInModule("v1", "Mod", true);
		const shown = rig.openModal();
		const row = itemRow(shown, "a.md");
		expect(row.classList.contains("atlas-module-item-hidden")).toBe(true);
		const titles = rightClick(row).titles();
		expect(titles).toContain("Unhide");
		expect(titles).not.toContain("Hide");

		unhideViaMenu(shown, "a.md");
		expect(rig.index.getHiddenModuleItems()).toEqual({});
		expect(itemRow(shown, "a.md").classList.contains("atlas-module-item-hidden")).toBe(false);
	});

	it("the state persists across closing and reopening the modal", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const first = rig.openModal();
		hideViaMenu(first, "b.md");
		first.close();

		const second = rig.openModal();
		expect(rowNames(second)).not.toContain("b.md");
		expect(rowNames(second)).toContain("a.md");
		expect(itemRow(second, "a.md").classList.contains("atlas-module-item-hidden")).toBe(false);
	});

	it("choosing Hide does not also open the file", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const modal = rig.openModal();
		hideViaMenu(modal, "a.md");
		expect(rig.explorer.openRef).not.toHaveBeenCalled();
	});

	it("hiding a folder removes the folder row and its whole subtree; the rows under it keep their own flags", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/sub/c.md"] });
		const modal = rig.openModal();
		hideViaMenu(modal, "sub");
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/sub/c.md", "Mod/sub"] });
		expect([...rowNames(modal)].sort()).toEqual(["a.md", "b.md"]);
		expect(rig.index.isModuleItemHidden("Mod/sub/c.md")).toBe(true);
		expect(rig.index.isModuleItemHidden("Mod/subway.md")).toBe(false); // a prefix is not a parent

		// Unhiding the folder brings it back; c.md still carries its own flag, so it stays out.
		rig.plugin.setShowHiddenInModule("v1", "Mod", true);
		const shown = rig.openModal();
		expect(itemRow(shown, "sub").classList.contains("atlas-module-item-hidden")).toBe(true);
		expect(itemRow(shown, "c.md").closest(".atlas-module-hidden-branch")).not.toBeNull();
		unhideViaMenu(shown, "sub");
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/sub/c.md"] });
		rig.plugin.setShowHiddenInModule("v1", "Mod", false);
		const off = rig.openModal();
		expect(rowNames(off)).toContain("sub");
		expect(rowNames(off)).not.toContain("c.md");
	});

	it("Unhide clears the item from every module's list (the existing unhide-everywhere rule)", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/sub/c.md"], "Mod/sub": ["Mod/sub/c.md"] });
		rig.plugin.setShowHiddenInModule("v1", "Mod/sub", true);
		const modal = rig.openModal("Mod/sub");
		unhideViaMenu(modal, "c.md");
		expect(rig.index.getHiddenModuleItems()).toEqual({});
		expect(rig.index.isModuleItemHidden("Mod/sub/c.md")).toBe(false);
	});

	it("rapid successive hides and unhides coalesce into ONE write through the real debounced persist", async () => {
		vi.useFakeTimers();
		const rig = makeModuleRig(FILES, FOLDERS);
		rig.plugin.setShowHiddenInModule("v1", "Mod", true);
		const persistNow = vi.fn(async () => {});
		const { debounce } = await import("obsidian");
		(rig.plugin as unknown as Record<string, unknown>).persistDebounced = debounce(() => void persistNow(), 500, true);
		const modal = rig.openModal();
		for (let i = 0; i < 7; i++) {
			const row = itemRow(modal, "a.md");
			const hidden = row.classList.contains("atlas-module-item-hidden");
			clickMenuItem(rightClick(row), hidden ? "Unhide" : "Hide");
			vi.advanceTimersByTime(50);
		}
		expect(persistNow).not.toHaveBeenCalled();
		vi.advanceTimersByTime(500);
		expect(persistNow).toHaveBeenCalledTimes(1);
		// 7 toggles from "visible" end on "hidden".
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/a.md"] });
	});

	it("hiding an item that is manually promoted does not unplace or un-promote it (F2)", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		rig.index.addManualPromotion(fileRef("Mod/a.md"));
		const placed = rig.views.placeUnit("v1", fileRef("Mod/a.md"), null);
		void placed;
		const before = JSON.stringify(rig.views.getViews());
		const modal = rig.openModal();
		hideViaMenu(modal, "a.md");
		expect(JSON.stringify(rig.views.getViews())).toBe(before);
		expect(rig.index.getManualPromotions()).toEqual([fileRef("Mod/a.md")]);
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/a.md"] });
	});

	it("never touches the disk (F1): no vault write call on hide, unhide or the Show hidden control", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const before = [...rig.app.vault.calls];
		const modal = rig.openModal();
		hideViaMenu(modal, "a.md");
		hideViaMenu(modal, "sub");
		modal.contentEl.querySelector<HTMLElement>(".atlas-module-show-hidden")!.click();
		unhideViaMenu(modal, "a.md");
		expect(rig.app.vault.calls).toEqual(before);
	});
});

describe("G2 hide/unhide: AtlasData serialisation", () => {
	function persistShape(hidden: Record<string, string[]>) {
		const app = new App();
		const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		const saved: Record<string, unknown>[] = [];
		Object.assign(plugin, {
			settings: DEFAULT_SETTINGS,
			unitIndex: new UnitIndex(app, DEFAULT_SETTINGS, [], {}, [], [], hidden),
			viewsManager: new ViewsManager(app, [], "default", () => {}),
			statusesManager: new StatusesManager([], [], () => {}),
			expandedModuleFolders: new Set<string>(),
			expandedInboxSources: new Set<string>(),
			saveData: async (d: Record<string, unknown>) => void saved.push(d),
		});
		return { plugin, saved };
	}

	it("persistNow writes hiddenModuleItems keyed by module path, and loadFromData reads it back", async () => {
		const { plugin, saved } = persistShape({ Mod: ["Mod/a.md"] });
		await (plugin as unknown as { persistNow(): Promise<void> }).persistNow();
		expect(saved).toHaveLength(1);
		expect(saved[0].hiddenModuleItems).toEqual({ Mod: ["Mod/a.md"] });

		const fresh = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		(fresh as unknown as { loadFromData(d: unknown): void }).loadFromData(JSON.parse(JSON.stringify(saved[0])));
		expect((fresh as unknown as { hiddenModuleItems: unknown }).hiddenModuleItems).toEqual({ Mod: ["Mod/a.md"] });
	});

	it("an older data.json with no hiddenModuleItems loads as nothing hidden", () => {
		const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		(plugin as unknown as { loadFromData(d: unknown): void }).loadFromData({ settings: DEFAULT_SETTINGS, manualPromotions: [], views: [], activeViewId: "default", expandedModuleFolders: [], statusSets: [], colorPalette: [] });
		expect((plugin as unknown as { hiddenModuleItems: unknown }).hiddenModuleItems).toEqual({});
	});

	it("a hand-edited, malformed hiddenModuleItems is cleaned rather than thrown on", () => {
		expect(sanitizeHiddenModuleItems(null)).toEqual({});
		expect(sanitizeHiddenModuleItems("x")).toEqual({});
		expect(sanitizeHiddenModuleItems(["Mod/a.md"])).toEqual({});
		expect(sanitizeHiddenModuleItems({ Mod: "Mod/a.md", Good: ["G/x.md", "G/x.md", 3, "", null], Empty: [] })).toEqual({ Good: ["G/x.md"] });
		const app = new App();
		expect(() => new UnitIndex(app, DEFAULT_SETTINGS, [], {}, [], [], { Mod: 5 } as unknown as Record<string, string[]>)).not.toThrow();
	});

	it("getHiddenModuleItems returns copies: mutating the result leaves the index alone", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		rig.index.getHiddenModuleItems().Mod.push("Mod/b.md");
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/a.md"] });
	});
});

describe("G2 hidden items are suppressed from link-promoted discovery (inbox); others behave normally", () => {
	const unitAt = (fx: ReturnType<typeof buildFixture>, key: string) => {
		const unit = fx.index.getUnits().find((u) => unitRefKey(unitToRef(u)) === key);
		if (!unit) throw new Error(`no unit ${key}`);
		return unit;
	};

	it("a hidden link-only file leaves the inbox; an unhidden sibling stays; unhiding brings it back", () => {
		const fx = buildFixture({ autoPromotion: true });
		expect(fx.index.isSuppressedFromInbox(unitAt(fx, "file:Alpha/linked.md"))).toBe(false);

		fx.index.setModuleItemHidden("Alpha", "Alpha/linked.md", true);
		expect(fx.index.isSuppressedFromInbox(unitAt(fx, "file:Alpha/linked.md"))).toBe(true);
		expect(fx.index.isSuppressedFromInbox(unitAt(fx, "file:Alpha/dup.md"))).toBe(false);

		fx.index.setModuleItemHidden("Alpha", "Alpha/linked.md", false);
		expect(fx.index.isSuppressedFromInbox(unitAt(fx, "file:Alpha/linked.md"))).toBe(false);
	});

	it("a hidden FOLDER hides the link-promoted block inside a file under it", () => {
		const fx = buildFixture({ autoPromotion: true });
		fx.index.setModuleItemHidden("Beta", "Beta/page.md", true);
		expect(fx.index.isSuppressedFromInbox(unitAt(fx, "block:Beta/page.md#^linked"))).toBe(true);
	});

	it("a manual promotion or an added item stays in the inbox even when hidden (hiding never unpromotes)", () => {
		const fx = buildFixture({ autoPromotion: true });
		fx.index.setModuleItemHidden("Alpha", "Alpha/manual.md", true);
		fx.index.setModuleItemHidden("Alpha", "Alpha/both.md", true);
		fx.index.setModuleItemHidden("Beta", "Beta/addedOnly.md", true);
		for (const key of ["file:Alpha/manual.md", "file:Alpha/both.md", "file:Beta/addedOnly.md"]) {
			expect(fx.index.isSuppressedFromInbox(unitAt(fx, key)), key).toBe(false);
		}
	});

	it("a placed unit keeps resolving, and the hide changes no view (F2)", () => {
		const fx = buildFixture({ autoPromotion: true });
		fx.views.placeUnit(fx.viewId, fileRef("Alpha/placed.md"), null);
		const before = JSON.stringify(fx.views.getViews());
		fx.index.setModuleItemHidden("Alpha", "Alpha/placed.md", true);
		expect(JSON.stringify(fx.views.getViews())).toBe(before);
		expect(unitAt(fx, "file:Alpha/placed.md")).toBeDefined();
	});
});
