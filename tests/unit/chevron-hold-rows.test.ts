import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AtlasExplorerView } from "../../src/explorer-view";
import { HOLD_CHEVRON_CLASS } from "../../src/hierarchy-chevron";
import { LONG_PRESS_MS } from "../../src/long-press";
import { makeSectionHarness, SectionHarness } from "../explorer-header-fixtures";
import { makeStatusesManager } from "./explorer-view-sort-truncate-helpers";
import { fileRef, folderRef, itemRow, makeModuleRig, ModuleRig } from "./module-contents-fixtures";
import type { View, ViewNode } from "../../src/types";

/** G16 (PR-9): which rows' chevron slots take a touch hold. The real `AtlasExplorerView.render()` draws the real
 * rows (meta row, block, file, module with and without Meta) over a real `ViewsManager` and `UnitIndex`; the Bucket and
 * Inbox headers come from the same render, the truncation row and the Module Contents modal row from their own real
 * draw calls. Only the popup opener (`openHierarchyPopupFor`) is a spy: what is asserted is that a hold reaches it
 * with the row's node, the view and the chevron. */

const FILES = ["FDE Play/Weekly Review.md", "FDE Play/Boat.md", "Project Plan.md", "Loose.md", "_pool/20260101000000-abcd.md"];
const FOLDERS = ["FDE Play", "Empty Module", "_pool"];
/** A free block is a pool file and counts as the 'file' kind. */
const BLOCK = fileRef("_pool/20260101000000-abcd.md");

const downAs = (el: Element, pointerType: string): void => {
	const evt = new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, button: 0 });
	Object.defineProperty(evt, "pointerType", { value: pointerType });
	el.dispatchEvent(evt);
};
const up = (el: Element): void => void el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));

let rig: ModuleRig;
let h: SectionHarness;
let view: View;
let opener: ReturnType<typeof vi.spyOn>;
let nodes: Record<string, ViewNode>;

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
	(rig.plugin.app.vault as unknown as { contents: Map<string, string> }).contents.set(BLOCK.path, "A free block ^abcd\n");
	const vm = rig.views;
	view = vm.getViews()[0];
	nodes = {};
	nodes.module = vm.placeUnit(view.id, folderRef("FDE Play"), null)!;
	nodes.moduleWithMeta = nodes.module;
	nodes.review = vm.placeUnit(view.id, fileRef("FDE Play/Weekly Review.md"), nodes.module.id)!; // a first child: Meta, made lazily
	nodes.emptyModule = vm.placeUnit(view.id, folderRef("Empty Module"), null)!;
	nodes.file = vm.placeUnit(view.id, fileRef("Project Plan.md"), null)!;
	nodes.block = vm.placeUnit(view.id, BLOCK, null)!;
	nodes.metaRow = vm.addMetaFolder(view.id, null, "Plans")!;
	vm.placeUnit(view.id, fileRef("Loose.md"), nodes.metaRow.id);
	h = makeSectionHarness({ real: rig.plugin as unknown as Record<string, unknown> });
	opener = vi.spyOn(AtlasExplorerView.prototype as unknown as Record<string, () => void>, "openHierarchyPopupFor").mockImplementation(() => {});
	await h.render();
});

afterEach(() => {
	h?.teardown();
	vi.restoreAllMocks();
	vi.useRealTimers();
	document.body.replaceChildren();
});

const rowOf = (node: ViewNode): HTMLElement => h.panel().querySelector<HTMLElement>(`.atlas-bucket [data-select-key="${node.id}"]`)!;
const slotOf = (node: ViewNode): HTMLElement => rowOf(node).querySelector<HTMLElement>(":scope > .atlas-chevron")!;

async function hold(el: HTMLElement, pointerType = "touch"): Promise<void> {
	downAs(el, pointerType);
	vi.advanceTimersByTime(LONG_PRESS_MS);
	up(el);
}

describe("G16 each tree row's chevron slot is wired and reaches the popup opener", () => {
	const kinds: Array<[string, string]> = [
		["a meta row (an Atlas Folder)", "metaRow"],
		["a free block with no hierarchy", "block"],
		["a file with no hierarchy", "file"],
		["a module with no hierarchy", "emptyModule"],
		["a module with Meta", "moduleWithMeta"],
	];

	it.each(kinds)("%s: a touch hold calls the opener once with the row's node, the view and the chevron", async (_label, key) => {
		const node = nodes[key];
		const slot = slotOf(node);
		expect(slot, "the row is drawn").toBeTruthy();
		expect(slot.classList.contains(HOLD_CHEVRON_CLASS)).toBe(true);
		await hold(slot);
		expect(opener).toHaveBeenCalledTimes(1);
		const [calledNode, calledView, anchor] = opener.mock.calls[0] as unknown as [ViewNode, View, HTMLElement];
		expect(calledNode.id).toBe(node.id);
		expect(calledView.id).toBe(view.id);
		expect(anchor).toBe(slot);
	});

	it.each(kinds)("%s: a pen hold does the same, and a mouse hold does nothing", async (_label, key) => {
		const slot = slotOf(nodes[key]);
		await hold(slot, "mouse");
		expect(opener).not.toHaveBeenCalled();
		await hold(slot, "pen");
		expect(opener).toHaveBeenCalledTimes(1);
	});

	it("the hold and the right-click reach the opener with identical arguments", async () => {
		const slot = slotOf(nodes.file);
		slot.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		await hold(slot);
		expect(opener).toHaveBeenCalledTimes(2);
		expect(opener.mock.calls[0]).toEqual(opener.mock.calls[1]);
	});

	it("a block or a file with no hierarchy has an empty slot (nothing drawn) and still opens the popup on hold", async () => {
		for (const key of ["block", "file"]) {
			const slot = slotOf(nodes[key]);
			expect(slot.childElementCount).toBe(0);
			await hold(slot);
		}
		expect(opener).toHaveBeenCalledTimes(2);
	});

	it("a hold on a module row outside the chevron slot opens Module Contents' hold, never the popup", async () => {
		const row = rowOf(nodes.emptyModule);
		const text = row.querySelector<HTMLElement>(".atlas-row-text")!;
		const open = vi.spyOn(AtlasExplorerView.prototype as unknown as Record<string, () => void>, "openModuleContentsModal").mockImplementation(() => {});
		downAs(text, "touch");
		vi.advanceTimersByTime(LONG_PRESS_MS);
		up(text);
		expect(open).toHaveBeenCalledTimes(1);
		expect(opener).not.toHaveBeenCalled();
	});

	it("a hold on a row with a status dot or connection dot: only the slot counts, never the dot", async () => {
		const row = rowOf(nodes.file);
		const dot = row.querySelector<HTMLElement>(".atlas-icon")!;
		await hold(dot);
		expect(opener).not.toHaveBeenCalled();
		await hold(slotOf(nodes.file));
		expect(opener).toHaveBeenCalledTimes(1);
	});

	it("a child row inside an open ancestor behaves the same", async () => {
		const child = nodes.review;
		const slot = h.panel().querySelector<HTMLElement>(`[data-select-key="${child.id}"] > .atlas-chevron`);
		expect(slot).toBeTruthy();
		await hold(slot!);
		expect(opener).toHaveBeenCalledTimes(1);
		expect((opener.mock.calls[0] as unknown as [ViewNode])[0].id).toBe(child.id);
	});
});

describe("G16 only tree rows get the behaviour", () => {
	it("the Bucket and Inbox header chevrons are not wired, and a hold on them opens no popup", async () => {
		for (const chevron of [h.bucketChevron(), h.inboxChevron()]) {
			expect(chevron.classList.contains(HOLD_CHEVRON_CLASS)).toBe(false);
			await hold(chevron);
		}
		expect(opener).not.toHaveBeenCalled();
	});

	it("a header chevron's tap still folds the section", async () => {
		const wrap = h.bucketWrap();
		const before = wrap.classList.contains("is-collapsed");
		downAs(h.bucketChevron(), "touch");
		vi.advanceTimersByTime(100);
		up(h.bucketChevron());
		h.bucketChevron().click();
		expect(wrap.classList.contains("is-collapsed")).toBe(!before);
	});

	it("the truncation row's chevron (atlas-truncation-row) is not wired", async () => {
		const container = document.body.createDiv();
		const stub = { plugin: rig.plugin, expandedTruncationGroups: new Set<string>(), render: vi.fn(async () => {}) } as Record<string, unknown>;
		(AtlasExplorerView.prototype as unknown as Record<string, (...a: unknown[]) => void>).renderTruncationGroupHeader.call(
			stub, container, view, "k", { id: "s1", label: "Done", color: "#00ff00" }, {}, 3, 0, false
		);
		const slot = container.querySelector<HTMLElement>(".atlas-truncation-row > .atlas-chevron")!;
		expect(slot.classList.contains(HOLD_CHEVRON_CLASS)).toBe(false);
		await hold(slot);
		expect(opener).not.toHaveBeenCalled();
		// ...and the row keeps its present behaviour: a click expands the group.
		container.querySelector<HTMLElement>(".atlas-truncation-row")!.click();
		expect((stub.expandedTruncationGroups as Set<string>).has("k")).toBe(true);
	});

	it("a Module Contents modal row's chevron is not wired", async () => {
		const modal = rig.openModal("FDE Play");
		const row = itemRow(modal, "Boat.md");
		const slot = row.querySelector<HTMLElement>(":scope > .atlas-chevron")!;
		expect(slot.classList.contains(HOLD_CHEVRON_CLASS)).toBe(false);
		await hold(slot);
		expect(opener).not.toHaveBeenCalled();
		modal.close();
	});
});

describe("G16 the hold changes no stored state and draws nothing", () => {
	it("a hold leaves the saved views identical", async () => {
		const before = JSON.stringify(rig.views.getViews());
		for (const key of ["metaRow", "block", "file", "emptyModule", "moduleWithMeta"]) await hold(slotOf(nodes[key]));
		expect(JSON.stringify(rig.views.getViews())).toBe(before);
	});

	it("no pill or extra indicator is drawn on any row by the wiring", () => {
		expect(h.panel().querySelectorAll(".atlas-pill, .atlas-row-pill").length).toBe(0);
	});
});
