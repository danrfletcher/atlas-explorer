import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../mocks/obsidian";
import { ViewsManager } from "../../src/views";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { DISK_HIERARCHY_ID, hierarchyListOf } from "../../src/hierarchies";
import { HOST, SRC, makeFolderRig, proto } from "./folder-hierarchy-rig";
import type { FolderRig } from "./folder-hierarchy-rig";

/** PR-12 (G8, E5): the depth of a user-made Folder hierarchy, end to end, through real right-clicks on the real rows and
 * the real popup. See `folder-hierarchy-rig.ts`. */

let r: FolderRig;
beforeEach(() => {
	const media = vi.fn(() => ({ matches: false }));
	vi.stubGlobal("matchMedia", media);
	window.matchMedia = media as never;
});
afterEach(() => {
	closeHierarchyPopup();
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const SUB = "Projects/Sub";
const DEEP = "Projects/Sub/Deep";
const ROOT = "Projects";
const rowText = (el: HTMLElement): string => el.querySelector(".atlas-row-text")?.textContent ?? "";
const unitRow = (name: string): HTMLElement => Array.from(r.pane.querySelectorAll<HTMLElement>(".atlas-row-unit")).find((el) => rowText(el) === name)!;
const chevronOf = (name: string): HTMLElement => unitRow(name).querySelector<HTMLElement>(".atlas-chevron")!;
const diskRowEls = (): HTMLElement[] => Array.from(r.pane.querySelectorAll<HTMLElement>("[data-disk-path]"));
const diskPaths = (): string[] => diskRowEls().map((el) => el.dataset.diskPath!);
const diskRow = (path: string): HTMLElement => diskRowEls().find((el) => el.dataset.diskPath === path)!;
const rightClick = (el: Element): void => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const entries = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry"));
const entryNamed = (name: string): HTMLElement => entries().find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
const menuTitles = (): string[] => r.menus.at(-1)!.items.filter((i) => i.title).map((i) => i.title);
const checked = (): string[] => r.menus.at(-1)!.items.filter((i) => i.checked).map((i) => i.title);
const choose = (title: string): void => void r.menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();
const storedDepth = (): Record<string, string> | undefined => (r.host().depth as Record<string, Record<string, string>> | undefined)?.[r.hierarchyId];
const MUTATING = ["create", "createFolder", "modify", "delete", "rename", "fileManager.renameFile"];
const vaultWrites = (): number => (r.app.vault as unknown as { calls: string[] }).calls.filter((c) => MUTATING.includes(c)).length;

/** Hover the row, right-click its chevron, then right-click the Folder hierarchy's entry in the popup. */
function openDepthMenuOn(row: HTMLElement): void {
	row.dispatchEvent(new Event("pointerenter"));
	rightClick(row.querySelector(".atlas-chevron")!);
	rightClick(entryNamed("Src"));
}
async function setRowDepth(name: string, title: string): Promise<void> {
	openDepthMenuOn(unitRow(name));
	choose(title);
	await r.paint();
}
/** The host row's own popup, whose entry "Src" carries the hierarchy's root depth. */
function openRootDepthMenu(): void {
	const anchor = document.body.createDiv({ cls: "atlas-chevron" });
	(proto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(r.fake, r.host(), r.view, anchor);
	rightClick(entryNamed("Src"));
}

describe("a Folder hierarchy's sub-folder row: depth from its chevron (G8)", () => {
	it("defaults to One level on the root: direct children listed, sub-folders Off, nothing stored", async () => {
		r = makeFolderRig();
		await r.paint();
		expect(Array.from(r.pane.querySelectorAll<HTMLElement>(".atlas-row-unit")).map(rowText).sort()).toEqual(["Alpha.md", "Other", "Sub"]);
		expect(diskPaths()).toEqual([]);
		expect(unitRow("Sub").dataset.folderDepth).toBe("off");
		expect(r.host().depth).toBeUndefined();
		expect(r.persist).not.toHaveBeenCalled();
	});

	it("the sub-folder's right-click offers Off, One level and All levels, with the one in effect checked, and no Show hidden", async () => {
		r = makeFolderRig();
		await r.paint();
		openDepthMenuOn(unitRow("Sub"));
		expect(menuTitles()).toEqual(["Off", "One level", "All levels"]);
		expect(checked()).toEqual(["Off"]);
	});

	it("One level lists the sub-folder's direct children and keeps their sub-folders Off", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "One level");
		expect(diskPaths()).toEqual([`${DEEP}`, `${SUB}/s1.md`]);
		expect(diskRow(DEEP).dataset.diskDepth).toBe("off");
		expect(storedDepth()).toEqual({ [SUB]: "one" });
	});

	it("All levels lists the whole subtree", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "All levels");
		expect(new Set(diskPaths())).toEqual(new Set([DEEP, `${DEEP}/Deeper`, `${DEEP}/Deeper/d2.md`, `${DEEP}/d1.md`, `${SUB}/s1.md`]));
		expect(storedDepth()).toEqual({ [SUB]: "all" });
	});

	it("a listed sub-folder reaches its own depth from its chevron; its own setting wins, and Reset removes only it", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "All levels");
		openDepthMenuOn(diskRow(DEEP));
		expect(checked()).toEqual(["All levels"]);
		expect(menuTitles()).not.toContain("Reset");
		choose("Off");
		await r.paint();
		expect(diskPaths()).toEqual([DEEP, `${SUB}/s1.md`]);
		expect(storedDepth()).toEqual({ [SUB]: "all", [DEEP]: "off" });
		openDepthMenuOn(diskRow(DEEP));
		expect(menuTitles()).toContain("Reset");
		choose("Reset");
		await r.paint();
		expect(storedDepth()).toEqual({ [SUB]: "all" });
		expect(diskPaths()).toContain(`${DEEP}/d1.md`);
	});

	it("Off on the sub-folder lists nothing and is stored as its own setting", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "All levels");
		await setRowDepth("Sub", "Off");
		expect(diskPaths()).toEqual([]);
		expect(storedDepth()).toEqual({ [SUB]: "off" });
	});

	it("the Folder hierarchy's listed rows are never draggable", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "One level");
		expect(diskRowEls().length).toBeGreaterThan(0);
		for (const el of diskRowEls()) expect(el.getAttribute("draggable")).toBe("false");
	});
});

describe("a Folder hierarchy's own entry: the root's depth", () => {
	it("offers One level and All levels, never Off, and Reset only after a change", async () => {
		r = makeFolderRig();
		await r.paint();
		openRootDepthMenu();
		// The depth choices lead; the entry's own Edit, Refresh, Rename and Delete follow unchanged (PR-10, PR-11).
		expect(menuTitles()).toEqual(["One level", "All levels", "Edit...", "Refresh now", "Rename", "Delete"]);
		expect(checked()).toEqual(["One level"]);
		choose("All levels");
		expect(storedDepth()).toEqual({ [ROOT]: "all" });
		closeHierarchyPopup();
		openRootDepthMenu();
		expect(menuTitles()).toEqual(["One level", "All levels", "Reset", "Edit...", "Refresh now", "Rename", "Delete"]);
		expect(menuTitles().some((t) => /hidden/i.test(t))).toBe(false);
		expect(checked()).toEqual(["All levels"]);
	});

	it("All levels on the root lists every managed sub-folder's subtree; Reset puts it back to One level", async () => {
		r = makeFolderRig();
		openRootDepthMenu();
		choose("All levels");
		await r.paint();
		expect(diskPaths()).toContain(`${DEEP}/Deeper/d2.md`);
		expect(diskPaths()).toContain("Projects/Other/o1.md");
		closeHierarchyPopup();
		openRootDepthMenu();
		choose("Reset");
		await r.paint();
		expect(diskPaths()).toEqual([]);
		expect(r.host().depth).toBeUndefined();
	});
});

describe("E5, delete, reload, rename, and no disk access", () => {
	it("a reload from data.json keeps the setting", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "All levels");
		const saved = JSON.parse(JSON.stringify(r.vm.getViews()));
		const reloaded = new ViewsManager(new App() as never, saved, r.view.id, () => undefined);
		expect(reloaded.getFolderDepth(r.view.id, r.host().id, r.hierarchyId, SUB)).toEqual({ depth: "all", own: true });
		expect(reloaded.getFolderDepth(r.view.id, r.host().id, r.hierarchyId, DEEP)).toEqual({ depth: "all", own: false });
	});

	it("deleting the Folder hierarchy removes its depth entries and its row state", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "All levels");
		r.vm.setDiskRowCollapsed(r.view.id, r.host().id, DEEP, true, r.hierarchyId);
		expect(r.host().rowState).toBeDefined();
		r.vm.deleteHierarchy(r.view.id, r.host().id, r.hierarchyId);
		expect(r.host().depth).toBeUndefined();
		expect(r.host().rowState).toBeUndefined();
		expect(JSON.stringify(r.vm.getViews())).not.toContain(SUB);
	});

	it("a renamed sub-folder keeps its setting", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "All levels");
		r.vm.onVaultRename(SUB, "Projects/Renamed");
		expect(storedDepth()).toEqual({ "Projects/Renamed": "all" });
		expect(r.vm.getFolderDepth(r.view.id, r.host().id, r.hierarchyId, "Projects/Renamed")).toEqual({ depth: "all", own: true });
	});

	it("a missing path keeps its entry as an inert ref", async () => {
		r = makeFolderRig();
		await r.paint();
		await setRowDepth("Sub", "All levels");
		await r.app.vault.delete(r.app.vault.getAbstractFileByPath(SUB)!, true);
		expect(storedDepth()).toEqual({ [SUB]: "all" });
	});

	it("depth set in one view does not reach another view's copy of the row", async () => {
		r = makeFolderRig();
		await r.paint();
		const other = r.vm.createView("Other")!;
		const copy = r.vm.placeUnit(other.id, HOST, null)!;
		const made = r.vm.createSourcedHierarchy(other.id, copy.id, { id: "h-src", name: "Src", type: "folder", folderSource: { ...SRC }, children: [] });
		if (!made.ok) throw new Error(made.message);
		await setRowDepth("Sub", "All levels");
		expect(r.vm.getFolderDepth(other.id, copy.id, made.id, SUB)).toEqual({ depth: "off", own: false });
		expect(r.vm.getNode(other.id, copy.id)!.depth).toBeUndefined();
	});

	it("changing depth never writes to the vault, and nothing is stored until the user changes it", async () => {
		r = makeFolderRig();
		const before = vaultWrites();
		await r.paint();
		openRootDepthMenu();
		expect(r.host().depth).toBeUndefined();
		choose("All levels");
		closeHierarchyPopup();
		await r.paint();
		await setRowDepth("Sub", "Off");
		await setRowDepth("Sub", "One level");
		expect(vaultWrites()).toBe(before);
	});

	it("the vault root as a path is refused for a new Folder hierarchy, and nothing is stored", () => {
		r = makeFolderRig();
		const before = hierarchyListOf(r.host()).length;
		for (const path of ["/", "//", ".", "./", "", "   "]) {
			const res = r.vm.createSourcedHierarchy(r.view.id, r.host().id, { id: `h-${path}`, name: `Root ${path}`, type: "folder", folderSource: { ...SRC, path }, children: [] });
			expect(res.ok).toBe(false);
		}
		expect(hierarchyListOf(r.host()).length).toBe(before);
	});
});

describe("E5: a Folder hierarchy at the module itself, beside its Disk", () => {
	function moduleRig() {
		const app = new App();
		app.vault.seedFolder("Projects");
		app.vault.seedFolder("Projects/Sub");
		app.vault.seedFile("Projects/Sub/s1.md");
		const vm = new ViewsManager(app as never, [], "", () => undefined);
		const view = vm.getViews()[0]!;
		const row = vm.placeUnit(view.id, { kind: "folder", path: "Projects" }, null)!;
		const made = vm.createSourcedHierarchy(view.id, row.id, { id: "h-f", name: "Same path", type: "folder", folderSource: { ...SRC }, children: [] });
		if (!made.ok) throw new Error(made.message);
		return { app, vm, view, row, hid: made.id };
	}

	it("each keeps its own depth, and deleting the Folder hierarchy leaves Disk's", () => {
		const { vm, view, row, hid } = moduleRig();
		expect(vm.setDiskDepth(view.id, row.id, "Projects/Sub", "all")).toBe(true);
		expect(vm.setFolderDepth(view.id, row.id, hid, "Projects/Sub", "off")).toBe(true);
		expect(vm.getDiskDepth(view.id, row.id, "Projects/Sub")).toEqual({ depth: "all", own: true });
		expect(vm.getFolderDepth(view.id, row.id, hid, "Projects/Sub")).toEqual({ depth: "off", own: true });
		vm.deleteHierarchy(view.id, row.id, hid);
		expect(vm.getDiskDepth(view.id, row.id, "Projects/Sub")).toEqual({ depth: "all", own: true });
		expect(vm.getFolderDepth(view.id, row.id, hid, "Projects/Sub")).toEqual({ depth: "off", own: false });
		expect(Object.keys(vm.getNode(view.id, row.id)!.depth ?? {})).toEqual([DISK_HIERARCHY_ID]);
	});

	it("a Disk row state and a Folder row state under the same path do not meet", () => {
		const { vm, view, row, hid } = moduleRig();
		vm.setDiskRowCollapsed(view.id, row.id, "Projects/Sub", true);
		vm.setDiskRowCollapsed(view.id, row.id, "Projects/Sub", false, hid);
		expect(vm.getDiskRowState(view.id, row.id, "Projects/Sub")?.collapsed).toBe(true);
		expect(vm.getDiskRowState(view.id, row.id, "Projects/Sub", hid)?.collapsed).toBeUndefined();
	});
});

describe("All levels is lazy and capped at 500 rows a folder", () => {
	const many = Array.from({ length: 502 }, (_, i) => `Projects/Sub/m${String(i).padStart(3, "0")}.md`);

	it("draws 500, then an 'N more' row that takes no status and cannot be dragged; Show 500 more reveals the rest", async () => {
		r = makeFolderRig({ extraFiles: many });
		await r.paint();
		await setRowDepth("Sub", "All levels");
		// The cut is per folder: 500 direct children of Sub (of 504), and Deep's own rows below Deep.
		expect(diskPaths().filter((p) => p.split("/").length === 3).length).toBe(500);
		const more = r.pane.querySelector<HTMLElement>(".atlas-row-disk-more")!;
		expect(more.textContent).toMatch(/4 more/);
		expect(more.getAttribute("draggable")).not.toBe("true");
		expect(more.querySelector(".atlas-status-dot")).toBeNull();
		more.click();
		expect(r.fake.queueRender).toHaveBeenCalled();
	});
});

describe("F6: Edit cannot point a Folder hierarchy at the vault root either", () => {
	it("setFolderSource with the root as an Inside-Vault path stores nothing", () => {
		r = makeFolderRig();
		for (const path of ["/", "//", ".", "./"]) r.vm.setFolderSource(r.view.id, r.host().id, { ...SRC, path }, r.hierarchyId);
		expect(r.vm.getFolderScopeOf(r.view.id, hierarchyChild())!.source.path).toBe("Projects");
	});
});

function hierarchyChild() {
	return r.host().hierarchies!.flatMap((h) => h.children ?? [])[0]!;
}

describe("G8: depth is keyed by hierarchy id", () => {
	it("two Folder hierarchies on one row, at the same path, hold different depths", () => {
		r = makeFolderRig();
		// The + modal allows one Folder hierarchy per row (PR-10), so the second is put on the row directly: this is the
		// storage-level proof that the key is the hierarchy's id, not the row or the path.
		const second = { id: "h-second", name: "Twin", type: "folder" as const, folderSource: { ...SRC }, children: [] };
		r.host().hierarchies!.push(second as never);
		expect(r.vm.setFolderDepth(r.view.id, r.host().id, r.hierarchyId, SUB, "all")).toBe(true);
		expect(r.vm.setFolderDepth(r.view.id, r.host().id, "h-second", SUB, "off")).toBe(true);
		expect(r.vm.getFolderDepth(r.view.id, r.host().id, r.hierarchyId, SUB)).toEqual({ depth: "all", own: true });
		expect(r.vm.getFolderDepth(r.view.id, r.host().id, "h-second", SUB)).toEqual({ depth: "off", own: true });
		r.vm.deleteHierarchy(r.view.id, r.host().id, "h-second");
		expect(r.vm.getFolderDepth(r.view.id, r.host().id, r.hierarchyId, SUB)).toEqual({ depth: "all", own: true });
	});

	it("a hierarchy that is not a Folder one has no Folder depth to set", () => {
		r = makeFolderRig();
		expect(r.vm.setFolderDepth(r.view.id, r.host().id, "no-such", SUB, "all")).toBe(false);
		expect(r.vm.setFolderDepth(r.view.id, r.host().id, r.hierarchyId, "Elsewhere/x", "all")).toBe(false);
		expect(r.vm.setFolderDepth(r.view.id, r.host().id, r.hierarchyId, ROOT, "off")).toBe(false);
		expect(r.host().depth).toBeUndefined();
	});
});
