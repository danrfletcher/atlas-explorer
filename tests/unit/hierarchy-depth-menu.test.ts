import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, Menu } from "obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { ViewsManager } from "../../src/views";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import type { UnitRef, View, ViewNode } from "../../src/types";

/** PR-7 (G7, G18, GP3): which entries each right-click shows, through the real `openHierarchyPopupFor`, the real popup
 * and a real `ViewsManager`, with the Menu mock recording the right-click menu. The folder-row side of the same menu
 * (Off, Reset) is walked against real rows in tests/integration/disk-depth-explorer.test.ts. */

type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;
const MODULE: UnitRef = { kind: "folder", path: "FDE Play" };

let vm: ViewsManager;
let view: View;
let node: ViewNode;
let fake: Record<string, unknown>;
let menus: Menu[];
let saves: number;

beforeEach(() => {
	const app = new App();
	saves = 0;
	vm = new ViewsManager(app, [], "", () => void saves++);
	view = vm.getViews()[0]!;
	node = vm.placeUnit(view.id, MODULE, null)!;
	fake = {
		plugin: {
			app,
			viewsManager: vm,
			flushSave: vi.fn(async () => {}),
			forgetDeviceLocalSourceState: vi.fn(),
			isShowHiddenInModule: () => false,
			setShowHiddenInModule: vi.fn(),
		},
		queueRender: vi.fn(),
	};
	menus = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
		return this;
	});
});

afterEach(() => {
	closeHierarchyPopup();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

function openFor(target: ViewNode): void {
	const anchor = document.body.createDiv({ cls: "atlas-chevron" });
	(proto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(fake, target, view, anchor);
}
const entry = (name: string): HTMLElement =>
	Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry")).find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
const rightClick = (el: Element): void => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const titles = (): string[] => menus.at(-1)!.items.map((i) => i.title);
const checked = (): string[] => menus.at(-1)!.items.filter((i) => i.checked).map((i) => i.title);
const pick = (title: string): void => menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();

describe("GP3 — the module's Disk entry", () => {
	it("offers One level (current) and All levels, never Off or Reset, then Show hidden; no Rename, Delete or Edit", () => {
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Disk"));
		expect(menus).toHaveLength(1);
		expect(titles()).toEqual(["One level", "All levels", "Show hidden"]);
		expect(checked()).toEqual(["One level"]);
		expect(titles().some((t) => /rename|delete|edit|off|reset/i.test(t))).toBe(false);
	});

	it("marks All levels once chosen, and the choice is stored under the module's own path only", () => {
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Disk"));
		pick("All levels");
		expect(saves).toBeGreaterThan(0);
		expect(vm.getNode(view.id, node.id)!.depth).toEqual({ [DISK_HIERARCHY_ID]: { "FDE Play": "all" } });
		closeHierarchyPopup();
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Disk"));
		expect(checked()).toEqual(["All levels"]);
		expect(titles()).not.toContain("Reset"); // the module's own entry never offers Reset
	});

	it("choosing One level, the default, stores that explicit choice for the module's own path once, and choosing it again changes nothing", () => {
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Disk"));
		pick("One level");
		expect(vm.getNode(view.id, node.id)!.depth).toEqual({ [DISK_HIERARCHY_ID]: { "FDE Play": "one" } });
		const before = saves;
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Disk"));
		pick("One level");
		expect(saves).toBe(before);
	});

	it("choosing a depth closes the popup", () => {
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Disk"));
		pick("All levels");
		expect(document.querySelector(".atlas-hierarchy-popup")).toBeNull();
	});

	it("still offers the depth choices, then Hide hidden, while hidden items are shown", () => {
		(fake.plugin as { isShowHiddenInModule: () => boolean }).isShowHiddenInModule = () => true;
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Disk"));
		expect(titles()).toEqual(["One level", "All levels", "Hide hidden"]);
	});

	it("keeps the New hierarchy button on a module's popup", () => {
		openFor(vm.getNode(view.id, node.id)!);
		expect(document.querySelector(".atlas-hierarchy-add")).not.toBeNull();
	});
});

describe("G7 / F1 — no depth entry anywhere else", () => {
	it("a user-made hierarchy's right-click has no depth entries (that is PR-12)", () => {
		const created = vm.createHierarchy(view.id, node.id, "Mine", "meta");
		expect(created.ok).toBe(true);
		openFor(vm.getNode(view.id, node.id)!);
		rightClick(entry("Mine"));
		expect(titles().some((t) => /level|off|reset/i.test(t))).toBe(false);
	});

	it("the popup's own left-click on Disk adds no menu", () => {
		openFor(vm.getNode(view.id, node.id)!);
		entry("Disk").click();
		expect(menus).toHaveLength(0);
	});
});
