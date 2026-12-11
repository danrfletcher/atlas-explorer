import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, Menu, Notice } from "obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { ViewsManager } from "../../src/views";
import { childrenOf } from "../../src/hierarchies";
import type { UnitRef, View, ViewNode } from "../../src/types";
import { modals } from "../helpers";

/** PR-2 (G1, G2, G4, G5; GP2, GP4, GP5): the real `openHierarchyPopupFor` (popup + name dialog + confirm modal +
 * `ViewsManager`) end to end, with real clicks and typing. Only the right-click `Menu` is recorded. */

type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;

const MODULE: UnitRef = { kind: "folder", path: "FDE Play" };
const file = (path: string): UnitRef => ({ kind: "file", path });

let app: App;
let vm: ViewsManager;
let view: View;
let node: ViewNode;
let flushSave: ReturnType<typeof vi.fn>;
let fake: Record<string, unknown>;
let menus: Menu[];
let shownHidden: Set<string>;

beforeEach(() => {
	vi.useFakeTimers();
	app = new App();
	vm = new ViewsManager(app, [], "", () => {});
	view = vm.getViews()[0];
	node = vm.placeUnit(view.id, MODULE, null)!;
	vm.placeUnit(view.id, file("FDE Play/Weekly Review.md"), node.id);
	vm.placeUnit(view.id, file("FDE Play/Boat.md"), node.id);
	flushSave = vi.fn(async () => {});
	shownHidden = new Set();
	fake = {
		plugin: {
			app,
			viewsManager: vm,
			flushSave,
			forgetDeviceLocalSourceState: vi.fn(),
			isShowHiddenInModule: (viewId: string, path: string) => shownHidden.has(`${viewId}|${path}`),
			setShowHiddenInModule: (viewId: string, path: string, on: boolean) => void (on ? shownHidden.add(`${viewId}|${path}`) : shownHidden.delete(`${viewId}|${path}`)),
		},
		queueRender: vi.fn(),
		openHierarchyModals: [],
		openHierarchyModal: proto.openHierarchyModal,
		createHierarchyFromModal: proto.createHierarchyFromModal,
		saveHierarchyFromModal: proto.saveHierarchyFromModal,
	};
	menus = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
	});
	Notice.reset();
});

afterEach(async () => {
	closeHierarchyPopup();
	for (const close of Array.from(document.querySelectorAll<HTMLElement>(".modal-close-button"))) close.click(); // release the one-dialog guard
	await vi.advanceTimersByTimeAsync(5);
	vi.useRealTimers();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

async function openPopup(): Promise<HTMLElement> {
	const anchor = document.body.createDiv({ cls: "atlas-chevron" });
	(proto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(fake, vm.getNode(view.id, node.id), view, anchor);
	await vi.advanceTimersByTimeAsync(1);
	return anchor;
}
const entryEls = () => Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry"));
const labels = () => entryEls().map((el) => el.querySelector(".atlas-hierarchy-label")?.textContent ?? "");
const entry = (name: string) => entryEls().find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
const shownName = () => vm.getHierarchyEntries(view.id, node.id).find((e) => e.shown)?.name;
const clickMenuItem = (title: string) => menus.at(-1)!.items.find((i) => i.title === title)!.clickHandler!();
const confirmButton = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".modal button")).find((b) => b.textContent === label)!;
const rightClick = (el: Element) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));

describe("GP1: the popup for FDE Play", () => {
	it("lists Disk, Meta and a + button", async () => {
		await openPopup();
		expect(labels()).toEqual(["Disk", "Meta"]);
		expect(document.querySelector(".atlas-hierarchy-add")).not.toBeNull();
	});
});

describe("GP2: rename Meta to Example 1", () => {
	it("types it, Enter, and the entry reads Example 1 and the change is saved", async () => {
		await openPopup();
		rightClick(entry("Meta"));
		clickMenuItem("Rename");
		const input = document.querySelector<HTMLInputElement>("input.atlas-hierarchy-rename")!;
		input.value = "Example 1";
		input.dispatchEvent(new Event("input"));
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		expect(labels()).toEqual(["Disk", "Example 1"]);
		expect(flushSave).toHaveBeenCalled();
		expect(vm.getNode(view.id, node.id)!.hierarchies![0].name).toBe("Example 1");
	});

	it("renaming to the other hierarchy's name in another case is refused with the message, nothing changes", async () => {
		vm.createHierarchy(view.id, node.id, "Example 2", "meta");
		await openPopup();
		rightClick(entry("Meta"));
		clickMenuItem("Rename");
		const input = document.querySelector<HTMLInputElement>("input.atlas-hierarchy-rename")!;
		input.value = "EXAMPLE 2";
		input.dispatchEvent(new Event("input"));
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		expect(document.querySelector(".atlas-hierarchy-rename-message")!.textContent).toContain("already has a hierarchy");
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk", "Meta", "Example 2"]);
	});
});

describe("GP4/GP5: + opens one modal with a name and a type", () => {
	const nameBox = () => document.querySelector<HTMLInputElement>("input.atlas-hierarchy-modal-name")!;
	const typeBox = () => document.querySelector<HTMLSelectElement>(".modal select")!;
	const modalButton = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>(".modal .setting-item-control button")).find((b) => b.textContent === label)!;
	const modalMessage = () => document.querySelector<HTMLElement>(".atlas-hierarchy-modal-message")!;
	const typeName = (value: string) => {
		nameBox().value = value;
		nameBox().dispatchEvent(new Event("input", { bubbles: true }));
	};

	async function clickPlus(): Promise<void> {
		await openPopup();
		document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
		await vi.advanceTimersByTimeAsync(1);
	}

	it("the modal has the name box and a type dropdown that starts on Meta and lists Meta, API, Folder, Markdown table, CSV", async () => {
		await clickPlus();
		expect(modals()).toHaveLength(1);
		expect(Array.from(typeBox().options).map((o) => [o.value, o.textContent])).toEqual([
			["meta", "Meta"],
			["api", "API"],
			["folder", "Folder"],
			["markdown-table", "Markdown table"],
			["csv", "CSV"],
		]);
		expect(typeBox().value).toBe("meta");
		expect(nameBox()).toBeTruthy();
		expect(modals()[0].querySelectorAll("input")).toHaveLength(1); // Meta shows the name only
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(0); // the popup waits behind the modal
	});

	it("a taken name is refused with the message when Create is pressed, and the modal stays open with what was typed (case-insensitive)", async () => {
		await clickPlus();
		typeName("meta");
		modalButton("Create").click();
		await vi.advanceTimersByTimeAsync(1);
		expect(modalMessage().textContent).toContain("already has a hierarchy");
		expect(modalMessage().classList.contains("atlas-hidden")).toBe(false);
		expect(modals()).toHaveLength(1);
		expect(nameBox().value).toBe("meta");
		typeName("");
		modalButton("Create").click();
		await vi.advanceTimersByTimeAsync(1);
		expect(modalMessage().textContent).toBe("Enter a name");
		typeName("disk");
		modalButton("Create").click();
		await vi.advanceTimersByTimeAsync(1);
		expect(modalMessage().textContent).toContain("reserved");
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk", "Meta"]);
	});

	it("Create makes a blank hierarchy and the popup comes back listing it; picking it shows an empty row", async () => {
		await clickPlus();
		typeName("Example 2");
		modalButton("Create").click();
		await vi.advanceTimersByTimeAsync(5);
		expect(modals()).toHaveLength(0);
		expect(labels()).toEqual(["Disk", "Meta", "Example 2"]);
		expect(shownName()).toBe("Meta");
		expect(flushSave).toHaveBeenCalled();

		entry("Example 2").click(); // GP5
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(0);
		expect(shownName()).toBe("Example 2");
		expect(childrenOf(vm.getNode(view.id, node.id)!)).toEqual([]);
	});

	it("Escape in the modal creates nothing and leaves the popup closed", async () => {
		await clickPlus();
		typeName("Example 2");
		modals()[0].querySelector<HTMLElement>(".modal-close-button")!.click();
		await vi.advanceTimersByTimeAsync(5);
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk", "Meta"]);
		expect(document.querySelectorAll(".atlas-hierarchy-popup")).toHaveLength(0);
	});
});

describe("GP7: switching back", () => {
	it("picking Meta again shows Weekly Review and Boat", async () => {
		vm.createHierarchy(view.id, node.id, "Example 2", "meta");
		vm.switchHierarchy(view.id, node.id, vm.getHierarchyEntries(view.id, node.id).find((e) => e.name === "Example 2")!.id);
		vm.placeUnit(view.id, file("Project Plan.md"), node.id);
		await openPopup();
		entry("Meta").click();
		expect(childrenOf(vm.getNode(view.id, node.id)!).map((c) => c.ref?.path)).toEqual(["FDE Play/Weekly Review.md", "FDE Play/Boat.md"]);
		expect(vm.isPlaced(view.id, file("Project Plan.md"))).toBe(true);
	});
});

describe("G4: delete", () => {
	async function chooseDelete(name: string): Promise<void> {
		await openPopup();
		rightClick(entry(name));
		clickMenuItem("Delete");
	}

	it("a non-empty Meta confirms first, naming how many items go back to the inbox", async () => {
		await chooseDelete("Meta");
		expect(modals()).toHaveLength(1);
		expect(modals()[0].textContent).toContain("2 items go back to the inbox");
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk", "Meta"]); // not yet
		confirmButton("Delete").click();
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk"]);
		expect(vm.isPlaced(view.id, file("FDE Play/Boat.md"))).toBe(false);
		expect(flushSave).toHaveBeenCalled();
	});

	it("Cancel keeps the hierarchy and its items", async () => {
		await chooseDelete("Meta");
		confirmButton("Cancel").click();
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk", "Meta"]);
		expect(vm.isPlaced(view.id, file("FDE Play/Boat.md"))).toBe(true);
	});

	it("says 'item' for one", async () => {
		vm.createHierarchy(view.id, node.id, "Example 2", "meta");
		vm.switchHierarchy(view.id, node.id, vm.getHierarchyEntries(view.id, node.id).find((e) => e.name === "Example 2")!.id);
		vm.placeUnit(view.id, file("Project Plan.md"), node.id);
		await chooseDelete("Example 2");
		expect(modals()[0].textContent).toContain("1 item goes back to the inbox");
	});

	it("an empty hierarchy is deleted without a confirmation", async () => {
		vm.createHierarchy(view.id, node.id, "Example 2", "meta");
		await chooseDelete("Example 2");
		expect(modals()).toHaveLength(0);
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk", "Meta"]);
	});

	// PR-6 (G21): Disk's right-click never has Rename or Delete. PR-7 (G7, GP3) puts the depth choices (One level, All
	// levels) before PR-6's Show hidden / Hide hidden, which is unchanged and still last.
	it("Disk has no delete or rename: its right-click offers the depth choices then Show hidden, and picking it switches it on for this module and view", async () => {
		await openPopup();
		rightClick(entry("Disk"));
		expect(menus).toHaveLength(1);
		expect(menus[0].items.map((i) => i.title)).toEqual(["One level", "All levels", "Show hidden"]);
		clickMenuItem("Show hidden");
		expect(shownHidden.has(`${view.id}|FDE Play`)).toBe(true);
		expect(fake.queueRender).toHaveBeenCalled();
		expect(vm.getHierarchyEntries(view.id, node.id).map((e) => e.name)).toEqual(["Disk", "Meta"]);
	});

	it("with Show hidden on, Disk's right-click offers Hide hidden", async () => {
		shownHidden.add(`${view.id}|FDE Play`);
		await openPopup();
		rightClick(entry("Disk"));
		expect(menus[0].items.map((i) => i.title)).toEqual(["One level", "All levels", "Hide hidden"]);
		clickMenuItem("Hide hidden");
		expect(shownHidden.size).toBe(0);
	});
});

describe("E15: opening the popup alone stores nothing", () => {
	it("on a row with no hierarchy", async () => {
		const plain = vm.placeUnit(view.id, file("Notes/Plain.md"), null)!;
		const saves = vi.fn();
		vm.onChange(saves);
		const anchor = document.body.createDiv({ cls: "atlas-chevron" });
		(proto.openHierarchyPopupFor as unknown as (...a: unknown[]) => void).call(fake, plain, view, anchor);
		await vi.advanceTimersByTimeAsync(1);
		expect(labels()).toEqual([]);
		closeHierarchyPopup();
		expect(vm.getNode(view.id, plain.id)!.hierarchies).toBeUndefined();
		expect(saves).not.toHaveBeenCalled();
	});
});
