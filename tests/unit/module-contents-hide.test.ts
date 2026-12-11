import { afterEach, describe, expect, it } from "vitest";
import AtlasPlugin from "../../src/main";
import { StatusesManager } from "../../src/statuses";
import { clickMenuItem, itemRow, makeModuleRig, rightClick } from "./module-contents-fixtures";

// atlas-17 PR-3 (G3): hide/unhide persistence per module. Driven through the real modal right-click menu, the
// real AtlasPlugin methods and the real UnitIndex record, then through the real persistNow/loadFromData
// to prove what lands in data.json. (PR-2's module-contents-hide-unhide.test.ts covers the row visuals,
// the debounce and the link-promotion suppression; this file is the per-module state table.)
// PR-4 of "Hierarchies per item": the eye button is gone, so every step goes through the Hide / Unhide menu
// entry, and a hidden row is absent from the modal unless Show hidden is on (the tests turn it on when they
// need to reach a hidden row to unhide it).

afterEach(() => {
	document.body.innerHTML = "";
});

const FILES = ["Mod/a.md", "Mod/b.md", "Mod/sub/c.md", "Other/x.md", "Other/y.md"];
const FOLDERS = ["Mod", "Mod/sub", "Other"];

type Step = { module: string; item: string };
/** One toggle of `item` in `module`, through the right-click menu: Hide on a visible row, Unhide on a hidden
 * one (reached with Show hidden on, which is left on for the rest of the run). */
const click = (rig: ReturnType<typeof makeModuleRig>, { module, item }: Step) => {
	rig.plugin.setShowHiddenInModule("v1", module, true);
	const modal = rig.openModal(module);
	const row = itemRow(modal, item);
	clickMenuItem(rightClick(row), row.classList.contains("atlas-module-item-hidden") ? "Unhide" : "Hide");
	modal.close();
};

describe("G3 hide/unhide state per module, as data.json will hold it", () => {
	const cases: { name: string; steps: Step[]; expected: Record<string, string[]> }[] = [
		{ name: "hide one file", steps: [{ module: "Mod", item: "a.md" }], expected: { Mod: ["Mod/a.md"] } },
		{
			name: "hide two files in one module",
			steps: [
				{ module: "Mod", item: "a.md" },
				{ module: "Mod", item: "b.md" },
			],
			expected: { Mod: ["Mod/a.md", "Mod/b.md"] },
		},
		{
			name: "hide in two modules keeps them on separate keys",
			steps: [
				{ module: "Mod", item: "a.md" },
				{ module: "Other", item: "x.md" },
			],
			expected: { Mod: ["Mod/a.md"], Other: ["Other/x.md"] },
		},
		{
			name: "hide then unhide drops the path and the module's empty key",
			steps: [
				{ module: "Mod", item: "a.md" },
				{ module: "Mod", item: "a.md" },
			],
			expected: {},
		},
		{
			name: "toggling a hidden item back to visible removes only that path",
			steps: [
				{ module: "Mod", item: "a.md" },
				{ module: "Mod", item: "b.md" },
				{ module: "Mod", item: "a.md" },
			],
			expected: { Mod: ["Mod/b.md"] },
		},
		{
			name: "three toggles of one file end hidden (no duplicate path)",
			steps: Array.from({ length: 3 }, () => ({ module: "Mod", item: "a.md" })),
			expected: { Mod: ["Mod/a.md"] },
		},
		{ name: "a folder row is hidden by its own path", steps: [{ module: "Mod", item: "sub" }], expected: { Mod: ["Mod/sub"] } },
	];

	it.each(cases)("$name", async ({ steps, expected }) => {
		const rig = makeModuleRig(FILES, FOLDERS);
		for (const step of steps) click(rig, step);
		expect(rig.index.getHiddenModuleItems()).toEqual(expected);

		// Through the real persist and load path.
		const saved: Record<string, unknown>[] = [];
		Object.assign(rig.plugin, {
			statusesManager: new StatusesManager([], [], () => {}),
			saveData: async (d: Record<string, unknown>) => void saved.push(d),
		});
		await (rig.plugin as unknown as { persistNow(): Promise<void> }).persistNow();
		expect(saved).toHaveLength(1);
		const onDisk = JSON.parse(JSON.stringify(saved[0])) as Record<string, unknown>;
		expect(onDisk.hiddenModuleItems).toEqual(expected);

		const reloaded = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
		(reloaded as unknown as { loadFromData(d: unknown): void }).loadFromData(onDisk);
		const fresh = makeModuleRig(FILES, FOLDERS, (reloaded as unknown as { hiddenModuleItems: Record<string, string[]> }).hiddenModuleItems);
		expect(fresh.index.getHiddenModuleItems()).toEqual(expected);
	});

	it("a reopened modal shows exactly the persisted rows as hidden (dimmed with Show hidden on, absent with it off), and others visible", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"], Other: ["Other/y.md"] });
		const absent = rig.openModal("Mod");
		expect(() => itemRow(absent, "a.md")).toThrow();
		expect(itemRow(absent, "b.md").classList.contains("atlas-module-item-hidden")).toBe(false);
		absent.close();
		rig.plugin.setShowHiddenInModule("v1", "Mod", true);
		rig.plugin.setShowHiddenInModule("v1", "Other", true);
		const mod = rig.openModal("Mod");
		expect(itemRow(mod, "a.md").classList.contains("atlas-module-item-hidden")).toBe(true);
		expect(itemRow(mod, "b.md").classList.contains("atlas-module-item-hidden")).toBe(false);
		const other = rig.openModal("Other");
		expect(itemRow(other, "y.md").classList.contains("atlas-module-item-hidden")).toBe(true);
		expect(itemRow(other, "x.md").classList.contains("atlas-module-item-hidden")).toBe(false);
	});

	it("hiding in one module does not hide the same-named item in another", () => {
		const rig = makeModuleRig(["A/n.md", "B/n.md"], ["A", "B"]);
		click(rig, { module: "A", item: "n.md" });
		expect(rig.plugin.isModuleItemHidden("A/n.md")).toBe(true);
		expect(rig.plugin.isModuleItemHidden("B/n.md")).toBe(false);
	});
});

describe("G3 plugin-level toggles are idempotent", () => {
	it("setModuleItemHidden(true) twice = one entry and one persist; (false) twice = none and no extra persist", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const plugin = rig.plugin;
		plugin.setModuleItemHidden("Mod", "Mod/a.md", true);
		plugin.setModuleItemHidden("Mod", "Mod/a.md", true);
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/a.md"] });
		expect(rig.persistDebounced).toHaveBeenCalledTimes(1);

		plugin.setModuleItemHidden("Mod", "Mod/a.md", false);
		plugin.setModuleItemHidden("Mod", "Mod/a.md", false);
		expect(rig.index.getHiddenModuleItems()).toEqual({});
		expect(rig.persistDebounced).toHaveBeenCalledTimes(2);
	});

	it("unhiding something never hidden changes and persists nothing", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		rig.plugin.setModuleItemHidden("Mod", "Mod/a.md", false);
		expect(rig.index.getHiddenModuleItems()).toEqual({});
		expect(rig.persistDebounced).not.toHaveBeenCalled();
	});

	it("hide and unhide change plugin data only: no vault call (F1)", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const before = [...rig.app.vault.calls];
		rig.plugin.setModuleItemHidden("Mod", "Mod/a.md", true);
		rig.plugin.setModuleItemHidden("Mod", "Mod/a.md", false);
		expect(rig.app.vault.calls).toEqual(before);
	});
});

describe("R5: a row agrees with the inbox when an item is reached through a sub-folder module", () => {
	type Modal = ReturnType<ReturnType<typeof makeModuleRig>["openModal"]>;
	const present = (modal: Modal, name: string) => Array.from(modal.contentEl.querySelectorAll(".atlas-row-text")).some((el) => el.textContent === name);
	const menuOf = (modal: Modal, name: string) => rightClick(itemRow(modal, name)).titles();

	it("an item hidden while viewing Mod is absent when Mod/sub is opened directly (Show hidden off) and dimmed with Unhide when it is on", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		rig.plugin.setModuleItemHidden("Mod", "Mod/sub/c.md", true);
		expect(rig.index.isModuleItemHidden("Mod/sub/c.md")).toBe(true);
		expect(present(rig.openModal("Mod/sub"), "c.md")).toBe(false);

		rig.plugin.setShowHiddenInModule("v1", "Mod/sub", true);
		const shown = rig.openModal("Mod/sub");
		expect(itemRow(shown, "c.md").classList.contains("atlas-module-item-hidden")).toBe(true);
		expect(menuOf(shown, "c.md")).toContain("Unhide");
	});

	it("choosing Unhide from Mod/sub unhides it for good: no module keeps the flag and the inbox sees it again", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/sub/c.md"], "Mod/sub": ["Mod/sub/c.md"] });
		rig.plugin.setShowHiddenInModule("v1", "Mod/sub", true);
		const savesBefore = rig.persistDebounced.mock.calls.length;
		const modal = rig.openModal("Mod/sub");
		clickMenuItem(rightClick(itemRow(modal, "c.md")), "Unhide");
		modal.close();
		expect(rig.index.getHiddenModuleItems()).toEqual({});
		expect(rig.index.isModuleItemHidden("Mod/sub/c.md")).toBe(false);
		expect(rig.persistDebounced).toHaveBeenCalledTimes(savesBefore + 1);
		expect(menuOf(rig.openModal("Mod/sub"), "c.md")).toContain("Hide");
		expect(present(rig.openModal("Mod"), "sub")).toBe(true);
	});

	it("hiding from Mod/sub records the flag under Mod/sub only, and leaves other items alone", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const modal = rig.openModal("Mod/sub");
		clickMenuItem(rightClick(itemRow(modal, "c.md")), "Hide");
		expect(rig.index.getHiddenModuleItems()).toEqual({ "Mod/sub": ["Mod/sub/c.md"] });
		expect(rig.plugin.isModuleItemHidden("Mod/a.md")).toBe(false);
	});

	const notice = (modal: Modal) => modal.contentEl.querySelector<HTMLElement>(".atlas-module-hidden-notice")!;
	const tree = (modal: Modal) => modal.contentEl.querySelector<HTMLElement>(".atlas-module-modal-tree")!;

	it("E21: a folder hidden in Mod: opening Mod/sub directly keeps every row (dimmed) with Show hidden off, and says why", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/sub"] });
		expect(rig.index.isModuleItemHidden("Mod/sub/c.md")).toBe(true);
		expect(rig.plugin.isShowHiddenInModule("v1", "Mod/sub")).toBe(false);
		const modal = rig.openModal("Mod/sub");
		expect(present(modal, "c.md")).toBe(true);
		expect(modal.contentEl.querySelector(".atlas-module-modal-empty")).toBeNull();
		expect(tree(modal).classList.contains("atlas-module-hidden-branch")).toBe(true);
		expect(notice(modal).classList.contains("is-visible")).toBe(true);
		expect(notice(modal).textContent).toContain("hidden");
		expect(notice(modal).querySelector("button")?.textContent).toBe("Unhide");
		// The row's own flag is its own; the module-level state is what the notice carries.
		expect(menuOf(modal, "c.md")).toContain("Hide");
	});

	it("E21: the same holds when the module's own flag is on a row inside it: that row is not left out of a hidden module", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/sub"], "Mod/sub": ["Mod/sub/c.md"] });
		const modal = rig.openModal("Mod/sub");
		expect(present(modal, "c.md")).toBe(true);
		expect(itemRow(modal, "c.md").classList.contains("atlas-module-item-hidden")).toBe(true);
	});

	it("the notice's Unhide clears the flag everywhere: rows undim, the inbox sees them, and it persists", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/sub"], Other: ["Mod/sub"] });
		const modal = rig.openModal("Mod/sub");
		notice(modal).querySelector<HTMLElement>("button")!.click();
		expect(rig.index.getHiddenModuleItems()).toEqual({});
		expect(rig.index.isModuleItemHidden("Mod/sub/c.md")).toBe(false);
		expect(rig.persistDebounced).toHaveBeenCalledTimes(1);
		expect(present(modal, "c.md")).toBe(true);
		expect(tree(modal).classList.contains("atlas-module-hidden-branch")).toBe(false);
		expect(itemRow(modal, "c.md").classList.contains("atlas-module-item-hidden")).toBe(false);
		expect(notice(modal).classList.contains("is-visible")).toBe(false);
		expect(tree(rig.openModal("Mod/sub")).classList.contains("atlas-module-hidden-branch")).toBe(false);
	});

	it("a hidden ancestor of the module names itself in the notice and its Unhide brings the module back", () => {
		const rig = makeModuleRig(["Mod/sub/deep/d.md", "Mod/a.md"], ["Mod", "Mod/sub", "Mod/sub/deep"], { Mod: ["Mod/sub"] });
		const modal = rig.openModal("Mod/sub/deep");
		expect(present(modal, "d.md")).toBe(true);
		expect(notice(modal).textContent).toContain("Mod/sub");
		notice(modal).querySelector<HTMLElement>("button")!.click();
		expect(rig.index.isModuleItemHidden("Mod/sub/deep/d.md")).toBe(false);
		expect(notice(modal).classList.contains("is-visible")).toBe(false);
	});

	it("a module that nothing hides shows no notice and no dimming", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		const modal = rig.openModal("Mod/sub");
		expect(tree(modal).classList.contains("atlas-module-hidden-branch")).toBe(false);
		expect(notice(modal).classList.contains("is-visible")).toBe(false);
		expect(notice(modal).textContent).toBe("");
	});
});
