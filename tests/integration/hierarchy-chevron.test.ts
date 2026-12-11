import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { ViewsManager } from "../../src/views";
import type { UnitRef, View, ViewNode } from "../../src/types";

/** PR-2 (G6, E19): where a bucket row's chevron sends a click. The real `renderNode` (fake-`this` pattern, as in
 * middle-click-wiring) draws real rows against a real `ViewsManager`; the popup and Module contents openers are
 * spies, so what is asserted is the routing: which of the two a left- or right-click on the chevron reaches. */

type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;

const FILE: UnitRef = { kind: "file", path: "Projects/Boat.md" };
const BLOCK: UnitRef = { kind: "block", path: "_pool/20260101000000-abcd.md", subpath: "^abcd" };
const MODULE: UnitRef = { kind: "folder", path: "FDE Play" };

interface Rig {
	vm: ViewsManager;
	view: View;
	openPopup: ReturnType<typeof vi.fn>;
	openModuleContents: ReturnType<typeof vi.fn>;
	fake: Record<string, unknown>;
}

function rig(): Rig {
	const app = new App();
	const vm = new ViewsManager(app, [], "", () => {});
	const view = vm.getViews()[0];
	const openPopup = vi.fn();
	const openModuleContents = vi.fn();
	const info = { text: "Row", icon: "file", promoted: false, added: false, missing: false };
	const fake: Record<string, unknown> = {
		plugin: { app, settings: { ...DEFAULT_SETTINGS }, unitIndex: undefined, viewsManager: vm, flushSave: vi.fn(async () => {}) },
		selectedBucketNodeIds: new Set<string>(),
		selectedInboxRefKeys: new Set<string>(),
		selectionAnchor: null,
		selectionAnchorScope: null,
		inboxSelectOrder: [],
		isOutsideManagedUnit: vi.fn(() => false),
		resolveOutsideManagedRowInfo: vi.fn(() => info),
		resolveRef: vi.fn(async () => info),
		matchesFilter: vi.fn(() => true),
		renderRowIcon: vi.fn(),
		wireModuleRow: vi.fn(),
		setPlacementTooltip: vi.fn(),
		bucketVisibleOrder: vi.fn(() => []),
		openRef: vi.fn(async () => {}),
		makeDropZone: vi.fn(),
		buildNodeDragPayload: vi.fn(() => ({})),
		handleRowKeydown: vi.fn(),
		showUnitMenu: vi.fn(),
		renderFoldableChildren: proto.renderFoldableChildren, // the real fold: its wrapper and click handler are under test
		computeEffectiveCollapsed: vi.fn(async () => false),
		renderNodeList: vi.fn(async () => {}),
		renderDiskRows: vi.fn(async () => {}), // the Disk rows themselves are covered by disk-hierarchy-explorer.test.ts
		render: vi.fn(async () => {}),
		renderConnectionDots: proto.renderConnectionDots,
		renderSortIndicator: vi.fn(),
		runClickAction: vi.fn(),
		openHierarchyPopupFor: openPopup,
		openModuleContentsModal: openModuleContents,
	};
	fake.handleSelectionClick = vi.fn((...args: unknown[]) => proto.handleSelectionClick.call(fake, ...args));
	return { vm, view, openPopup, openModuleContents, fake };
}

/** Places `ref` at the view root through the manager (so the row is real), then draws it. */
async function draw(r: Rig, ref: UnitRef, shape?: (node: ViewNode) => void): Promise<{ row: HTMLElement; chevron: HTMLElement; node: ViewNode; container: HTMLElement }> {
	const node = r.vm.placeUnit(r.view.id, ref, null)!;
	shape?.(node);
	const container = document.createElement("div");
	document.body.appendChild(container);
	await (proto.renderNode as unknown as (...a: unknown[]) => Promise<void>).call(r.fake, node, container, r.view, 0, []);
	const row = container.querySelector<HTMLElement>(".atlas-row-unit")!;
	return { row, chevron: row.querySelector<HTMLElement>(".atlas-chevron")!, node, container };
}

const rightClick = (el: Element) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const hover = (el: Element, pointerType = "mouse") => {
	const evt = new Event("pointerenter") as Event & { pointerType: string };
	evt.pointerType = pointerType;
	el.dispatchEvent(evt);
};
const touchDown = (el: Element) => {
	const evt = new Event("pointerdown", { bubbles: true }) as Event & { pointerType: string };
	evt.pointerType = "touch";
	el.dispatchEvent(evt);
};
const wrap = (container: HTMLElement) => container.querySelector<HTMLElement>(".atlas-meta-children");
const isDrawn = (chevron: HTMLElement) => chevron.classList.contains("atlas-chevron-hover");

const withChild = (node: ViewNode) => {
	node.hierarchies = [{ id: "h1", name: "Meta", type: "meta", children: [{ id: "c1", type: "unit", ref: { kind: "file", path: "x.md" } }] }];
};
const withBlankHierarchy = (node: ViewNode) => {
	node.hierarchies = [{ id: "h1", name: "Example 1", type: "meta", children: [] }];
	node.shownHierarchyId = "h1";
};

let media: ReturnType<typeof vi.fn>;
beforeEach(() => {
	media = vi.fn(() => ({ matches: false }));
	vi.stubGlobal("matchMedia", media);
	window.matchMedia = media as never;
});
afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

describe.each([
	["a file", FILE],
	["a block", BLOCK],
])("%s with no hierarchy (G6)", (_label, ref) => {
	it("has the chevron slot but draws nothing until the pointer is over the row", async () => {
		const r = rig();
		const { row, chevron } = await draw(r, ref);
		expect(chevron).not.toBeNull();
		expect(isDrawn(chevron)).toBe(false);
		hover(row);
		expect(isDrawn(chevron)).toBe(true);
		row.dispatchEvent(new Event("pointerleave"));
		expect(isDrawn(chevron)).toBe(false);
	});

	it("right-click on the chevron opens the popup, and nothing is stored", async () => {
		const r = rig();
		const { chevron, node } = await draw(r, ref);
		rightClick(chevron);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		expect(r.openPopup).toHaveBeenCalledWith(expect.objectContaining({ id: node.id }), r.view, chevron);
		expect(node.hierarchies).toBeUndefined();
	});

	it("left-click on the chevron opens the popup too", async () => {
		const r = rig();
		const { chevron } = await draw(r, ref);
		chevron.click();
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		expect(r.openModuleContents).not.toHaveBeenCalled();
	});

	it("the right-click is taken at the chevron: the row's own menu does not open", async () => {
		const r = rig();
		const { row, chevron } = await draw(r, ref);
		const rowMenu = vi.fn();
		row.addEventListener("contextmenu", rowMenu);
		rightClick(chevron);
		expect(rowMenu).not.toHaveBeenCalled();
		expect(r.fake.showUnitMenu).not.toHaveBeenCalled();
		rightClick(row.querySelector(".atlas-row-text")!); // elsewhere on the row, the row's own menu still opens
		expect(r.fake.showUnitMenu).toHaveBeenCalledTimes(1);
	});
});

describe("a module with no Meta (G6)", () => {
	it("looks as today: the slot is empty until hover", async () => {
		const r = rig();
		const { row, chevron, container } = await draw(r, MODULE);
		expect(chevron.childElementCount).toBe(0);
		expect(isDrawn(chevron)).toBe(false);
		hover(row);
		expect(isDrawn(chevron)).toBe(true);
		expect(wrap(container)).toBeNull(); // nothing to fold: no children wrapper
	});

	it("right-click opens the popup; left-click opens View module contents instead", async () => {
		const r = rig();
		const { chevron } = await draw(r, MODULE);
		rightClick(chevron);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
		chevron.click();
		expect(r.openModuleContents).toHaveBeenCalledTimes(1);
		expect(r.openModuleContents).toHaveBeenCalledWith("FDE Play");
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});
});

describe("a row that shows a hierarchy keeps its normal chevron (G6)", () => {
	it("a row with something under it: foldable, drawn without hover, left-click is the fold's", async () => {
		const r = rig();
		const { row, chevron, container } = await draw(r, FILE, withChild);
		expect(wrap(container)).not.toBeNull();
		hover(row); // no hover chevron on a row that already has one
		expect(isDrawn(chevron)).toBe(false);
		expect(wrap(container)!.classList.contains("is-collapsed")).toBe(false);
		chevron.click();
		expect(wrap(container)!.classList.contains("is-collapsed")).toBe(true); // left-click folds
		expect(r.openPopup).not.toHaveBeenCalled();
		expect(r.openModuleContents).not.toHaveBeenCalled();
		rightClick(chevron);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("a module showing a hierarchy: left-click folds (never Module contents), right-click opens the popup", async () => {
		const r = rig();
		const { chevron, container } = await draw(r, MODULE, withChild);
		chevron.click();
		expect(wrap(container)!.classList.contains("is-collapsed")).toBe(true);
		expect(r.openModuleContents).not.toHaveBeenCalled();
		rightClick(chevron);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});

	it("a blank hierarchy the user made and shows is a shown hierarchy: normal chevron, foldable", async () => {
		const r = rig();
		const { chevron, container } = await draw(r, FILE, withBlankHierarchy);
		expect(wrap(container)).not.toBeNull();
		chevron.click();
		expect(wrap(container)!.classList.contains("is-collapsed")).toBe(true);
		expect(r.openPopup).not.toHaveBeenCalled();
	});

	it("a module showing Disk is a shown hierarchy: normal chevron even with nothing stored under it", async () => {
		const r = rig();
		const { chevron, container } = await draw(r, MODULE, (node) => void (node.shownHierarchyId = "disk"));
		expect(wrap(container)).not.toBeNull();
		chevron.click();
		expect(wrap(container)!.classList.contains("is-collapsed")).toBe(true);
		expect(r.openModuleContents).not.toHaveBeenCalled();
		expect(r.openPopup).not.toHaveBeenCalled();
	});
});

describe("an Atlas Folder row", () => {
	it("keeps its fold chevron and opens the popup on right-click", async () => {
		const r = rig();
		const folderNode = r.vm.addMetaFolder(r.view.id, null, "Group")!;
		const container = document.createElement("div");
		document.body.appendChild(container);
		await (proto.renderNode as unknown as (...a: unknown[]) => Promise<void>).call(r.fake, folderNode, container, r.view, 0, []);
		const chevron = container.querySelector<HTMLElement>(".atlas-chevron")!;
		expect(container.querySelector(".atlas-meta-children")).not.toBeNull();
		rightClick(chevron);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});
});

describe("touch (E19, G16)", () => {
	it("a touch pointer entering the row draws no hover chevron", async () => {
		const r = rig();
		const { row, chevron } = await draw(r, FILE);
		hover(row, "touch");
		expect(isDrawn(chevron)).toBe(false);
	});

	it("under (hover: none) no hover chevron is drawn", async () => {
		media.mockImplementation((query: string) => ({ matches: query.includes("hover: none") }));
		const r = rig();
		const { row, chevron } = await draw(r, FILE);
		hover(row);
		expect(isDrawn(chevron)).toBe(false);
	});

	it("a touch tap on the slot opens nothing (the tap goes on to the row)", async () => {
		const r = rig();
		const { chevron } = await draw(r, FILE);
		touchDown(chevron);
		chevron.click();
		expect(r.openPopup).not.toHaveBeenCalled();
		expect(r.fake.handleSelectionClick).toHaveBeenCalledTimes(1); // the tap reached the row, as before this PR
		const module_ = await draw(r, MODULE);
		touchDown(module_.chevron);
		module_.chevron.click();
		expect(r.openModuleContents).not.toHaveBeenCalled();
	});

	it("a touch long-press (contextmenu) on the slot is the right-click route: it opens the popup, under (hover: none) as well (G16)", async () => {
		media.mockImplementation((query: string) => ({ matches: query.includes("hover: none") }));
		const r = rig();
		const { chevron } = await draw(r, FILE);
		rightClick(chevron);
		expect(r.openPopup).toHaveBeenCalledTimes(1);
	});
});
