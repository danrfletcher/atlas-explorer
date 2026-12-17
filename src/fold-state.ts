import { DISK_HIERARCHY_ID, allChildLists, childrenOf, hierarchyListOf } from "./hierarchies";
import { rewritePathString, type View, type ViewNode } from "./types";

/**
 * Per-window fold state. Every fold in the explorer — a View's folders (`ViewNode.collapsed`), the Disk and Folder
 * rows under a module (`DiskRowState.collapsed`), the Inbox source rows and the Module Contents folders — is read and
 * written through a `Folds`. An Atlas pane in the main window gets `sharedFolds`: exactly the stores in `data.json`
 * it always used, so the main window's folds still survive a restart the way they did. A pane in a pop-out window gets
 * `windowFolds` over a `WindowFoldState` of its own, which Obsidian saves with the pane's view state in
 * `workspace.json` (and restores with the pop-out), so folding in one window never moves another.
 */
export interface Folds {
	isNodeCollapsed(viewId: string, node: ViewNode): boolean;
	setNodeCollapsed(viewId: string, nodeId: string, collapsed: boolean): void;
	isRowCollapsed(viewId: string, hostId: string, path: string, hierarchyId?: string): boolean;
	setRowCollapsed(viewId: string, hostId: string, path: string, collapsed: boolean, hierarchyId?: string): void;
	collapseAll(view: View): void;
	isInboxSourceExpanded(key: string): boolean;
	setInboxSourceExpanded(key: string, expanded: boolean): void;
	isModuleFolderExpanded(path: string): boolean;
	setModuleFolderExpanded(path: string, expanded: boolean): void;
}

/** What the shared (main window) fold state is read from and written to: the plugin and its `ViewsManager`. */
export interface SharedFoldSource {
	viewsManager: {
		getDiskRowState(viewId: string, nodeId: string, path: string, hierarchyId?: string): { collapsed?: boolean } | undefined;
		setNodeCollapsed(viewId: string, nodeId: string, collapsed: boolean): void;
		setDiskRowCollapsed(viewId: string, nodeId: string, path: string, collapsed: boolean, hierarchyId?: string): void;
		collapseAll(viewId: string): void;
	};
	isInboxSourceExpanded(key: string): boolean;
	setInboxSourceExpanded(key: string, expanded: boolean): void;
	isModuleFolderExpanded(path: string): boolean;
	setModuleFolderExpanded(path: string, expanded: boolean): void;
}

/** The main window's folds: the stores in `data.json`, read and written exactly as before per-window folds. */
export function sharedFolds(source: SharedFoldSource): Folds {
	const vm = source.viewsManager;
	return {
		isNodeCollapsed: (_viewId, node) => !!node.collapsed,
		setNodeCollapsed: (viewId, nodeId, collapsed) => vm.setNodeCollapsed(viewId, nodeId, collapsed),
		isRowCollapsed: (viewId, hostId, path, hierarchyId) => vm.getDiskRowState(viewId, hostId, path, hierarchyId)?.collapsed === true,
		setRowCollapsed: (viewId, hostId, path, collapsed, hierarchyId) => vm.setDiskRowCollapsed(viewId, hostId, path, collapsed, hierarchyId),
		collapseAll: (view) => vm.collapseAll(view.id),
		isInboxSourceExpanded: (key) => source.isInboxSourceExpanded(key),
		setInboxSourceExpanded: (key, expanded) => source.setInboxSourceExpanded(key, expanded),
		isModuleFolderExpanded: (path) => source.isModuleFolderExpanded(path),
		setModuleFolderExpanded: (path, expanded) => source.setModuleFolderExpanded(path, expanded),
	};
}

/** The ids of every row "Collapse all" folds: a meta folder, and a unit with children or source rows, in every child
 * list it stores (shown or not). `ViewsManager.collapseAll` and a window's own `collapseAll` both walk this. */
export function collapsibleNodeIds(view: View, hasSourceRows: (node: ViewNode) => boolean): string[] {
	const ids: string[] = [];
	const walk = (nodes: ViewNode[]) => {
		for (const node of nodes) {
			if (node.type === "meta" || childrenOf(node).length > 0 || hasSourceRows(node)) {
				ids.push(node.id);
				for (const list of allChildLists(node)) walk(list);
			}
		}
	};
	walk(view.root);
	return ids;
}

/** The shape a pop-out pane's folds are saved in, inside its view state in `workspace.json`. Only what differs from
 * the defaults is kept: folded View rows and Disk/Folder rows, unfolded Inbox sources and Module Contents folders. */
export interface WindowFoldData {
	version: 1;
	nodes: [viewId: string, nodeId: string][];
	rows: [viewId: string, hostId: string, hierarchyId: string, path: string][];
	inboxSources: string[];
	moduleFolders: string[];
}

const nodeKey = (viewId: string, nodeId: string): string => JSON.stringify([viewId, nodeId]);
const rowKey = (viewId: string, hostId: string, hierarchyId: string, path: string): string => JSON.stringify([viewId, hostId, hierarchyId, path]);

function isStringTuple(value: unknown, length: number): value is string[] {
	return Array.isArray(value) && value.length === length && value.every((part) => typeof part === "string");
}

function stringList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** One window's fold state. Anything never folded or unfolded in it reads as the default (unfolded rows, folded Inbox
 * sources and Module Contents folders), never as the shared state: a pop-out moves only when it is clicked. */
export class WindowFoldState {
	private readonly nodes = new Set<string>();
	private readonly rows = new Set<string>();
	private readonly inboxSources = new Set<string>();
	private readonly moduleFolders = new Set<string>();

	/** A new pop-out pane starts as a copy of the main window's folds at the moment it first draws. */
	static snapshot(views: readonly View[], inboxSources: Iterable<string>, moduleFolders: Iterable<string>): WindowFoldState {
		const state = new WindowFoldState();
		for (const view of views) {
			const walk = (nodes: ViewNode[]) => {
				for (const node of nodes) {
					if (node.collapsed === true) state.nodes.add(nodeKey(view.id, node.id));
					for (const [hierarchyId, byPath] of Object.entries(node.rowState ?? {})) {
						for (const [path, row] of Object.entries(byPath)) {
							if (row.collapsed === true) state.rows.add(rowKey(view.id, node.id, hierarchyId, path));
						}
					}
					for (const holder of hierarchyListOf(node)) walk(holder.children);
				}
			};
			walk(view.root);
		}
		for (const key of inboxSources) state.inboxSources.add(key);
		for (const path of moduleFolders) state.moduleFolders.add(path);
		return state;
	}

	/** The state saved by `toData`, or null when `data` isn't one (a pane saved before per-window folds, or never). */
	static fromData(data: unknown): WindowFoldState | null {
		if (!data || typeof data !== "object") return null;
		const raw = data as Partial<Record<keyof WindowFoldData, unknown>>;
		if (raw.version !== 1) return null;
		const state = new WindowFoldState();
		for (const entry of Array.isArray(raw.nodes) ? raw.nodes : []) if (isStringTuple(entry, 2)) state.nodes.add(nodeKey(entry[0], entry[1]));
		for (const entry of Array.isArray(raw.rows) ? raw.rows : []) if (isStringTuple(entry, 4)) state.rows.add(rowKey(entry[0], entry[1], entry[2], entry[3]));
		for (const key of stringList(raw.inboxSources)) state.inboxSources.add(key);
		for (const path of stringList(raw.moduleFolders)) state.moduleFolders.add(path);
		return state;
	}

	toData(): WindowFoldData {
		return {
			version: 1,
			nodes: Array.from(this.nodes, (key) => JSON.parse(key) as [string, string]),
			rows: Array.from(this.rows, (key) => JSON.parse(key) as [string, string, string, string]),
			inboxSources: Array.from(this.inboxSources),
			moduleFolders: Array.from(this.moduleFolders),
		};
	}

	isNodeCollapsed(viewId: string, nodeId: string): boolean {
		return this.nodes.has(nodeKey(viewId, nodeId));
	}

	/** `true` when anything changed. */
	setNodeCollapsed(viewId: string, nodeId: string, collapsed: boolean): boolean {
		return toggle(this.nodes, nodeKey(viewId, nodeId), collapsed);
	}

	isRowCollapsed(viewId: string, hostId: string, path: string, hierarchyId: string = DISK_HIERARCHY_ID): boolean {
		return this.rows.has(rowKey(viewId, hostId, hierarchyId, path));
	}

	setRowCollapsed(viewId: string, hostId: string, path: string, collapsed: boolean, hierarchyId: string = DISK_HIERARCHY_ID): boolean {
		return toggle(this.rows, rowKey(viewId, hostId, hierarchyId, path), collapsed);
	}

	isInboxSourceExpanded(key: string): boolean {
		return this.inboxSources.has(key);
	}

	setInboxSourceExpanded(key: string, expanded: boolean): boolean {
		return toggle(this.inboxSources, key, expanded);
	}

	isModuleFolderExpanded(path: string): boolean {
		return this.moduleFolders.has(path);
	}

	setModuleFolderExpanded(path: string, expanded: boolean): boolean {
		return toggle(this.moduleFolders, path, expanded);
	}

	/** A vault rename: Disk/Folder row paths and Module Contents folders under `oldPath` move with it, the same prefix
	 * rule the shared stores follow. `true` when anything changed. */
	renamePath(oldPath: string, newPath: string): boolean {
		let changed = false;
		for (const key of Array.from(this.rows)) {
			const [viewId, hostId, hierarchyId, path] = JSON.parse(key) as [string, string, string, string];
			const next = rewritePathString(path, oldPath, newPath);
			if (next === path) continue;
			this.rows.delete(key);
			this.rows.add(rowKey(viewId, hostId, hierarchyId, next));
			changed = true;
		}
		for (const path of Array.from(this.moduleFolders)) {
			const next = rewritePathString(path, oldPath, newPath);
			if (next === path) continue;
			this.moduleFolders.delete(path);
			this.moduleFolders.add(next);
			changed = true;
		}
		return changed;
	}

	/** A source rename: its Inbox fold key follows the name. Its paths move through `renamePath`. */
	renameInboxSource(oldName: string, newName: string): boolean {
		if (!this.inboxSources.delete(oldName)) return false;
		this.inboxSources.add(newName);
		return true;
	}
}

function toggle(set: Set<string>, key: string, on: boolean): boolean {
	if (set.has(key) === on) return false;
	if (on) set.add(key);
	else set.delete(key);
	return true;
}

/** A pop-out pane's folds, over its own `WindowFoldState`. `onChange` runs after any change that took (the pane
 * re-renders itself and asks Obsidian to save the layout); nothing here touches `data.json`. */
export function windowFolds(state: WindowFoldState, onChange: () => void, hasSourceRows: (node: ViewNode) => boolean): Folds {
	const changed = (didChange: boolean) => {
		if (didChange) onChange();
	};
	return {
		isNodeCollapsed: (viewId, node) => state.isNodeCollapsed(viewId, node.id),
		setNodeCollapsed: (viewId, nodeId, collapsed) => changed(state.setNodeCollapsed(viewId, nodeId, collapsed)),
		isRowCollapsed: (viewId, hostId, path, hierarchyId) => state.isRowCollapsed(viewId, hostId, path, hierarchyId),
		setRowCollapsed: (viewId, hostId, path, collapsed, hierarchyId) => changed(state.setRowCollapsed(viewId, hostId, path, collapsed, hierarchyId)),
		collapseAll: (view) => {
			let any = false;
			for (const id of collapsibleNodeIds(view, hasSourceRows)) if (state.setNodeCollapsed(view.id, id, true)) any = true;
			changed(any);
		},
		isInboxSourceExpanded: (key) => state.isInboxSourceExpanded(key),
		setInboxSourceExpanded: (key, expanded) => changed(state.setInboxSourceExpanded(key, expanded)),
		isModuleFolderExpanded: (path) => state.isModuleFolderExpanded(path),
		// Like the shared store: the Module Contents modal redraws itself, so a change only needs saving.
		setModuleFolderExpanded: (path, expanded) => changed(state.setModuleFolderExpanded(path, expanded)),
	};
}

const windowStates = new WeakMap<object, WindowFoldState>();
/** Every open pane's window state, so a vault rename can reach them all without going through the workspace. */
const liveStates = new Set<WindowFoldState>();

/** The window fold state an Atlas pane holds, if it has one (restored from its layout, or first drawn in a pop-out). */
export function windowFoldStateOf(owner: object): WindowFoldState | undefined {
	return windowStates.get(owner);
}

export function setWindowFoldState(owner: object, state: WindowFoldState): void {
	const previous = windowStates.get(owner);
	if (previous) liveStates.delete(previous);
	windowStates.set(owner, state);
	liveStates.add(state);
}

/** A pane closed: its state no longer follows renames. Obsidian has already asked it for its view state by then. */
export function forgetWindowFoldState(owner: object): void {
	const state = windowStates.get(owner);
	if (state) liveStates.delete(state);
	windowStates.delete(owner);
}

/** A vault rename, applied to every open pane's own folds (`WindowFoldState.renamePath`). `true` when any changed, so
 * the caller asks Obsidian to save the layout they live in. */
export function renameWindowFoldPaths(oldPath: string, newPath: string): boolean {
	let changed = false;
	for (const state of liveStates) if (state.renamePath(oldPath, newPath)) changed = true;
	return changed;
}
