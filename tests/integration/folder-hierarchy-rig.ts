import { Menu } from "obsidian";
import { vi } from "vitest";
import AtlasPlugin from "../../src/main";
import { App } from "../mocks/obsidian";
import { AtlasExplorerView } from "../../src/explorer-view";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { UnitIndex } from "../../src/unit-index";
import { ViewsManager } from "../../src/views";
import { closeHierarchyPopup } from "../../src/hierarchy-popup";
import { childrenOf } from "../../src/hierarchies";
import type { FolderSourceConfig, View, ViewNode } from "../../src/types";
import { makeStatusesManager } from "../unit/explorer-view-sort-truncate-helpers";
import { seedRoot } from "../helpers";

/** PR-12 (G8, E5): the rig of the Folder-hierarchy depth tests. The real `ViewsManager` over an in-memory vault, the real
 * unit-row renderer (`renderNode`) and Disk's row renderer (`renderDiskRows`) that a Folder hierarchy's sub-folder rows
 * share, and the real hierarchy popup; only the right-click `Menu` is recorded. A Folder hierarchy "Src" points at
 * `Projects` (or at an Outside-Vault folder) on the row `Notes/Boat ideas.md`, and its refresh makes the managed rows.
 * Not a `*.test.ts` file, so vitest's include glob skips it. */

export type Proto = Record<string, (...args: unknown[]) => unknown>;
export const proto = AtlasExplorerView.prototype as unknown as Proto;

export const HOST = { kind: "file", path: "Notes/Boat ideas.md" } as const;
const FILES = ["Notes/Boat ideas.md", "Projects/Alpha.md", "Projects/Sub/s1.md", "Projects/Sub/Deep/d1.md", "Projects/Sub/Deep/Deeper/d2.md", "Projects/Other/o1.md"];
const FOLDERS = ["Notes", "Projects", "Projects/Sub", "Projects/Sub/Deep", "Projects/Sub/Deep/Deeper", "Projects/Other"];
export const SRC: FolderSourceConfig = { type: "folder", location: "inside", path: "Projects", showFiles: true, showFolders: true, mode: "merge" };

export interface FolderRig {
	app: App;
	vm: ViewsManager;
	view: View;
	host: () => ViewNode;
	hierarchyId: string;
	menus: Menu[];
	persist: ReturnType<typeof vi.fn>;
	pane: HTMLElement;
	fake: Record<string, unknown>;
	/** Draws the host row's managed rows (and, under any sub-folder that resolves to a depth, its listed rows). */
	paint: () => Promise<void>;
}

export function makeFolderRig(opts: { source?: FolderSourceConfig; outsideRoot?: string; extraFiles?: string[] } = {}): FolderRig {
	const app = new App();
	seedRoot(app, [...FILES, ...(opts.extraFiles ?? [])], FOLDERS);
	const index = new UnitIndex(app as never, { ...DEFAULT_SETTINGS }, [], {}, [], [], {});
	index.rebuild();
	const vm = new ViewsManager(app as never, [], "", () => undefined);
	const view = vm.getViews()[0]!;
	const placed = vm.placeUnit(view.id, HOST, null)!;
	const source = opts.source ?? SRC;
	const made = vm.createSourcedHierarchy(view.id, placed.id, { id: "h-src", name: "Src", type: "folder", folderSource: { ...source }, children: [] });
	if (!made.ok) throw new Error(made.message);
	const persist = vi.fn();
	const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
	Object.assign(plugin, {
		app,
		settings: { ...DEFAULT_SETTINGS },
		statusesManager: makeStatusesManager(),
		viewsManager: vm,
		unitIndex: index,
		persistDebounced: persist,
		expandedModuleFolders: new Set<string>(),
		expandedInboxSources: new Set<string>(),
		showHiddenModuleItems: {},
		folderSourcePathStore: { get: () => opts.outsideRoot },
	});
	if (source.location === "outside") vm.refreshFolderSource(view.id, placed.id, opts.outsideRoot);
	else vm.refreshFolderSource(view.id, placed.id);
	const menus: Menu[] = [];
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		menus.push(this);
		return this;
	});
	const info = { text: "Row", icon: "folder", promoted: false, added: false, missing: false };
	const textOf = (path: string): string => path.split("/").pop() ?? path;
	const outside = source.location === "outside";
	const fake: Record<string, unknown> = {
		plugin,
		filterText: "",
		selectedBucketNodeIds: new Set<string>(),
		selectedInboxRefKeys: new Set<string>(),
		selectionAnchor: null,
		selectionAnchorScope: null,
		inboxSelectOrder: [],
		dragPayload: null,
		isOutsideManagedUnit: vi.fn((_view: View, node: ViewNode) => outside && !!node.folderSourceManaged),
		isOutsideManagedAndUnresolved: vi.fn(() => false),
		resolveOutsideManagedRowInfo: vi.fn((ref: { path: string }) => ({ ...info, text: textOf(ref.path) })),
		resolveRef: vi.fn(async (ref: { path: string }) => ({ ...info, text: textOf(ref.path) })),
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
		renderFoldableChildren: vi.fn(async () => {}),
		computeEffectiveCollapsed: vi.fn(async () => false),
		renderNodeList: vi.fn(async () => {}),
		render: vi.fn(async () => {}),
		queueRender: vi.fn(),
		renderConnectionDots: vi.fn(),
		renderSortIndicator: vi.fn(),
		runClickAction: vi.fn(),
		openModuleContentsModal: vi.fn(),
		handleSelectionClick: vi.fn(),
		pseudoNodeForDiskRow: proto.pseudoNodeForDiskRow,
		renderDiskRow: proto.renderDiskRow,
		renderDiskRows: proto.renderDiskRows,
		renderOutsideFolderRows: proto.renderOutsideFolderRows,
		modifiedTimeForRef: proto.modifiedTimeForRef,
		openHierarchyPopupFor: proto.openHierarchyPopupFor,
	};
	const pane = document.body.createDiv();
	const rig: FolderRig = {
		app,
		vm,
		view,
		host: () => vm.getNode(view.id, placed.id)!,
		hierarchyId: made.id,
		menus,
		persist,
		pane,
		fake,
		paint: async () => {
			closeHierarchyPopup();
			pane.replaceChildren();
			for (const child of childrenOf(rig.host())) {
				await (proto.renderNode as unknown as (...a: unknown[]) => Promise<void>).call(fake, child, pane, vm.getViews()[0], 1, []);
			}
		},
	};
	return rig;
}
