import { afterEach, describe, expect, it, vi } from "vitest";
import { AtlasExplorerView } from "../../src/explorer-view";
import { clickMenuItem, fileRef, itemRow, makeModuleRig, rightClick } from "./module-contents-fixtures";
import type { ModuleRig } from "./module-contents-fixtures";

// PR-4 (G21) of "Hierarchies per item": the Show hidden control at the top of Module Contents. Driven through
// the real modal, the real AtlasPlugin methods (`isShowHiddenInModule`, `setShowHiddenInModule`) and the real
// UnitIndex hide record; the modal is opened by the real `openModuleContentsModal` / `ModuleContentsModalForDrag`.

afterEach(() => {
	document.body.innerHTML = "";
	vi.restoreAllMocks();
});

const FILES = ["Mod/a.md", "Mod/b.md", "Mod/sub/c.md", "Mod/_drafts/d.md", "Mod/_drafts/e.md", "Other/x.md"];
const FOLDERS = ["Mod", "Mod/sub", "Mod/_drafts", "Other"];
type Modal = ReturnType<ModuleRig["openModal"]>;

const control = (modal: Modal) => modal.contentEl.querySelector<HTMLButtonElement>(".atlas-module-show-hidden")!;
const names = (modal: Modal) => Array.from(modal.contentEl.querySelectorAll(".atlas-row-internal:not(.atlas-module-modal-root) .atlas-row-text")).map((el) => el.textContent ?? "").sort();
const emptyText = (modal: Modal) => modal.contentEl.querySelector(".atlas-module-modal-empty")?.textContent ?? null;

/** Opens the modal the way the long-press / menu path does (`openModuleContentsModal`) or the way the
 * hover-during-drag dwell does (`openModuleContentsModalForDrag`), through the real explorer methods. */
const OPEN_PATHS: { name: string; open: (rig: ModuleRig, folder: string) => Modal }[] = [
	{ name: "menu / long-press path", open: (rig, folder) => rig.openModal(folder) },
	{
		name: "hover-during-drag dwell path",
		open: (rig, folder) => {
			const proto = AtlasExplorerView.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
			Object.assign(rig.explorer, { dragPayload: { kind: "inbox", refs: [fileRef("Other/x.md")] }, singleDragRef: proto.singleDragRef.bind(rig.explorer), handleAddToModule: vi.fn() });
			proto.openModuleContentsModalForDrag.call(rig.explorer, folder);
			return (rig.explorer.trackModuleModal as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as Modal;
		},
	},
];

describe.each(OPEN_PATHS)("G21 Show hidden, opened by the $name", ({ open }) => {
	it("the control is at the top of the modal, before the tree, reads Show hidden, and is off by default", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		const modal = open(rig, "Mod");
		expect(control(modal).textContent).toBe("Show hidden");
		expect(control(modal).getAttribute("aria-pressed")).toBe("false");
		const children = Array.from(modal.contentEl.children);
		expect(children[0].contains(control(modal))).toBe(true);
		expect(children[0].compareDocumentPosition(modal.contentEl.querySelector(".atlas-module-modal-tree")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(names(modal)).not.toContain("a.md");
	});

	it("the control is a plain button in the modal, never a menu entry", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const modal = open(rig, "Mod");
		expect(control(modal).tagName).toBe("BUTTON");
		for (const name of ["a.md", "sub"]) {
			const titles = rightClick(itemRow(modal, name)).titles();
			expect(titles.filter((t) => /hidden/i.test(t)), name).toEqual([]);
		}
	});

	it("clicking it brings hidden rows back dimmed, in place, with Unhide on their menu, and the label flips; the same modal stays open", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md", "Mod/_drafts"] });
		const modal = open(rig, "Mod");
		expect(names(modal)).toEqual(["b.md", "c.md", "sub"]);

		control(modal).click();
		expect(document.body.contains(modal.containerEl)).toBe(true);
		expect(control(modal).textContent).toBe("Hide hidden");
		expect(control(modal).getAttribute("aria-pressed")).toBe("true");
		expect(names(modal)).toEqual(["_drafts", "a.md", "b.md", "c.md", "d.md", "e.md", "sub"]);
		expect(itemRow(modal, "a.md").classList.contains("atlas-module-item-hidden")).toBe(true);
		expect(itemRow(modal, "_drafts").classList.contains("atlas-module-item-hidden")).toBe(true);
		expect(itemRow(modal, "b.md").classList.contains("atlas-module-item-hidden")).toBe(false);
		expect(itemRow(modal, "d.md").closest(".atlas-module-hidden-branch")).not.toBeNull(); // dimmed with its hidden folder
		expect(rightClick(itemRow(modal, "a.md")).titles()).toContain("Unhide");
		expect(rightClick(itemRow(modal, "a.md")).titles()).not.toContain("Hide");
		expect(rightClick(itemRow(modal, "b.md")).titles()).toContain("Hide");

		control(modal).click();
		expect(control(modal).textContent).toBe("Show hidden");
		expect(names(modal)).toEqual(["b.md", "c.md", "sub"]);
		expect(document.body.contains(modal.containerEl)).toBe(true);
	});

	it("the choice is kept for the next opening, and the hidden list is untouched by it", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		const first = open(rig, "Mod");
		control(first).click();
		first.close();
		const second = open(rig, "Mod");
		expect(control(second).textContent).toBe("Hide hidden");
		expect(names(second)).toContain("a.md");
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/a.md"] });
	});

	it("one module's choice does not affect another's", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"], Other: ["Other/x.md"] });
		control(open(rig, "Mod")).click();
		const other = open(rig, "Other");
		expect(control(other).textContent).toBe("Show hidden");
		expect(names(other)).not.toContain("x.md");
		expect(rig.plugin.isShowHiddenInModule("v1", "Mod")).toBe(true);
		expect(rig.plugin.isShowHiddenInModule("v1", "Other")).toBe(false);
	});

	it("two views opening the same module keep separate choices", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		const second = rig.views.createView("Second");
		expect(second).not.toBeNull();
		control(open(rig, "Mod")).click(); // on, in v1
		expect(rig.plugin.isShowHiddenInModule("v1", "Mod")).toBe(true);

		rig.views.setActiveViewId(second!.id);
		const inV2 = open(rig, "Mod");
		expect(control(inV2).textContent).toBe("Show hidden");
		expect(names(inV2)).not.toContain("a.md");
		control(inV2).click(); // on, in v2 as well
		expect(rig.plugin.isShowHiddenInModule(second!.id, "Mod")).toBe(true);
		control(inV2).click(); // off in v2 only
		expect(rig.plugin.isShowHiddenInModule(second!.id, "Mod")).toBe(false);

		rig.views.setActiveViewId("v1");
		expect(control(open(rig, "Mod")).textContent).toBe("Hide hidden");
	});

	it("a hide made while Show hidden is off removes the row live, with no reopen; with it on the row stays, dimmed", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		const modal = open(rig, "Mod");
		clickMenuItem(rightClick(itemRow(modal, "a.md")), "Hide");
		expect(names(modal)).not.toContain("a.md");

		control(modal).click();
		clickMenuItem(rightClick(itemRow(modal, "b.md")), "Hide");
		expect(itemRow(modal, "b.md").classList.contains("atlas-module-item-hidden")).toBe(true);
		expect(names(modal)).toContain("b.md");
	});

	it("a hidden row is absent from the filter box's match list, and a shown-hidden one is matchable", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		const modal = open(rig, "Mod");
		modal.setFilterText("a.md");
		expect(modal.contentEl.querySelectorAll(".atlas-row-filter-match")).toHaveLength(0);

		control(modal).click();
		expect(Array.from(modal.contentEl.querySelectorAll(".atlas-row-filter-match")).map((el) => el.querySelector(".atlas-row-text")?.textContent)).toEqual(["a.md"]);
		control(modal).click();
		expect(modal.contentEl.querySelectorAll(".atlas-row-filter-match")).toHaveLength(0);
	});
});

describe("G21 the empty states", () => {
	it("every row hidden and Show hidden off: a clear state that points at the toggle, not a blank modal", () => {
		const rig = makeModuleRig(["Mod/a.md", "Mod/b.md"], ["Mod"], { Mod: ["Mod/a.md", "Mod/b.md"] });
		const modal = rig.openModal("Mod");
		expect(modal.contentEl.querySelectorAll(".atlas-row-internal")).toHaveLength(0);
		expect(emptyText(modal)).toContain("Show hidden");
		expect(emptyText(modal)).not.toBe("This module is empty.");

		control(modal).click();
		expect(emptyText(modal)).toBeNull();
		expect(names(modal)).toEqual(["a.md", "b.md"]);
	});

	it("hiding the last visible row switches the modal to that state at once", () => {
		const rig = makeModuleRig(["Mod/a.md"], ["Mod"]);
		const modal = rig.openModal("Mod");
		expect(emptyText(modal)).toBeNull();
		clickMenuItem(rightClick(itemRow(modal, "a.md")), "Hide");
		expect(emptyText(modal)).toContain("Show hidden");
	});

	it("a module with no children at all keeps 'This module is empty.'", () => {
		const rig = makeModuleRig([], ["Mod"]);
		expect(emptyText(rig.openModal("Mod"))).toBe("This module is empty.");
	});

	it("a module with some rows hidden and some visible shows no empty state", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		expect(emptyText(rig.openModal("Mod"))).toBeNull();
	});
});

describe("G21 the modal keeps its scroll position when it rebuilds", () => {
	it("Show hidden, Hide and the notice's Unhide each leave modalEl.scrollTop where it was, even when emptying the body resets it", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/sub"] });
		const modal = rig.openModal("Mod/sub");
		let scroll = 0;
		Object.defineProperty(modal.modalEl, "scrollTop", { get: () => scroll, set: (v: number) => void (scroll = v), configurable: true });
		// What the browser's scroll anchoring does on a real rebuild: emptying the content resets the scroll.
		const realEmpty = (HTMLElement.prototype as unknown as { empty: () => void }).empty;
		vi.spyOn(HTMLElement.prototype as unknown as { empty: () => void }, "empty").mockImplementation(function (this: HTMLElement) {
			realEmpty.call(this);
			scroll = 0;
		});

		scroll = 120;
		control(modal).click();
		expect(scroll).toBe(120);

		scroll = 80;
		clickMenuItem(rightClick(itemRow(modal, "c.md")), "Hide");
		expect(scroll).toBe(80);

		scroll = 40;
		modal.contentEl.querySelector<HTMLElement>(".atlas-module-hidden-unhide")!.click();
		expect(scroll).toBe(40);
	});
});

describe("G21 the stored choice, as the plugin keeps it", () => {
	it("setShowHiddenInModule writes one debounced save per change, and none when the value is already that", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		rig.plugin.setShowHiddenInModule("v1", "Mod", false);
		expect(rig.persistDebounced).not.toHaveBeenCalled();
		rig.plugin.setShowHiddenInModule("v1", "Mod", true);
		rig.plugin.setShowHiddenInModule("v1", "Mod", true);
		expect(rig.persistDebounced).toHaveBeenCalledTimes(1);
		rig.plugin.setShowHiddenInModule("v1", "Mod", false);
		expect(rig.persistDebounced).toHaveBeenCalledTimes(2);
		expect(rig.plugin.isShowHiddenInModule("v1", "Mod")).toBe(false);
	});

	it("a stale key for a view or module that no longer exists is ignored by every other lookup and does not throw", () => {
		const rig = makeModuleRig(FILES, FOLDERS);
		rig.plugin.setShowHiddenInModule("gone-view", "Mod", true);
		rig.plugin.setShowHiddenInModule("v1", "Deleted/Module", true);
		expect(rig.plugin.isShowHiddenInModule("v1", "Mod")).toBe(false);
		expect(() => rig.openModal("Mod")).not.toThrow();
		expect(control(rig.openModal("Mod")).textContent).toBe("Show hidden");
	});

	it("turning it on or off changes plugin data only: no vault call, no view change, hide list unchanged", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		const calls = [...rig.app.vault.calls];
		const views = JSON.stringify(rig.views.getViews());
		const modal = rig.openModal("Mod");
		control(modal).click();
		control(modal).click();
		expect(rig.app.vault.calls).toEqual(calls);
		expect(JSON.stringify(rig.views.getViews())).toBe(views);
		expect(rig.index.getHiddenModuleItems()).toEqual({ Mod: ["Mod/a.md"] });
	});
});

describe("G21 / G20 hidden rows and dragging", () => {
	it("a hidden row is not rendered, so it cannot be dragged; a shown-hidden row is still draggable", () => {
		const rig = makeModuleRig(FILES, FOLDERS, { Mod: ["Mod/a.md"] });
		const modal = rig.openModal("Mod");
		const draggable = (m: Modal) => Array.from(m.contentEl.querySelectorAll('.atlas-row-internal[draggable="true"]')).map((el) => el.querySelector(".atlas-row-text")?.textContent);
		expect(draggable(modal)).not.toContain("a.md");

		control(modal).click();
		expect(draggable(modal)).toContain("a.md");
	});
});
