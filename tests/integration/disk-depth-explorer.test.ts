import { Menu } from "obsidian";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import { MOD, names, rig, rowFor } from "./disk-rig";
import type { Rig } from "./disk-rig";

/** PR-7 (G7, G18; GP8, E-cases): the real `renderDiskRows` / `renderDiskRow`, over the real `ViewsManager` and an
 * in-memory vault, walking the golden path: Disk at One level, the 14 direct children of `FDE Play`, `Reps` set to All
 * levels from its hover chevron, `Applications` set to Off, Reset. Real clicks and right-clicks on the real rows; only
 * the right-click `Menu` is recorded. The rig has no live repaint (the explorer's `onChange` subscription is not in it),
 * so `paint()` draws the pane again after each change, which is what the save does in the app.
 *
 * Judgement call, recorded in the PR note: the spec names `tests/integration/repaint-rig.ts`, but that rig replaces the
 * bucket's row content with one plain row per view node, so it cannot draw Disk rows at all. This uses the Disk rig the
 * PR-5 and PR-6 tests use (`disk-rig.ts`), which runs the real Disk renderers. */

const REPS = `${MOD}/Reps`;
const APPS = `${REPS}/Applications`;
const TOOLS = `${REPS}/Tools`;
const Y2026 = `${APPS}/2026`;

const DIRECT_FILES = Array.from({ length: 12 }, (_, i) => `${MOD}/f${String(i + 1).padStart(2, "0")}.md`);
const FILES = [...DIRECT_FILES, `${REPS}/Notes.md`, `${APPS}/app.md`, `${Y2026}/y.md`, `${TOOLS}/t.md`];
const FOLDERS = [MOD, REPS, `${MOD}/Archive`, APPS, Y2026, TOOLS];

let r: Rig;
let menus: Menu[];
let pane: HTMLElement;

const paths = (c: HTMLElement): string[] => Array.from(c.querySelectorAll<HTMLElement>("[data-disk-path]")).map((el) => el.dataset.diskPath!);
const chevronOf = (path: string): HTMLElement => rowFor(pane, path).querySelector<HTMLElement>(".atlas-chevron")!;
const popupEntries = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry"));
const menuTitles = (): string[] => menus.at(-1)!.items.map((i) => i.title);
const checkedTitles = (): string[] => menus.at(-1)!.items.filter((i) => i.checked).map((i) => i.title);
const choose = (title: string): void => menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();

async function paint(): Promise<void> {
	closeHierarchyPopup();
	pane?.remove();
	pane = document.body.createDiv();
	await r.renderInto(pane);
}

function hover(path: string): void {
	rowFor(pane, path).dispatchEvent(new Event("pointerenter"));
}
function rightClick(el: Element): void {
	el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
}
/** Hover a folder row, right-click the chevron that appears, then right-click the Disk entry in the popup. */
function openDepthMenu(path: string): void {
	hover(path);
	rightClick(chevronOf(path));
	rightClick(popupEntries().find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === "Disk")!);
}
/** Sets a folder row's depth the way a user does, then draws the pane again. */
async function setDepthFromMenu(path: string, title: string): Promise<void> {
	openDepthMenu(path);
	choose(title);
	await paint();
}

beforeEach(async () => {
	r = rig(FILES, FOLDERS);
	menus = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
	});
	await paint();
});

afterEach(() => {
	closeHierarchyPopup();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe("GP8 — Disk at One level lists the 14 direct children, and a folder is a leaf", () => {
	it("draws exactly the 14 direct children of FDE Play, with Reps a leaf that resolves to Off", () => {
		expect(paths(pane)).toHaveLength(14);
		expect(paths(pane).every((p) => p.split("/").length === 2)).toBe(true);
		expect(rowFor(pane, REPS).dataset.diskDepth).toBe("off");
		expect(rowFor(pane, `${MOD}/Archive`).dataset.diskDepth).toBe("off");
		expect(rowFor(pane, `${MOD}/f01.md`).dataset.diskDepth).toBeUndefined(); // a file has no depth
		expect(r.node().depth).toBeUndefined(); // untouched: nothing stored
	});

	it("the left-click on an Off folder's hover chevron opens View module contents (G6)", () => {
		hover(REPS);
		chevronOf(REPS).click();
		expect(r.modalsOpened).toEqual([REPS]);
		expect(document.querySelector(".atlas-hierarchy-popup")).toBeNull();
	});

	it("an Off folder is still a real row: draggable=false, a status that sticks, and its own menu", async () => {
		expect(rowFor(pane, REPS).getAttribute("draggable")).toBe("false");
		r.vm.setDiskRowStatus(r.view.id, r.node().id, REPS, "in-progress");
		await paint();
		expect(r.vm.getDiskRowState(r.view.id, r.node().id, REPS)?.explicitStatusId).toBe("in-progress");
		rightClick(rowFor(pane, REPS));
		expect(menuTitles()).toEqual(["View module contents", "Reveal in native explorer", "Hide"]);
	});
});

describe("GP8 — Reps to All levels from its hover chevron's right-click, then the Disk entry", () => {
	it("opens a popup with the one Disk entry and no New hierarchy; its menu offers Off, One level and All levels with Off current, and no Reset", () => {
		hover(REPS);
		expect(chevronOf(REPS).classList.contains("atlas-chevron-hover")).toBe(true);
		rightClick(chevronOf(REPS));
		expect(popupEntries().map((el) => el.querySelector(".atlas-hierarchy-label")?.textContent)).toEqual(["Disk"]);
		expect(popupEntries()[0]!.classList.contains("is-active")).toBe(false);
		expect(document.querySelector(".atlas-hierarchy-add")).toBeNull();
		rightClick(popupEntries()[0]!);
		expect(menuTitles()).toEqual(["Off", "One level", "All levels"]);
		expect(checkedTitles()).toEqual(["Off"]);
		expect(menus).toHaveLength(1);
	});

	it("choosing All levels lists Reps' whole subtree, in Disk order, and stores one key", async () => {
		await setDepthFromMenu(REPS, "All levels");
		expect(r.node().depth).toEqual({ [DISK_HIERARCHY_ID]: { [REPS]: "all" } });
		const p = paths(pane);
		expect(p).toHaveLength(14 + 7);
		expect(p.slice(p.indexOf(REPS), p.indexOf(REPS) + 8)).toEqual([REPS, APPS, Y2026, `${Y2026}/y.md`, `${APPS}/app.md`, TOOLS, `${TOOLS}/t.md`, `${REPS}/Notes.md`]);
		expect(rowFor(pane, REPS).dataset.diskDepth).toBe("all");
		expect(rowFor(pane, Y2026).dataset.diskDepth).toBe("all"); // followed, not stored
		expect(rowFor(pane, `${MOD}/Archive`).dataset.diskDepth).toBe("off"); // a sibling is untouched
		expect(names(pane)).toContain("y.md");
	});

	it("a row that lists its children is the fold chevron: the popup's Disk entry is marked, and the menu's current choice is All levels", async () => {
		await setDepthFromMenu(REPS, "All levels");
		hover(REPS);
		rightClick(chevronOf(REPS));
		expect(popupEntries()[0]!.classList.contains("is-active")).toBe(true);
		rightClick(popupEntries()[0]!);
		expect(checkedTitles()).toEqual(["All levels"]);
		expect(menuTitles()).toEqual(["Off", "One level", "All levels", "Reset"]); // it holds its own setting
	});

	it("the chevron's left-click folds and unfolds the subtree, and never opens View module contents", async () => {
		await setDepthFromMenu(REPS, "All levels");
		chevronOf(REPS).click();
		await paint();
		expect(paths(pane)).toHaveLength(14);
		expect(r.vm.getDiskRowState(r.view.id, r.node().id, REPS)).toEqual({ collapsed: true });
		expect(rowFor(pane, REPS).classList.contains("atlas-row-disk-folded")).toBe(true);
		chevronOf(REPS).click();
		await paint();
		expect(paths(pane)).toHaveLength(14 + 7);
		expect(r.modalsOpened).toEqual([]);
	});
});

describe("GP8 / G18 — Applications to Off inside it, then Reset", () => {
	beforeEach(async () => {
		await setDepthFromMenu(REPS, "All levels");
	});

	it("Applications becomes a leaf: its subtree goes, it keeps its row, and its hover chevron's left-click opens View module contents", async () => {
		openDepthMenu(APPS);
		expect(checkedTitles()).toEqual(["All levels"]); // inherited from Reps
		expect(menuTitles()).toEqual(["Off", "One level", "All levels"]); // no own setting yet: no Reset
		choose("Off");
		await paint();
		expect(paths(pane)).toHaveLength(14 + 7 - 3);
		expect(paths(pane)).not.toContain(Y2026);
		expect(paths(pane)).not.toContain(`${APPS}/app.md`);
		expect(rowFor(pane, APPS).dataset.diskDepth).toBe("off");
		expect(rowFor(pane, TOOLS).dataset.diskDepth).toBe("all"); // the sibling still follows Reps
		hover(APPS);
		chevronOf(APPS).click();
		expect(r.modalsOpened).toEqual([APPS]);
		expect(r.node().depth).toEqual({ [DISK_HIERARCHY_ID]: { [REPS]: "all", [APPS]: "off" } });
	});

	it("Reset shows on Applications only while it has its own setting, removes the key, and the row follows Reps again", async () => {
		await setDepthFromMenu(APPS, "Off");
		openDepthMenu(APPS);
		expect(menuTitles()).toEqual(["Off", "One level", "All levels", "Reset"]);
		expect(checkedTitles()).toEqual(["Off"]);
		choose("Reset");
		await paint();
		expect(r.node().depth).toEqual({ [DISK_HIERARCHY_ID]: { [REPS]: "all" } }); // the key is gone, no stored default
		expect(Object.keys(r.node().depth![DISK_HIERARCHY_ID]!)).not.toContain(APPS);
		expect(rowFor(pane, APPS).dataset.diskDepth).toBe("all");
		expect(paths(pane)).toHaveLength(14 + 7);
		openDepthMenu(APPS);
		expect(menuTitles()).not.toContain("Reset");
	});

	it("a nested explicit Off survives its ancestor changing: Reps to One level and back, Applications is still Off", async () => {
		await setDepthFromMenu(APPS, "Off");
		await setDepthFromMenu(REPS, "One level");
		expect(paths(pane)).toContain(APPS); // One level lists Reps' direct children
		expect(paths(pane)).not.toContain(TOOLS + "/t.md");
		await setDepthFromMenu(REPS, "All levels");
		expect(rowFor(pane, APPS).dataset.diskDepth).toBe("off");
		expect(r.vm.getDiskDepth(r.view.id, r.node().id, APPS)).toEqual({ depth: "off", own: true });
	});

	it("All levels to One level with unfolded descendants collapses the drawing without error, and keeps their fold state and status in storage", async () => {
		r.vm.setDiskRowCollapsed(r.view.id, r.node().id, TOOLS, true);
		r.vm.setDiskRowStatus(r.view.id, r.node().id, Y2026, "in-progress");
		const before = JSON.stringify(r.node().rowState);
		await setDepthFromMenu(REPS, "One level");
		expect(paths(pane)).toHaveLength(14 + 3); // Reps' direct children only
		expect(paths(pane)).not.toContain(Y2026);
		expect(JSON.stringify(r.node().rowState)).toBe(before);
		await setDepthFromMenu(REPS, "All levels");
		expect(paths(pane)).toContain(Y2026);
		expect(paths(pane)).not.toContain(`${TOOLS}/t.md`); // Tools is still folded: its own state came back with it
		expect(r.vm.getDiskRowState(r.view.id, r.node().id, Y2026)?.explicitStatusId).toBe("in-progress");
	});
});

describe("edge cases", () => {
	it("child folders of a One-level module are Off, so their own children are not listed; a child's own All beats the module's One level", async () => {
		expect(r.vm.getDiskDepth(r.view.id, r.node().id, MOD)).toEqual({ depth: "one", own: false });
		expect(paths(pane)).not.toContain(APPS);
		await setDepthFromMenu(REPS, "All levels");
		expect(paths(pane)).toContain(APPS);
		expect(rowFor(pane, `${MOD}/Archive`).dataset.diskDepth).toBe("off");
	});

	it("the module's own All levels lists every level, and One level takes it back", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, MOD, "all");
		await paint();
		expect(paths(pane)).toHaveLength(14 + 7);
		r.vm.setDiskDepth(r.view.id, r.node().id, MOD, "one");
		await paint();
		expect(paths(pane)).toHaveLength(14);
	});

	it("a folder deleted from disk keeps its depth entry as an inert ref and draws nothing", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, REPS, "all");
		r.app.vault.delete(r.app.vault.getAbstractFileByPath(REPS)!, true);
		await paint();
		expect(paths(pane)).toHaveLength(13);
		expect(r.node().depth).toEqual({ [DISK_HIERARCHY_ID]: { [REPS]: "all" } });
	});

	it("a rename in Obsidian moves the setting with the folder", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, REPS, "all");
		r.vm.remapPathPrefix(REPS, `${MOD}/Representatives`);
		expect(r.node().depth).toEqual({ [DISK_HIERARCHY_ID]: { [`${MOD}/Representatives`]: "all" } });
	});

	it("repeated changes to one row settle on the last one with no duplicate rows", async () => {
		for (const title of ["All levels", "One level", "Off", "All levels", "Off", "One level", "All levels"]) await setDepthFromMenu(REPS, title);
		const p = paths(pane);
		expect(new Set(p).size).toBe(p.length);
		expect(p).toHaveLength(14 + 7);
		expect(r.node().depth).toEqual({ [DISK_HIERARCHY_ID]: { [REPS]: "all" } });
	});

	it("an active filter shows a match inside a folded or non-matching folder, and nothing else", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, REPS, "all");
		r.vm.setDiskRowCollapsed(r.view.id, r.node().id, REPS, true);
		closeHierarchyPopup();
		pane.remove();
		pane = document.body.createDiv();
		const filtered = await r.render({ filterText: "y.md" });
		expect(paths(filtered)).toEqual([REPS, APPS, Y2026, `${Y2026}/y.md`]);
	});
});
