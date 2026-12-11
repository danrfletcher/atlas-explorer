import type { App } from "obsidian";
import { App as MockApp, Menu, MenuItem } from "../../tests/mocks/obsidian";
import { describe, expect, it, vi } from "vitest";
import { AtlasExplorerView } from "../../src/explorer-view";
import { ViewsManager } from "../../src/views";
import { ApiSourceConfig, UnitRef, View, ViewNode } from "../../src/types";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { callRenderNodeList, makeFakeExplorer, makeStatusesManager } from "../unit/explorer-view-sort-truncate-helpers";

/** PR-1 R3: G15's own tests (`tests/unit/folder-source-delete-edge-cases.test.ts`) call
 * `removeUnitsFromView` directly on a fake host — they never go through the three entry points the
 * spec names, so nothing would catch one of those call sites falling out of sync with
 * `removeUnitsFromView` (e.g. a future edit wiring the menu item, the Delete key or the inbox drop
 * to some other method instead). These tests call the real entry points: `showUnitMenu`'s "Remove
 * from view" item, `handleRowKeydown`'s Delete branch (single and multi-selection), and
 * `handleDrop`'s inbox-area case. */

const confirms = vi.hoisted(() => [] as Array<{ message: string; onConfirm: () => void }>);
vi.mock("../../src/modals", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../../src/modals")>();
	class RecordingConfirm {
		constructor(_app: unknown, public message: string, _label: string, public onConfirm: () => void) {}
		open(): void {
			confirms.push({ message: this.message, onConfirm: this.onConfirm });
		}
	}
	return { ...actual, ConfirmModal: RecordingConfirm };
});

type ExplorerHelpers = {
	showUnitMenu(evt: MouseEvent, ref: UnitRef, view: View, node: ViewNode, displayName: string): void;
	handleRowKeydown(evt: KeyboardEvent, node: ViewNode, view: View): void;
	handleDrop(target: { kind: "node"; nodeId: string; viewId: string } | { kind: "bucket-root"; viewId: string } | { kind: "inbox-area"; viewId: string }): void;
	removeUnitsFromView(viewId: string, units: ViewNode[], after?: () => void): void;
	holdsLiveDataSource(node: ViewNode): boolean;
	forgetDeviceLocalSourceState(nodeId: string): void;
	findNodeAnywhere(nodes: ViewNode[], nodeId: string): { node: ViewNode } | null;
	isOutsideManagedUnit(view: View, node: ViewNode): boolean;
	isOutsideManagedNodeId(viewId: string, nodeId: string): boolean;
	buildNodeDragPayload(nodeId: string, viewId: string): unknown;
	renderNode(...args: unknown[]): Promise<void>;
};
const explorer = AtlasExplorerView.prototype as unknown as ExplorerHelpers;

function apiSource(): ApiSourceConfig {
	return { url: "https://api.example.com/items", method: "GET", mapping: { idField: "id", labelField: "name" }, mode: "merge", refreshOnViewLoad: false };
}

function harness() {
	confirms.length = 0;
	const app = new MockApp();
	for (const p of ["A.md", "B.md", "C.md"]) app.vault.seedFile(p);
	const vm = new ViewsManager(app as unknown as App, [], "", () => {});
	const viewId = vm.getViews()[0].id;
	const apiHeadersStore = { delete: vi.fn() };
	const folderSourcePathStore = { delete: vi.fn() };
	const plugin = {
		app,
		viewsManager: vm,
		apiHeadersStore,
		folderSourcePathStore,
		unitIndex: { getUnits: () => [] },
		forgetDeviceLocalSourceState(nodeId: string): void {
			apiHeadersStore.delete(nodeId);
			folderSourcePathStore.delete(nodeId);
		},
	};
	const fake = {
		plugin,
		dragPayload: null as unknown,
		selectedBucketNodeIds: new Set<string>(),
		selectedInboxRefKeys: new Set<string>(),
		selectionAnchor: null as string | null,
		selectionAnchorScope: null as "bucket" | "inbox" | null,
		holdsLiveDataSource: explorer.holdsLiveDataSource,
		forgetDeviceLocalSourceState: explorer.forgetDeviceLocalSourceState,
		removeUnitsFromView: explorer.removeUnitsFromView,
		showUnitMenu: explorer.showUnitMenu,
		showMetaFolderMenu: (explorer as unknown as Record<string, unknown>).showMetaFolderMenu,
		handleRowKeydown: explorer.handleRowKeydown,
		handleDrop: explorer.handleDrop,
		findNodeAnywhere: explorer.findNodeAnywhere,
		isOutsideManagedNodeId: explorer.isOutsideManagedNodeId,
		buildNodeDragPayload: explorer.buildNodeDragPayload,
		isOutsideManagedUnit: vi.fn(() => false),
		openRef: vi.fn(),
		revealInNativeExplorer: vi.fn(),
		openModuleContentsModal: vi.fn(),
		copyLink: vi.fn(),
		duplicateFolder: vi.fn(),
		placeInViewFlow: vi.fn(),
		openStatusesModal: vi.fn(),
		openApiSourceModal: vi.fn(),
		refreshApiSource: vi.fn(),
		refreshFolderSource: vi.fn(),
		refreshCsvSource: vi.fn(),
		refreshMarkdownTableSource: vi.fn(),
		openSwapPicker: vi.fn(),
		openSwapForFolder: vi.fn(),
		render: vi.fn(),
		queueRender: vi.fn(),
	};
	const place = (path: string, sourced: boolean): ViewNode => {
		vm.placeUnit(viewId, { kind: "file", path }, null);
		const node = vm.getViews()[0].root.find((n) => n.ref?.kind === "file" && n.ref.path === path)!;
		if (sourced) vm.setApiSource(viewId, node.id, apiSource());
		return vm.getNode(viewId, node.id)!;
	};
	return { vm, viewId, fake: fake as unknown as ExplorerHelpers & typeof fake, apiHeadersStore, folderSourcePathStore, place };
}

function buildUnitMenu(fake: ExplorerHelpers, evt: MouseEvent, ref: UnitRef, view: View, node: ViewNode, displayName: string): Menu {
	let built: Menu | undefined;
	const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	});
	fake.showUnitMenu(evt, ref, view, node, displayName);
	show.mockRestore();
	return built!;
}

describe("PR-1 R3: the real menu entry point — showUnitMenu's 'Remove from view'", () => {
	it("a sourced unit's menu item opens the same confirm, and Confirm removes it and clears both stores", () => {
		const { vm, viewId, fake, apiHeadersStore, folderSourcePathStore, place } = harness();
		const unit = place("A.md", true);
		const view = vm.getViews()[0];

		const menu = buildUnitMenu(fake, {} as MouseEvent, unit.ref!, view, unit, "A.md");
		menu.items.find((i) => i.title === "Remove from view")!.clickHandler!();
		expect(confirms).toHaveLength(1);

		confirms[0].onConfirm();
		expect(vm.getNode(viewId, unit.id)).toBeNull();
		expect(apiHeadersStore.delete).toHaveBeenCalledWith(unit.id);
		expect(folderSourcePathStore.delete).toHaveBeenCalledWith(unit.id);
	});

	it("an unsourced unit's menu item removes it immediately, with no confirm", () => {
		const { vm, viewId, fake, place } = harness();
		const unit = place("A.md", false);
		const view = vm.getViews()[0];

		const menu = buildUnitMenu(fake, {} as MouseEvent, unit.ref!, view, unit, "A.md");
		menu.items.find((i) => i.title === "Remove from view")!.clickHandler!();
		expect(confirms).toHaveLength(0);
		expect(vm.getNode(viewId, unit.id)).toBeNull();
	});
});

describe("PR-1 R3: the real keyboard entry point — handleRowKeydown's Delete branch", () => {
	function deleteEvent(): KeyboardEvent {
		return { key: "Delete", preventDefault: vi.fn() } as unknown as KeyboardEvent;
	}

	it("Delete on a single sourced unit confirms, and Confirm removes it and clears both stores", () => {
		const { vm, viewId, fake, apiHeadersStore, folderSourcePathStore, place } = harness();
		const unit = place("A.md", true);
		const view = vm.getViews()[0];

		fake.handleRowKeydown(deleteEvent(), unit, view);
		expect(confirms).toHaveLength(1);

		confirms[0].onConfirm();
		expect(vm.getNode(viewId, unit.id)).toBeNull();
		expect(apiHeadersStore.delete).toHaveBeenCalledWith(unit.id);
		expect(folderSourcePathStore.delete).toHaveBeenCalledWith(unit.id);
	});

	it("Delete across a multi-selection removes every selected unit, sourced or not", () => {
		const { vm, viewId, fake, place } = harness();
		const a = place("A.md", true);
		const b = place("B.md", false);
		const view = vm.getViews()[0];
		fake.selectedBucketNodeIds = new Set([a.id, b.id]);

		fake.handleRowKeydown(deleteEvent(), a, view);
		expect(confirms).toHaveLength(1);
		confirms[0].onConfirm();

		expect(vm.getNode(viewId, a.id)).toBeNull();
		expect(vm.getNode(viewId, b.id)).toBeNull();
	});
});

describe("PR-1 R3: the real drag-and-drop entry point — handleDrop's inbox-area case", () => {
	it("dropping a sourced unit on the inbox area confirms, and Confirm removes it and clears both stores", () => {
		const { vm, viewId, fake, apiHeadersStore, folderSourcePathStore, place } = harness();
		const unit = place("A.md", true);
		fake.dragPayload = fake.buildNodeDragPayload(unit.id, viewId);

		fake.handleDrop({ kind: "inbox-area", viewId });
		expect(confirms).toHaveLength(1);

		confirms[0].onConfirm();
		expect(vm.getNode(viewId, unit.id)).toBeNull();
		expect(apiHeadersStore.delete).toHaveBeenCalledWith(unit.id);
		expect(folderSourcePathStore.delete).toHaveBeenCalledWith(unit.id);
	});

	it("dropping an unsourced unit on the inbox area removes it immediately, with no confirm", () => {
		const { vm, viewId, fake, place } = harness();
		const unit = place("A.md", false);
		fake.dragPayload = fake.buildNodeDragPayload(unit.id, viewId);

		fake.handleDrop({ kind: "inbox-area", viewId });
		expect(confirms).toHaveLength(0);
		expect(vm.getNode(viewId, unit.id)).toBeNull();
	});
});

/** PR-3 of "Hierarchies per item": the same entry points on a Folder that has several hierarchies. One shared rule,
 * one confirmation; the device-local state of every sourced hierarchy goes only after Confirm. */
describe("PR-3: the entry points on a row with several hierarchies", () => {
	const unitRow = (id: string, path: string): ViewNode => ({ id, type: "unit", ref: { kind: "file", path }, children: [] }) as ViewNode;

	/** A Folder showing Meta (A.md), with "Example 2" (B.md) and a hidden API hierarchy that holds a source. */
	function multi() {
		const h = harness();
		const folder = {
			id: "folder",
			type: "meta",
			label: "Trip",
			shownHierarchyId: "h-meta",
			hierarchies: [
				{ id: "h-meta", name: "Meta", type: "meta", children: [unitRow("a", "A.md")] },
				{ id: "h-ex", name: "Example 2", type: "meta", children: [unitRow("b", "B.md")] },
				{ id: "h-api", name: "API", type: "api", children: [], apiSource: apiSource() },
			],
		} as unknown as ViewNode;
		h.vm.getViews()[0].root.push(folder);
		return { ...h, folder };
	}

	function folderMenu(fake: ExplorerHelpers, folder: ViewNode, view: View): Menu {
		let built: Menu | undefined;
		const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			built = this;
		});
		(fake as unknown as { showMetaFolderMenu(evt: MouseEvent, node: ViewNode, view: View): void }).showMetaFolderMenu({} as MouseEvent, folder, view);
		show.mockRestore();
		return built!;
	}

	it("Remove from view asks once, names what goes to the inbox, and clears the hidden source's state only after Confirm", () => {
		const { vm, viewId, fake, apiHeadersStore, folderSourcePathStore, folder } = multi();
		fake.removeUnitsFromView(viewId, [folder]);
		expect(confirms).toHaveLength(1);
		expect(confirms[0].message).toContain("1 item goes to the inbox (\"Example 2\")");
		expect(confirms[0].message).toContain("Nothing on disk changes.");
		// Nothing has happened yet.
		expect(vm.getNode(viewId, "folder")).not.toBeNull();
		expect(apiHeadersStore.delete).not.toHaveBeenCalled();

		confirms[0].onConfirm();
		expect(vm.getNode(viewId, "folder")).toBeNull();
		expect(vm.getViews()[0].root.map((n) => n.id)).toEqual(["a"]);
		expect(vm.isPlaced(viewId, { kind: "file", path: "B.md" })).toBe(false);
		expect(apiHeadersStore.delete).toHaveBeenCalledWith("folder");
		expect(folderSourcePathStore.delete).toHaveBeenCalledWith("folder");
	});

	it("a cancelled confirmation changes nothing and clears nothing", () => {
		const { vm, viewId, fake, apiHeadersStore, folder } = multi();
		fake.removeUnitsFromView(viewId, [folder]);
		expect(confirms).toHaveLength(1);
		// Closing the modal without Confirm never calls onConfirm.
		expect(vm.getViews()[0].root.map((n) => n.id)).toEqual(["folder"]);
		expect(vm.getNode(viewId, "b")).not.toBeNull();
		expect(apiHeadersStore.delete).not.toHaveBeenCalled();
	});

	it("Delete folder uses the same rule and message, and clears the same state after Confirm", () => {
		const { vm, viewId, fake, apiHeadersStore, folderSourcePathStore, folder } = multi();
		const menu = folderMenu(fake, folder, vm.getViews()[0]);
		menu.items.find((i) => i.title === "Delete folder")!.clickHandler!();
		expect(confirms).toHaveLength(1);
		expect(confirms[0].message).toContain("Delete \"Trip\"?");
		expect(confirms[0].message).toContain("1 item goes to the inbox (\"Example 2\")");

		confirms[0].onConfirm();
		expect(vm.getViews()[0].root.map((n) => n.id)).toEqual(["a"]);
		expect(apiHeadersStore.delete).toHaveBeenCalledWith("folder");
		expect(folderSourcePathStore.delete).toHaveBeenCalledWith("folder");
	});

	it("Delete folder on a plain Folder keeps its own wording and lifts, with no state to clear", () => {
		const { vm, viewId, fake, apiHeadersStore } = harness();
		const folder = { id: "plain", type: "meta", label: "Plain", children: [unitRow("p1", "A.md")] } as unknown as ViewNode;
		vm.getViews()[0].root.push(folder);
		const menu = folderMenu(fake, folder, vm.getViews()[0]);
		menu.items.find((i) => i.title === "Delete folder")!.clickHandler!();
		expect(confirms[0].message).toBe("Delete \"Plain\"? Its contents move up one level — nothing on disk changes.");
		confirms[0].onConfirm();
		expect(vm.getViews()[0].root.map((n) => n.id)).toEqual(["p1"]);
		expect(apiHeadersStore.delete).not.toHaveBeenCalled();
		expect(viewId).toBeTruthy();
	});

	it("the Delete key on a multi-selection of units asks once for the whole batch, and a unit's other hierarchies go to the inbox", () => {
		const { vm, viewId, fake, place } = multi();
		const withHierarchies = place("A.md", false);
		Object.assign(withHierarchies, {
			shownHierarchyId: "u-meta",
			hierarchies: [
				{ id: "u-meta", name: "Meta", type: "meta", children: [unitRow("c1", "C.md")] },
				{ id: "u-ex", name: "Example 2", type: "meta", children: [unitRow("c2", "B2.md")] },
			],
		});
		const other = place("B.md", false);
		fake.selectedBucketNodeIds = new Set([withHierarchies.id, other.id]);
		fake.handleRowKeydown({ key: "Delete", preventDefault: vi.fn() } as unknown as KeyboardEvent, withHierarchies, vm.getViews()[0]);
		expect(confirms).toHaveLength(1);
		expect(confirms[0].message).toContain("Remove 2 items from this view?");
		expect(confirms[0].message).toContain("1 item goes to the inbox (\"Example 2\")");
		confirms[0].onConfirm();
		expect(vm.getNode(viewId, withHierarchies.id)).toBeNull();
		expect(vm.getNode(viewId, other.id)).toBeNull();
		expect(vm.getNode(viewId, "c1")).not.toBeNull();
		expect(vm.getNode(viewId, "c2")).toBeNull();
	});
});

/** PR-3 (T4/T5): the remaining entry points, on a unit row that has several hierarchies — the single-row Delete
 * key, a single-node drop on the inbox area, and a missing row's own Remove button. Each must open exactly one
 * confirmation, name what goes to the inbox through the one shared rule, change nothing before Confirm, and clear
 * the hidden source's device-local state only after it. */
describe("PR-3: the single-row, inbox-drop and missing-row entry points on a unit with several hierarchies", () => {
	const row = (id: string, path: string): ViewNode => ({ id, type: "unit", ref: { kind: "file", path }, children: [] }) as ViewNode;

	/** A unit "A.md" showing Meta (C.md), with "Example 2" (B2.md) and a hidden API hierarchy that holds a source. */
	function multiUnit() {
		const h = harness();
		const unit = h.place("A.md", false);
		Object.assign(unit, {
			shownHierarchyId: "u-meta",
			hierarchies: [
				{ id: "u-meta", name: "Meta", type: "meta", children: [row("c1", "C.md")] },
				{ id: "u-ex", name: "Example 2", type: "meta", children: [row("c2", "B2.md")] },
				{ id: "u-api", name: "API", type: "api", children: [], apiSource: apiSource() },
			],
		});
		return { ...h, unit, view: h.vm.getViews()[0] };
	}

	/** The one outcome every entry point must reach: one confirm, nothing yet changed, then the one rule on Confirm. */
	function expectAskedOnceThenRemoved(h: ReturnType<typeof multiUnit>): void {
		const { vm, viewId, unit, apiHeadersStore, folderSourcePathStore } = h;
		expect(confirms).toHaveLength(1);
		expect(confirms[0].message).toContain("1 item goes to the inbox (\"Example 2\")");
		expect(confirms[0].message).toContain("Nothing on disk changes.");
		expect(vm.getNode(viewId, unit.id)).not.toBeNull();
		expect(vm.getNode(viewId, "c2")).not.toBeNull();
		expect(apiHeadersStore.delete).not.toHaveBeenCalled();
		expect(folderSourcePathStore.delete).not.toHaveBeenCalled();

		confirms[0].onConfirm();
		expect(vm.getNode(viewId, unit.id)).toBeNull();
		// The shown Meta hierarchy's item lifts into the removed row's slot; the other hierarchy's item is unplaced.
		expect(vm.getViews()[0].root.map((n) => n.id)).toEqual(["c1"]);
		expect(vm.getNode(viewId, "c2")).toBeNull();
		expect(apiHeadersStore.delete).toHaveBeenCalledWith(unit.id);
		expect(folderSourcePathStore.delete).toHaveBeenCalledWith(unit.id);
	}

	it("the Delete key on a single row asks once and applies the one rule on Confirm", () => {
		const h = multiUnit();
		h.fake.handleRowKeydown({ key: "Delete", preventDefault: vi.fn() } as unknown as KeyboardEvent, h.unit, h.view);
		expectAskedOnceThenRemoved(h);
	});

	it("the Delete key on a single row, cancelled, changes nothing and clears nothing", () => {
		const h = multiUnit();
		h.fake.handleRowKeydown({ key: "Delete", preventDefault: vi.fn() } as unknown as KeyboardEvent, h.unit, h.view);
		expect(confirms).toHaveLength(1);
		expect(h.vm.getNode(h.viewId, h.unit.id)).not.toBeNull();
		expect(h.vm.getNode(h.viewId, "c2")).not.toBeNull();
		expect(h.apiHeadersStore.delete).not.toHaveBeenCalled();
	});

	it("dropping the row on the inbox area asks once and applies the one rule on Confirm", () => {
		const h = multiUnit();
		h.fake.dragPayload = h.fake.buildNodeDragPayload(h.unit.id, h.viewId);
		h.fake.handleDrop({ kind: "inbox-area", viewId: h.viewId });
		expectAskedOnceThenRemoved(h);
	});

	it("dropping the row on the inbox area, cancelled, changes nothing and clears nothing", () => {
		const h = multiUnit();
		h.fake.dragPayload = h.fake.buildNodeDragPayload(h.unit.id, h.viewId);
		h.fake.handleDrop({ kind: "inbox-area", viewId: h.viewId });
		expect(confirms).toHaveLength(1);
		expect(h.vm.getNode(h.viewId, h.unit.id)).not.toBeNull();
		expect(h.vm.getNode(h.viewId, "c2")).not.toBeNull();
		expect(h.apiHeadersStore.delete).not.toHaveBeenCalled();
	});

	/** Renders the row through the real `renderNode`, with its ref resolving as missing, and returns its Remove button. */
	async function missingRowRemoveButton(h: ReturnType<typeof multiUnit>): Promise<HTMLElement> {
		const sm = makeStatusesManager();
		const fake = makeFakeExplorer(sm, {
			plugin: { ...h.fake.plugin, statusesManager: sm, settings: DEFAULT_SETTINGS } as never,
			renderNode: explorer.renderNode as never,
			resolveRef: vi.fn(async (ref: UnitRef) => ({ text: (ref as { path: string }).path, missing: true, promoted: false, added: false })),
			isOutsideManagedUnit: vi.fn(() => false),
		});
		Object.assign(fake, {
			selectedBucketNodeIds: new Set<string>(),
			removeUnitsFromView: explorer.removeUnitsFromView,
			holdsLiveDataSource: explorer.holdsLiveDataSource,
			forgetDeviceLocalSourceState: explorer.forgetDeviceLocalSourceState,
			computeEffectiveCollapsed: vi.fn(async () => true),
			renderFoldableChildren: vi.fn(async () => {}),
			setPlacementTooltip: vi.fn(),
			wireModuleRow: vi.fn(),
			handleSelectionClick: vi.fn(() => false),
			bucketVisibleOrder: vi.fn(() => []),
			openRef: vi.fn(),
			makeDropZone: vi.fn(),
			handleRowKeydown: vi.fn(),
			buildNodeDragPayload: vi.fn(),
		});
		const container = document.createElement("div");
		await callRenderNodeList(fake, [h.unit], container, h.view, 0, [], undefined);
		const button = container.querySelector<HTMLElement>(`[data-select-key="${h.unit.id}"] .atlas-row-action`);
		expect(button).not.toBeNull();
		return button!;
	}

	it("a missing row's Remove button asks once and applies the one rule on Confirm", async () => {
		const h = multiUnit();
		(await missingRowRemoveButton(h)).click();
		expectAskedOnceThenRemoved(h);
	});

	it("a missing row's Remove button, cancelled, changes nothing and clears nothing", async () => {
		const h = multiUnit();
		(await missingRowRemoveButton(h)).click();
		expect(confirms).toHaveLength(1);
		expect(h.vm.getNode(h.viewId, h.unit.id)).not.toBeNull();
		expect(h.vm.getNode(h.viewId, "c2")).not.toBeNull();
		expect(h.apiHeadersStore.delete).not.toHaveBeenCalled();
	});
});
