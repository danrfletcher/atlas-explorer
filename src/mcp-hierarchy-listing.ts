import { TFile, TFolder } from "obsidian";
import type { TAbstractFile, Vault } from "obsidian";
import type { McpAncestorChain } from "./mcp-node-resolver";
import { DiskListingRules, listDiskRows } from "./module-listing";
import { ROW_CAP, capRows } from "./row-cap";
import { resolveDepth } from "./hierarchy-depth";
import { OUTSIDE_ROOT_KEY, folderChildKey, folderRootKey } from "./folder-hierarchy-depth";
import { listOutsideChildrenUnder, outsideChildMtime } from "./folder-source-outside";
import { presentEntryLabel, presentRefEntry } from "./ref-presence";
import { compareSortKeys, currentSortMode, activeSortFor, isDirectSortMode, validPlacedAt, type SortKey } from "./sort";
import { StatusDefinition, StatusesManager } from "./statuses";
import { FolderSourceConfig, HierarchyType, StatusGovernance, UnitRef, View, ViewNode } from "./types";
import { DISK_HIERARCHY_ID, DISK_HIERARCHY_NAME, depthMapOf, diskRowStateOf, storedHierarchyOf } from "./hierarchies";

/**
 * PR-13 (G12): the rows of a hierarchy that has no `ViewNode` of its own, for `list_nodes` and for addressing: a
 * module's Disk, and the rows a user-made Folder hierarchy derives under one of its sub-folder rows. Both are mirrors
 * of a vault folder, so both are listed through the code the explorer draws them with (`listDiskRows`, the depth rule
 * of `hierarchy-depth.ts`, `capRows`, the hierarchy's own sort), never a second copy of any rule: hide first (the hide
 * list, a YAML-hidden or unresolved row, a status that hides), then the hierarchy's own sort, then the 500-row cut,
 * per folder. The stored rows of a Folder hierarchy (the ones its source manages) are cut the same way
 * (`listStoredFolderRows`), so a hidden row never takes a slot and the first 500 are the first 500 of the sort.
 *
 * Synchronous on purpose (E8): the vault is read through `TFolder.children`, never an awaited adapter call, so a
 * handler that lists a Disk cannot be interleaved with another handler.
 */

export interface McpHierarchySummary {
	name: string;
	type: HierarchyType;
	shown: boolean;
	children: McpNodeSummary[];
	/** Set (with `omitted`) when the folder's own list was cut at the 500-row cap. Exactly 500 rows is not truncated. */
	truncated?: true;
	omitted?: number;
}

/** One row of `list_nodes`. `"disk-item"` is a row of a Disk (or of a Folder hierarchy's derived rows): a mirror of a
 * file or folder with no `ViewNode`, addressed by `diskRowAddress`. */
export interface McpNodeSummary {
	id: string;
	type: "meta" | "unit" | "api-item" | "disk-item";
	label?: string;
	ref?: UnitRef;
	explicitStatusId: string | null;
	resolvedStatus: { id: string; label: string; color: string } | null;
	/** Popup order: Disk first on a module, then the stored hierarchies in creation order. Empty for a row with none. */
	hierarchies: McpHierarchySummary[];
	/** A Disk row only: set when the hide list covers it (it is listed because Show hidden is on). */
	hidden?: true;
}

/** What listing a Disk needs from the plugin: the vault's own folder cache and the three rules the Module Contents
 * modal and the explorer's Disk share. */
export interface McpDiskEnv {
	vault: Pick<Vault, "getAbstractFileByPath">;
	rules: DiskListingRules;
	/** Show hidden for one module in one view (Disk only; a Folder hierarchy never lists hidden rows). */
	showHidden: (viewId: string, modulePath: string) => boolean;
	/** The device-local root of an Outside-Vault Folder hierarchy, by the id of the row that holds it (`""` when it has
	 * none). Absent: an Outside-Vault Folder hierarchy lists no derived rows. */
	outsideRoot?: (ownerId: string) => string;
}

/** The address of a Disk row (or a Folder hierarchy's derived row): unique by owner row, hierarchy and path, built
 * like `apiItemAddress`. `encodeURIComponent` escapes `:`, so no half can contain the `"::"` that joins them. */
export function diskRowAddress(ownerId: string, hierarchyId: string, path: string): string {
	return `${encodeURIComponent(ownerId)}::${encodeURIComponent(hierarchyId)}::${encodeURIComponent(path)}`;
}

/** The inverse of `diskRowAddress`, or `null` for any other string (an API item address has two parts, a node id one). */
export function parseDiskRowAddress(address: string): { ownerId: string; hierarchyId: string; path: string } | null {
	const parts = address.split("::");
	if (parts.length !== 3) return null;
	try {
		return { ownerId: decodeURIComponent(parts[0]), hierarchyId: decodeURIComponent(parts[1]), path: decodeURIComponent(parts[2]) };
	} catch {
		return null;
	}
}

/** The throwaway node a mirror row is judged by wherever the status code wants a `ViewNode`, as the explorer's
 * `pseudoNodeForDiskRow` does: the only state it carries is the row's own explicit status. */
export function pseudoNodeForDiskRow(ownerId: string, hierarchyId: string, path: string, explicitStatusId: string | undefined): ViewNode {
	return { id: diskRowAddress(ownerId, hierarchyId, path), type: "unit", explicitStatusId };
}

/** Which hierarchy a run of mirror rows belongs to. `host` stores the depth map and the per-row state; `rootKey` is the
 * root of the depth rule (the module's own path for Disk). */
export interface MirrorScope {
	view: View;
	host: ViewNode;
	hierarchyId: string;
	hierarchyName: string;
	hierarchyType: HierarchyType;
	rootKey: string;
	/** The module the rows are listed under (Disk's `ModuleContents` rules). */
	modulePath: string;
	/** Set for an Outside-Vault Folder hierarchy: its rows come from the device's own folder (read-only, never a vault
	 * path) and are keyed `outside:/<path relative to the root>`, as the explorer's are. */
	outside?: { rootPath: string; showFiles: boolean; showFolders: boolean };
}

export function statusSummary(status: StatusDefinition): { id: string; label: string; color: string } {
	return { id: status.id, label: status.label, color: status.color };
}

function mtimeOf(vault: Pick<Vault, "getAbstractFileByPath">, entry: TAbstractFile): number | null {
	// A file's own time; a folder has none of its own, so it uses its interface note's, as Modified does elsewhere.
	const file = entry instanceof TFolder ? vault.getAbstractFileByPath(`${entry.path}/${entry.name}.md`) : entry;
	return file instanceof TFile ? (file.stat?.mtime ?? null) : null;
}

/** The sort fields of one hierarchy's own list, never the shown one's: `list_nodes` can list a hierarchy that is not
 * shown, and its cut must follow that hierarchy's sort setting. Disk keeps its sort in `diskSort`, a stored hierarchy
 * on itself, and a row still in the old shape on the row. */
export function hierarchySortOf(node: ViewNode, hierarchyId: string): Pick<StatusGovernance, "sortMode" | "sortReverse"> {
	if (hierarchyId === DISK_HIERARCHY_ID) return node.diskSort ?? {};
	if (hierarchyId === "") return node;
	return storedHierarchyOf(node, hierarchyId) ?? {};
}

/**
 * The sort the explorer applies to a run of rows (`renderDiskRows`, `renderNodeList`): status order under a
 * status-sort governor, then Alphabetical or Modified (and Time added, when `timeAdded`) when the list's own mode is
 * one of those. `own` is the sort of the list's own hierarchy and `ancestors` the status chain above its rows.
 */
function sortRows<T>(
	rows: T[],
	own: Pick<StatusGovernance, "sortMode" | "sortReverse">,
	ancestors: McpAncestorChain,
	sm: StatusesManager,
	statusOf: (row: T) => StatusDefinition | null,
	keyOf: (row: T, mode: "alphabetical" | "modified" | "time-added") => SortKey,
	timeAdded: boolean
): void {
	const sortGovernor = sm.findSortGovernor(ancestors);
	const active = activeSortFor(own, sortGovernor);
	if (active?.mode === "status" && sortGovernor?.statusSetId) {
		const setId = sortGovernor.statusSetId;
		const rankOf = (r: T): number => {
			const status = statusOf(r);
			return status ? (sm.rankOf(setId, status.id) ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY;
		};
		const compareRank = (x: number, y: number): number => (x === y ? 0 : x - y);
		rows.sort((a, b) => (active.reverse ? compareRank(rankOf(b), rankOf(a)) : compareRank(rankOf(a), rankOf(b))));
	}
	const mode = currentSortMode(own);
	if (mode === "alphabetical" || mode === "modified" || (timeAdded && isDirectSortMode(mode))) {
		rows.sort((a, b) => compareSortKeys(mode, !!own.sortReverse, keyOf(a, mode), keyOf(b, mode)));
	}
}

interface Resolved {
	/** The row key the depth rule and the row's stored state use: a vault path, or `outside:/<relative path>`. */
	key: string;
	name: string;
	isFolder: boolean;
	ref: UnitRef;
	hidden: boolean;
	mtime: () => number | null;
	pseudo: ViewNode;
	status: StatusDefinition | null;
}

/** The unresolved rows one folder lists: the vault's own entries (hide list applied, Disk's order), or an Outside-Vault
 * folder's (folders first, then by name, as the explorer draws them). */
function listEntries(env: McpDiskEnv, scope: MirrorScope, fromKey: string, showHidden: boolean): Omit<Resolved, "pseudo" | "status">[] {
	if (scope.outside) {
		const { rootPath, showFiles, showFolders } = scope.outside;
		if (!rootPath) return [];
		const prefix = `${OUTSIDE_ROOT_KEY}/`;
		const rel = fromKey.startsWith(prefix) ? fromKey.slice(prefix.length) : "";
		const entries = listOutsideChildrenUnder(rootPath, rel, { showFiles, showFolders }).map((child) => {
			const key = folderChildKey(fromKey, child.path);
			const isFolder = child.kind === "folder";
			// The reply carries the path relative to the root, never the device's absolute one.
			return { key, name: child.path, isFolder, ref: { kind: isFolder ? "folder" : "file", path: key.slice(prefix.length) } as UnitRef, hidden: false, mtime: () => null };
		});
		entries.sort((a, b) => (a.isFolder === b.isFolder ? a.name.localeCompare(b.name) : a.isFolder ? -1 : 1));
		return entries;
	}
	return listDiskRows(env.vault, fromKey, env.rules, { showHidden }).rows.map(({ entry, hidden }) => ({
		key: entry.path,
		name: entry.name,
		isFolder: entry instanceof TFolder,
		ref: (entry instanceof TFolder ? { kind: "folder", path: entry.path } : { kind: "file", path: entry.path }) as UnitRef,
		hidden,
		mtime: () => mtimeOf(env.vault, entry),
	}));
}

export interface MirrorListing {
	rows: McpNodeSummary[];
	truncated?: true;
	omitted?: number;
}

/**
 * The rows listed under the folder `fromKey` of `scope`, nested by the depth rule: One level lists the direct children
 * (each of their folders resolves to Off unless it has a setting of its own), All levels the whole subtree, Off nothing.
 * Each folder's own list is hidden-filtered, sorted and cut at `ROW_CAP`, and a folder that was cut carries
 * `truncated: true` and `omitted` on its own hierarchy entry. A folder missing from the vault lists nothing.
 *
 * `sortOwn` is the sort of the list governing `fromKey`'s own rows (the hierarchy's, or the sub-folder row's own) and
 * `ancestors` the status chain above its rows, nearest first (`[owner, ...]`). Fold state is not read: an agent has no
 * way to unfold, so the whole subtree the depth setting allows is returned.
 */
export function listMirrorRows(env: McpDiskEnv, scope: MirrorScope, sortOwn: Pick<StatusGovernance, "sortMode" | "sortReverse">, ancestors: McpAncestorChain, fromKey: string, sm: StatusesManager): MirrorListing {
	const depthMap = depthMapOf(scope.host, scope.hierarchyId);
	if (resolveDepth(depthMap, scope.rootKey, fromKey) === "off") return { rows: [] };
	const showHidden = scope.hierarchyId === DISK_HIERARCHY_ID && env.showHidden(scope.view.id, scope.modulePath);
	const rows: Resolved[] = [];
	for (const listed of listEntries(env, scope, fromKey, showHidden)) {
		const pseudo = pseudoNodeForDiskRow(scope.host.id, scope.hierarchyId, listed.key, diskRowStateOf(scope.host, listed.key, scope.hierarchyId)?.explicitStatusId);
		const governor = sm.findGoverningAncestor(ancestors, pseudo);
		const status = governor ? sm.resolveNodeStatus(ancestors, pseudo) : null;
		// Hide beats everything but an active filter, which an MCP read has none of.
		if (status && governor && ((status.isCompleted && governor.hideCompleted) || (status.isCancelled && governor.hideCancelled))) continue;
		rows.push({ ...listed, pseudo, status });
	}
	// An Outside-Vault folder is listed in the fixed order the explorer draws it in, whatever the sort setting.
	if (!scope.outside) {
		sortRows(rows, sortOwn, ancestors, sm, (r) => r.status, (r, mode) => ({ name: mode === "alphabetical" ? r.name : "", mtime: mode === "modified" ? r.mtime() : null, placedAt: null }), false);
	}
	const capped = capRows(rows, { limit: ROW_CAP });
	const out: McpNodeSummary[] = [];
	for (const row of capped.shown) {
		const summary: McpNodeSummary = {
			id: row.pseudo.id,
			type: "disk-item",
			label: row.name,
			ref: row.ref,
			explicitStatusId: row.pseudo.explicitStatusId ?? null,
			resolvedStatus: row.status ? statusSummary(row.status) : null,
			hierarchies: [],
		};
		if (row.hidden) summary.hidden = true;
		if (row.isFolder && resolveDepth(depthMap, scope.rootKey, row.key) !== "off") {
			const sub = listMirrorRows(env, scope, sortOwn, ancestors, row.key, sm);
			summary.hierarchies = [{ name: scope.hierarchyName, type: scope.hierarchyType, shown: true, children: sub.rows, ...(sub.truncated ? { truncated: true as const, omitted: sub.omitted } : {}) }];
		}
		out.push(summary);
	}
	return capped.more > 0 ? { rows: out, truncated: true, omitted: capped.more } : { rows: out };
}

/** One row of a Folder hierarchy's own stored list, with the ancestors that govern it (as `visibleChildRows` gives them). */
export interface StoredFolderRow {
	node: ViewNode;
	ancestors: McpAncestorChain;
}

/**
 * The stored rows of a Folder hierarchy that `list_nodes` returns, cut as the explorer cuts a folder's rows: the rows
 * the hierarchy's status governor hides are dropped (a YAML-hidden or unresolved row is already gone from `rows`), the
 * rest are sorted by the hierarchy's own sort setting, and only then are the first 500 taken. The count `omitted` is
 * what was left after the hiding, never a hidden row.
 */
export function listStoredFolderRows(
	rows: StoredFolderRow[],
	node: ViewNode,
	hierarchyId: string,
	source: Pick<FolderSourceConfig, "location">,
	childAncestors: McpAncestorChain,
	env: McpDiskEnv | undefined,
	sm: StatusesManager
): { shown: StoredFolderRow[]; omitted: number } {
	interface Judged extends StoredFolderRow {
		status: StatusDefinition | null;
	}
	const judged: Judged[] = [];
	for (const row of rows) {
		const governor = sm.findGoverningAncestor(row.ancestors, row.node);
		const status = governor ? sm.resolveNodeStatus(row.ancestors, row.node) : null;
		if (status && governor && ((status.isCompleted && governor.hideCompleted) || (status.isCancelled && governor.hideCancelled))) continue;
		judged.push({ ...row, status });
	}
	const outsideRoot = source.location === "outside" ? (env?.outsideRoot?.(node.id) ?? "") : "";
	const nameOf = (row: StoredFolderRow): string => {
		const { node: child } = row;
		if (child.type === "meta" || !child.ref) return child.label ?? "";
		if (source.location === "outside" || !env) return child.ref.kind === "block" ? child.ref.subpath : (child.ref.path.split("/").pop() ?? child.ref.path);
		const present = presentRefEntry(env.vault, child.ref);
		return present ? presentEntryLabel(present) : child.ref.kind === "block" ? child.ref.subpath : (child.ref.path.split("/").pop() ?? child.ref.path);
	};
	const mtimeOfRow = (row: StoredFolderRow): number | null => {
		const { ref } = row.node;
		if (!ref) return null;
		if (source.location === "outside") return outsideChildMtime(outsideRoot, ref);
		const entry = env?.vault.getAbstractFileByPath(ref.path);
		return env && entry ? mtimeOf(env.vault, entry) : null;
	};
	sortRows(
		judged,
		hierarchySortOf(node, hierarchyId),
		childAncestors,
		sm,
		(r) => r.status,
		(r, mode) => ({ name: mode === "alphabetical" ? nameOf(r) : "", mtime: mode === "modified" ? mtimeOfRow(r) : null, placedAt: mode === "time-added" ? validPlacedAt(r.node.placedAt) : null }),
		true
	);
	const capped = capRows(judged, { limit: ROW_CAP });
	return { shown: capped.shown, omitted: capped.more };
}

/** The scope of the rows a user-made Folder hierarchy derives under one of its sub-folder rows (`getFolderScopeOf`
 * found it), with the device-local root for an Outside-Vault one. */
export function folderScopeFor(view: View, found: { host: ViewNode; hierarchyId: string; name: string; source: FolderSourceConfig }, outsideRoot: string): MirrorScope {
	const outside = found.source.location === "outside";
	return {
		view,
		host: found.host,
		hierarchyId: found.hierarchyId,
		hierarchyName: found.name,
		hierarchyType: "folder",
		rootKey: folderRootKey(found.source),
		modulePath: "",
		...(outside ? { outside: { rootPath: outsideRoot, showFiles: found.source.showFiles, showFolders: found.source.showFolders } } : {}),
	};
}

/** The Disk scope of a module row. */
export function diskScopeFor(view: View, module: ViewNode): MirrorScope {
	const path = module.ref?.path ?? "";
	return { view, host: module, hierarchyId: DISK_HIERARCHY_ID, hierarchyName: DISK_HIERARCHY_NAME, hierarchyType: "disk", rootKey: path, modulePath: path };
}

/** Every Disk row under `module` that the depth rule lists, flattened, with its path, for path addressing. */
export function flattenMirrorRows(rows: McpNodeSummary[]): { id: string; path: string; isFolder: boolean }[] {
	const out: { id: string; path: string; isFolder: boolean }[] = [];
	const visit = (list: McpNodeSummary[]): void => {
		for (const row of list) {
			// The row's key (its vault path, or `outside:/<relative path>` for an Outside-Vault row) rides in its id.
			if (row.type === "disk-item" && row.ref) out.push({ id: row.id, path: parseDiskRowAddress(row.id)?.path ?? row.ref.path, isFolder: row.ref.kind === "folder" });
			// `children` here is the reply's own field (a summary, not a ViewNode's child list).
			for (const { children } of row.hierarchies) visit(children);
		}
	};
	visit(rows);
	return out;
}
