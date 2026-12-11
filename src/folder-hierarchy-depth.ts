import { capRows } from "./row-cap";
import { normalizeVaultFolderPath } from "./folder-path";
import { depthChoicesFor, depthMenuModel, isWithinRoot, resolveDepth, ownDepthOf, type DepthMap, type DepthMenuModel } from "./hierarchy-depth";
import type { FolderSourceConfig, HierarchyDepth } from "./types";

/**
 * The depth of a user-made Folder hierarchy (PR-12 of "Hierarchies per item", G8). It is the Disk depth rule of PR-7,
 * unchanged (`hierarchy-depth.ts`): Off, One level, All levels, default One level, nearest explicit setting wins, Reset
 * removes only a row's own setting. This module only answers what the rule's inputs are for a Folder hierarchy: which
 * key a row is stored under, which key is the root, and what the flattened tree of a displayed sub-folder is.
 *
 * Storage is `ViewNode.depth[hierarchyId][rowKey]` on the row that holds the hierarchy, so a Folder hierarchy beside
 * the same row's Disk (or beside another view's copy of the row) keeps a slice of its own and the two never share state.
 *
 * Row keys:
 *  - Inside the vault a row is keyed by its vault path, which is what a rename rewrites (`rewriteDepthPaths`) and what
 *    makes the root's key the normalised source path.
 *  - Outside the vault a ref is a name relative to the device-local root, never an absolute path (that stays in the
 *    device-local path store and must not reach synced data). The root is `outside:` and a row is `outside:/<relative
 *    path>`, so the shared rule's parent walk (`parentPathOf`) works on both kinds unchanged.
 *
 * The depth rule never numbers anything: no state beyond the three.
 */

/** The root key of an Outside-Vault Folder hierarchy: not a vault path, and it cannot be one that a rename rewrites. */
export const OUTSIDE_ROOT_KEY = "outside:";

type FolderLocationConfig = Pick<FolderSourceConfig, "location" | "path">;

/** The key of the hierarchy's root folder: its normalised vault path inside the vault, `outside:` outside it. */
export function folderRootKey(source: FolderLocationConfig): string {
	return source.location === "outside" ? OUTSIDE_ROOT_KEY : normalizeVaultFolderPath(source.path ?? "");
}

/** The key of a displayed row, from the path its ref carries (a vault path inside the vault, a name relative to the
 * Outside root outside it). */
export function folderRowKey(source: FolderLocationConfig, refPath: string): string {
	return source.location === "outside" ? `${OUTSIDE_ROOT_KEY}/${refPath}` : refPath;
}

/** The key of a direct child of the folder keyed `parentKey`. */
export function folderChildKey(parentKey: string, name: string): string {
	return `${parentKey}/${name}`;
}

/** The depth a row resolves to and whether it has a setting of its own. A key outside the hierarchy resolves to Off. */
export function folderDepthOf(map: DepthMap | undefined, source: FolderLocationConfig, rowKey: string): { depth: HierarchyDepth; own: boolean } {
	return { depth: resolveDepth(map, folderRootKey(source), rowKey), own: ownDepthOf(map, rowKey) !== undefined };
}

/** What the right-click of a Folder hierarchy's entry (the root) or of a displayed sub-folder row offers: the root offers
 * One level and All levels, a sub-folder all three. Reset is offered as soon as the row has a setting of its own, the
 * root included (unlike a module's own Disk, whose root never has one to remove): it removes that one entry and the row
 * falls back to the nearest ancestor, or to the default One level for the root. */
export function folderDepthMenu(map: DepthMap | undefined, source: FolderLocationConfig, rowKey: string): DepthMenuModel {
	const model = depthMenuModel(map, folderRootKey(source), rowKey);
	return { ...model, showReset: ownDepthOf(map, rowKey) !== undefined };
}

/** Whether `depth` may be written for `rowKey`: the row must be the root or inside it, a state must be one of the three,
 * and the root is never Off (it offers One level and All levels). `undefined` is Reset and is always allowed on a row of
 * the hierarchy (it removes nothing when there was nothing). */
export function canWriteFolderDepth(source: FolderLocationConfig, rowKey: string, depth: HierarchyDepth | undefined): boolean {
	const root = folderRootKey(source);
	if (root === "" || !isWithinRoot(root, rowKey)) return false;
	if (depth === undefined) return true;
	return depthChoicesFor(root, rowKey).includes(depth);
}

/** One entry of a folder listing: `key` is the row key (see above). The caller's own payload rides along on `T`. */
export interface FolderTreeEntry {
	key: string;
	name: string;
	isFolder: boolean;
}

export type FolderTreeItem<T extends FolderTreeEntry> =
	| { kind: "row"; entry: T; level: number; depth: HierarchyDepth }
	| { kind: "more"; folderKey: string; level: number; more: number; limit: number };

export interface FolderTreeOptions<T extends FolderTreeEntry> {
	/** The key of the hierarchy's root folder (`folderRootKey`). */
	rootKey: string;
	/** The folder whose children are listed: a displayed sub-folder row, or the root. */
	fromKey: string;
	/** The hierarchy's depth slice (`ViewNode.depth[hierarchyId]`). */
	map: DepthMap | undefined;
	/** The direct children of a folder, hidden ones dropped and the folder's own sort applied: the cut comes after both. */
	list: (folderKey: string) => T[];
	/** How many rows a folder may draw now (`ROW_CAP`, plus any "Show 500 more" reveals). */
	limitFor: (folderKey: string) => number;
	/** True for a folded sub-folder: its own row shows, nothing under it is walked. Absent: nothing is folded. */
	isFolded?: (folderKey: string) => boolean;
	/** Indentation of the first row (0 for the rows right under `fromKey`). */
	level?: number;
}

/**
 * The rows a displayed folder lists, in draw order and as one flat list: each row, then (when its resolved depth lists
 * children and it is not folded) the rows under it, and last the folder's own "N more" marker when more than its limit
 * exist. Pure and lazy: a folder that resolves to Off, or is folded, is not listed at all (`list` is never called for
 * it), so an All levels setting on a large subtree reads only what is unfolded and draws at most the cap per folder.
 *
 * One level: `fromKey`'s direct children are listed and each of their folders resolves to Off, unless it has a setting
 * of its own. All levels: the whole subtree. Off lists nothing.
 */
export function listFolderTree<T extends FolderTreeEntry>(opts: FolderTreeOptions<T>): FolderTreeItem<T>[] {
	const out: FolderTreeItem<T>[] = [];
	const level = opts.level ?? 0;
	if (resolveDepth(opts.map, opts.rootKey, opts.fromKey) === "off") return out;
	const capped = capRows(opts.list(opts.fromKey), { limit: opts.limitFor(opts.fromKey) });
	for (const entry of capped.shown) {
		const depth = entry.isFolder ? resolveDepth(opts.map, opts.rootKey, entry.key) : "off";
		out.push({ kind: "row", entry, level, depth });
		if (entry.isFolder && depth !== "off" && !opts.isFolded?.(entry.key)) {
			out.push(...listFolderTree({ ...opts, fromKey: entry.key, level: level + 1 }));
		}
	}
	if (capped.more > 0) out.push({ kind: "more", folderKey: opts.fromKey, level, more: capped.more, limit: capped.limit });
	return out;
}
