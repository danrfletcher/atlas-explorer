import { vi } from "vitest";
import AtlasPlugin from "../../src/main";
import { App } from "../mocks/obsidian";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { UnitIndex } from "../../src/unit-index";
import { ViewsManager } from "../../src/views";
import { DISK_HIERARCHY_ID } from "../../src/hierarchies";
import type { AddedItem, View, ViewNode } from "../../src/types";
import { makeFakeExplorer, makeStatusesManager, proto } from "../unit/explorer-view-sort-truncate-helpers";
import { makeDropFake } from "../unit/explorer-view-drop-helpers";
import { seedRoot } from "../helpers";

/** PR-5: the shared rig of the Disk integration tests. The real `renderDiskRows` / `renderDiskRow` of
 * `AtlasExplorerView`, over the real `ViewsManager` and the real `UnitIndex`, on an in-memory vault. Not a
 * `*.test.ts` file, so vitest's include glob skips it. */

export const MOD = "FDE Play";

export interface Rig {
	app: App;
	vm: ViewsManager;
	index: UnitIndex;
	view: View;
	node: () => ViewNode;
	plugin: AtlasPlugin;
	persistDebounced: ReturnType<typeof vi.fn>;
	opened: string[];
	modalsOpened: string[];
	render: (over?: { filterText?: string }) => Promise<HTMLElement>;
	/** Like `render`, but into `container`, and on a fake that also carries the real drop handlers. */
	renderInto: (container: HTMLElement) => Promise<Record<string, unknown>>;
	/** PR-8: like `renderInto`, but every call draws with the SAME fake explorer, so what the view holds between
	 * renders (the session-only "Show 500 more" reveals) survives a repaint, as it does on the one real view. */
	renderKept: (container: HTMLElement) => Promise<Record<string, unknown>>;
	/** The fake `renderKept` draws with (made on first use). */
	kept: () => Record<string, unknown>;
}

export function rig(files: string[], folders: string[], opts: { hidden?: Record<string, string[]>; showHidden?: Record<string, Record<string, true>>; excluded?: string[]; module?: string; added?: AddedItem[] } = {}): Rig {
	const app = new App();
	seedRoot(app, files, folders);
	const index = new UnitIndex(app as never, { ...DEFAULT_SETTINGS, excludedFolders: opts.excluded ?? [] }, [], {}, [], opts.added ?? [], opts.hidden ?? {});
	index.rebuild();
	const vm = new ViewsManager(app as never, [], "", () => undefined);
	const view = vm.getViews()[0]!;
	const placed = vm.placeUnit(view.id, { kind: "folder", path: opts.module ?? MOD }, null)!;
	Object.assign(vm.getNode(view.id, placed.id)!, { statusEnabled: true, statusSetId: "S" });
	vm.switchHierarchy(view.id, placed.id, DISK_HIERARCHY_ID);
	const opened: string[] = [];
	// PR-6: the REAL plugin object (its hide list, Show hidden and persist methods), over this rig's own index and
	// views, so a test drives the same code a click reaches. Only the debounced write is a spy.
	const persistDebounced = vi.fn();
	const plugin = Object.create(AtlasPlugin.prototype) as AtlasPlugin;
	Object.assign(plugin, {
		app,
		settings: { ...DEFAULT_SETTINGS, excludedFolders: opts.excluded ?? [] },
		statusesManager: makeStatusesManager(),
		viewsManager: vm,
		unitIndex: index,
		persistDebounced,
		expandedModuleFolders: new Set<string>(),
		expandedInboxSources: new Set<string>(),
		showHiddenModuleItems: opts.showHidden ?? {},
	});
	const modalsOpened: string[] = [];
	const node = (): ViewNode => vm.getNode(view.id, placed.id)!;
	const makeFake = (over: { filterText?: string } = {}) => {
		const fake = makeFakeExplorer(makeStatusesManager(), {
			plugin: plugin as never,
			filterText: over.filterText ?? "",
		});
		Object.assign(fake, {
			pseudoNodeForDiskRow: proto.pseudoNodeForDiskRow,
			renderDiskRow: proto.renderDiskRow,
			renderDiskRows: proto.renderDiskRows, // PR-7: a folder row that lists its children draws them through the same call
			modifiedTimeForRef: proto.modifiedTimeForRef, // PR-8: the real file/interface-note lookup, so Modified sorts by the vault's own times
			openRef: vi.fn(async (ref: { path: string }) => void opened.push(ref.path)),
			openModuleContentsModal: vi.fn((path: string) => void modalsOpened.push(path)),
			revealInNativeExplorer: vi.fn(),
			queueRender: vi.fn(),
		});
		return fake;
	};
	const renderWith = async (fake: Record<string, unknown>, container: HTMLElement): Promise<void> => {
		await (proto.renderDiskRows as unknown as (...a: unknown[]) => Promise<void>).call(fake, node(), container, vm.getViews()[0], 1, [node()]);
	};
	const render: Rig["render"] = async (over = {}) => {
		const container = document.createElement("div");
		await renderWith(makeFake(over) as never, container);
		return container;
	};
	const droppableFake = (): Record<string, unknown> => {
		const fake = makeFake() as unknown as Record<string, unknown>;
		// The real drop handlers (`makeDropZone`, `handleDrop`, ...) on the same `this` the Disk rows were drawn by.
		const dropper = makeDropFake(vm) as unknown as Record<string, unknown>;
		for (const [key, value] of Object.entries(dropper)) if (typeof value === "function") fake[key] = value;
		Object.assign(fake, { dragPayload: null, dropIndicatorEl: null, sortedDropOutlineEl: null, selectedBucketNodeIds: new Set(), selectedInboxRefKeys: new Set(), queueRender: vi.fn(), unitsByRefKey: new Map() });
		return fake;
	};
	const renderInto: Rig["renderInto"] = async (container) => {
		const fake = droppableFake();
		await renderWith(fake, container);
		return fake;
	};
	let keptFake: Record<string, unknown> | undefined;
	const kept: Rig["kept"] = () => (keptFake ??= droppableFake());
	const renderKept: Rig["renderKept"] = async (container) => {
		await renderWith(kept(), container);
		return kept();
	};
	return { app, vm, index, view, node, plugin, persistDebounced, opened, modalsOpened, render, renderInto, renderKept, kept };
}

export const names = (c: HTMLElement): string[] => Array.from(c.querySelectorAll(".atlas-row-disk-item .atlas-row-text")).map((el) => el.textContent ?? "");
export const rowFor = (c: HTMLElement, path: string): HTMLElement => c.querySelector<HTMLElement>(`[data-disk-path="${path}"]`)!;
