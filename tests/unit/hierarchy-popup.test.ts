import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Menu } from "obsidian";
import { closeHierarchyPopup, isHierarchyPopupOpen, openHierarchyPopup } from "../../src/hierarchy-popup";
import type { HierarchyPopupOptions } from "../../src/hierarchy-popup";
import type { HierarchyEntry } from "../../src/hierarchies";

/** PR-2: the hierarchy popup's DOM. Real events on the real document; the right-click menu is the obsidian mock's
 * `Menu`, whose `showAtMouseEvent` is spied so the test can read the entries it was given and click them. */

const DISK: HierarchyEntry = { id: "disk", name: "Disk", type: "disk", shown: false, locked: true };
const META: HierarchyEntry = { id: "m", name: "Meta", type: "meta", shown: true, locked: false };
const EX2: HierarchyEntry = { id: "e2", name: "Example 2", type: "meta", shown: false, locked: false };

let anchor: HTMLElement;
let menus: Menu[];

beforeEach(() => {
	vi.useFakeTimers();
	anchor = document.body.createDiv({ cls: "atlas-chevron" });
	menus = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
	});
});

afterEach(() => {
	closeHierarchyPopup();
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

function open(entries: HierarchyEntry[], over: Partial<HierarchyPopupOptions> = {}): HierarchyPopupOptions {
	const opts: HierarchyPopupOptions = {
		anchor,
		getEntries: () => entries,
		onSwitch: vi.fn(),
		onCreate: vi.fn(async () => false),
		validateRename: vi.fn(() => ({ valid: true as const })),
		onRename: vi.fn(),
		onDelete: vi.fn(),
		canDelete: (entry) => entry.type === "meta",
		...over,
	};
	openHierarchyPopup(opts);
	vi.advanceTimersByTime(1); // the document listeners arm a tick after opening
	return opts;
}

const popups = (): NodeListOf<HTMLElement> => document.querySelectorAll<HTMLElement>(".atlas-hierarchy-popup");
const entryEls = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(".atlas-hierarchy-entry"));
const labels = (): string[] => entryEls().map((el) => el.querySelector(".atlas-hierarchy-label")!.textContent ?? "");
const rightClick = (el: Element): void => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const entryEl = (name: string): HTMLElement => entryEls().find((el) => el.querySelector(".atlas-hierarchy-label")?.textContent === name)!;
const press = (target: Element | Document, key: string): void => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

describe("entries (G5, GP1)", () => {
	it("lists Disk, Meta, then the rest in the order given, with a + button", () => {
		open([DISK, META, EX2]);
		expect(labels()).toEqual(["Disk", "Meta", "Example 2"]);
		expect(document.querySelector(".atlas-hierarchy-add")).not.toBeNull();
	});

	it("marks the shown hierarchy and shows a lock on Disk only", () => {
		open([DISK, META, EX2]);
		expect(entryEl("Meta").classList.contains("is-active")).toBe(true);
		expect(entryEl("Disk").classList.contains("is-active")).toBe(false);
		expect(entryEl("Disk").querySelector(".atlas-hierarchy-lock")).not.toBeNull();
		expect(entryEl("Meta").querySelector(".atlas-hierarchy-lock")).toBeNull();
	});

	it("a block or file's popup is just its hierarchies and + (no Disk)", () => {
		open([META]);
		expect(labels()).toEqual(["Meta"]);
		expect(document.querySelector(".atlas-hierarchy-add")).not.toBeNull();
	});

	it("a row with no hierarchy and no Disk is just +", () => {
		open([]);
		expect(entryEls()).toHaveLength(0);
		expect(document.querySelector(".atlas-hierarchy-add")).not.toBeNull();
	});

	it("shows no status, sort or other setting (F12): only entries and +", () => {
		open([DISK, META]);
		const popup = popups()[0];
		expect(popup.querySelectorAll("input, select, button")).toHaveLength(0);
		expect(Array.from(popup.children).every((el) => el.classList.contains("atlas-hierarchy-entry") || el.classList.contains("atlas-hierarchy-add"))).toBe(true);
	});
});

describe("Disk's menu (GP3)", () => {
	it("a right-click on Disk opens nothing: no Rename, no Delete, no Edit", () => {
		open([DISK, META]);
		rightClick(entryEl("Disk"));
		expect(menus).toHaveLength(0);
	});

	it("a right-click on a Meta offers Rename and Delete, and nothing else", () => {
		open([DISK, META]);
		rightClick(entryEl("Meta"));
		expect(menus).toHaveLength(1);
		expect(menus[0].titles()).toEqual(["Rename", "Delete"]);
	});

	it("an entry that canDelete refuses has Rename only", () => {
		open([DISK, META], { canDelete: () => false });
		rightClick(entryEl("Meta"));
		expect(menus[0].titles()).toEqual(["Rename"]);
	});
});

describe("switching (G5)", () => {
	it("picking an entry switches to it and closes the popup", () => {
		const opts = open([DISK, META, EX2]);
		entryEl("Example 2").click();
		expect(opts.onSwitch).toHaveBeenCalledWith("e2");
		expect(popups()).toHaveLength(0);
		expect(isHierarchyPopupOpen()).toBe(false);
	});

	it("picking Disk switches to it", () => {
		const opts = open([DISK, META]);
		entryEl("Disk").click();
		expect(opts.onSwitch).toHaveBeenCalledWith("disk");
	});
});

describe("closing", () => {
	it("Escape closes it", () => {
		open([DISK, META]);
		press(document.body, "Escape");
		expect(popups()).toHaveLength(0);
	});

	it("a click outside closes it; a click inside does not", () => {
		open([DISK, META]);
		document.querySelector(".atlas-hierarchy-popup")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		expect(popups()).toHaveLength(1);
		document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		expect(popups()).toHaveLength(0);
	});

	it("a click in the right-click menu an entry opened is not an outside click", () => {
		open([DISK, META]);
		const menuEl = document.body.createDiv({ cls: "menu" });
		menuEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
		expect(popups()).toHaveLength(1);
	});

	it("a second open (a second right-click on a chevron) leaves one popup", () => {
		open([DISK, META]);
		open([DISK, META, EX2]);
		expect(popups()).toHaveLength(1);
		expect(labels()).toEqual(["Disk", "Meta", "Example 2"]);
	});

	it("closing removes the document listeners (an old Escape does nothing to a later popup's state)", () => {
		open([META]);
		closeHierarchyPopup();
		const add = vi.spyOn(document, "addEventListener");
		const remove = vi.spyOn(document, "removeEventListener");
		open([META]);
		closeHierarchyPopup();
		expect(add.mock.calls.length).toBe(remove.mock.calls.length);
	});

	it("a popup closed before its listeners armed never arms them", () => {
		openHierarchyPopup({ anchor, getEntries: () => [META], onSwitch: vi.fn(), onCreate: vi.fn(async () => false), validateRename: () => ({ valid: true }), onRename: vi.fn(), onDelete: vi.fn(), canDelete: () => true });
		const add = vi.spyOn(document, "addEventListener");
		closeHierarchyPopup();
		vi.advanceTimersByTime(1);
		expect(add).not.toHaveBeenCalled();
	});
});

describe("inline rename (G2, GP2)", () => {
	function startRename(entries: HierarchyEntry[], over: Partial<HierarchyPopupOptions> = {}): { opts: HierarchyPopupOptions; input: HTMLInputElement } {
		const opts = open(entries, over);
		rightClick(entryEl("Meta"));
		menus[0].items.find((item) => item.title === "Rename")!.clickHandler!();
		return { opts, input: document.querySelector<HTMLInputElement>("input.atlas-hierarchy-rename")! };
	}

	it("Rename puts an input holding the current name where the label was", () => {
		const { input } = startRename([DISK, META]);
		expect(input.value).toBe("Meta");
		expect(entryEls().map((el) => el.querySelector(".atlas-hierarchy-label")?.textContent ?? null)).toEqual(["Disk", null]); // the label is replaced by the input
		expect(input.closest(".atlas-hierarchy-entry")?.getAttribute("data-hierarchy-id")).toBe("m");
	});

	it("Enter with a valid name renames, and the popup stays open", () => {
		const entries = [DISK, { ...META }];
		const { opts, input } = startRename(entries, {
			onRename: vi.fn((id: string, name: string) => void (entries[1] = { ...META, name })),
		});
		input.value = "Example 1";
		input.dispatchEvent(new Event("input"));
		press(input, "Enter");
		expect(opts.onRename).toHaveBeenCalledWith("m", "Example 1");
		expect(labels()).toEqual(["Disk", "Example 1"]);
		expect(popups()).toHaveLength(1);
	});

	it("a refused name shows the rule's message, marks the box, and Enter renames nothing", () => {
		const { opts, input } = startRename([DISK, META], {
			validateRename: vi.fn(() => ({ valid: false as const, message: "This item already has a hierarchy called 'Example 2'" })),
		});
		input.value = "Example 2";
		input.dispatchEvent(new Event("input"));
		const message = document.querySelector(".atlas-hierarchy-rename-message")!;
		expect(message.textContent).toContain("already has a hierarchy");
		expect(message.classList.contains("atlas-hidden")).toBe(false);
		expect(input.classList.contains("atlas-name-invalid")).toBe(true);
		press(input, "Enter");
		expect(opts.onRename).not.toHaveBeenCalled();
		expect(document.querySelector("input.atlas-hierarchy-rename")).not.toBeNull();
	});

	it("Escape cancels the rename and keeps the old name, and the popup stays open", () => {
		const { opts, input } = startRename([DISK, META]);
		input.value = "Something else";
		press(input, "Escape");
		expect(opts.onRename).not.toHaveBeenCalled();
		expect(labels()).toEqual(["Disk", "Meta"]);
		expect(document.querySelector("input.atlas-hierarchy-rename")).toBeNull();
		expect(popups()).toHaveLength(1);
	});

	it("a second Escape (no rename open) closes the popup", () => {
		const { input } = startRename([DISK, META]);
		press(input, "Escape");
		press(document.body, "Escape");
		expect(popups()).toHaveLength(0);
	});

	it("Delete on the entry's menu closes the popup and asks to delete that hierarchy", () => {
		const opts = open([DISK, META]);
		rightClick(entryEl("Meta"));
		menus[0].items.find((item) => item.title === "Delete")!.clickHandler!();
		expect(opts.onDelete).toHaveBeenCalledWith("m");
		expect(popups()).toHaveLength(0);
	});
});

describe("+ (G1, GP4)", () => {
	it("closes the popup, runs create, and comes back showing the new hierarchy", async () => {
		const entries = [DISK, META];
		const onCreate = vi.fn(async () => {
			entries.push(EX2);
			return true;
		});
		open(entries, { onCreate });
		document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
		expect(popups()).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1);
		expect(onCreate).toHaveBeenCalledTimes(1);
		expect(popups()).toHaveLength(1);
		expect(labels()).toEqual(["Disk", "Meta", "Example 2"]);
	});

	it("a cancelled or refused create leaves the popup closed", async () => {
		open([DISK, META], { onCreate: vi.fn(async () => false) });
		document.querySelector<HTMLElement>(".atlas-hierarchy-add")!.click();
		await vi.advanceTimersByTimeAsync(1);
		expect(popups()).toHaveLength(0);
	});
});
