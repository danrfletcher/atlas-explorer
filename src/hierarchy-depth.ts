import type { HierarchyDepth } from "./types";

/**
 * The depth rule of a Disk hierarchy and of every folder row shown under it (PR-7 of "Hierarchies per item", G7/G18).
 * Pure: it knows paths and one sparse map, nothing about Obsidian, the vault or the view tree, so the explorer, the
 * menu and the tests all ask the same function.
 *
 * Three states and no numbers (F3): `off`, `one` (One level), `all` (All levels). The rule, computed live and never
 * stamped onto a descendant:
 *  - a row's own setting applies to its subtree;
 *  - a row without one follows the NEAREST ancestor that has one (the hierarchy's root counts, `one` by default);
 *  - `all` shows the whole subtree, so a descendant that follows it resolves to `all`;
 *  - `one` shows the direct children and makes their folders `off`, unless a folder has its own setting;
 *  - `off` shows nothing under the row (its descendants resolve to `off` too, though nothing draws them).
 * The root of the hierarchy (a module's own Disk) is never `off`: it offers `one` (the default) or `all`.
 *
 * The map is one hierarchy's slice of `ViewNode.depth` (`depth[hierarchyId]`): row key (a vault path) to a state.
 * A row with no entry has no setting of its own.
 */

export type DepthMap = Readonly<Record<string, HierarchyDepth>>;

/** What a hierarchy's root resolves to while it has no setting of its own. */
export const DEFAULT_ROOT_DEPTH: Exclude<HierarchyDepth, "off"> = "one";

/** The states, in the order a menu lists them. */
export const DEPTH_STATES: readonly HierarchyDepth[] = ["off", "one", "all"];

/** What a state is called in the menu. No state is ever shown as a number. */
export const DEPTH_LABELS: Record<HierarchyDepth, string> = { off: "Off", one: "One level", all: "All levels" };

export function isHierarchyDepth(value: unknown): value is HierarchyDepth {
	return value === "off" || value === "one" || value === "all";
}

/** The parent of a vault path (`"A/B/C"` gives `"A/B"`; a top-level path gives `""`). */
export function parentPathOf(path: string): string {
	const slash = path.lastIndexOf("/");
	return slash < 0 ? "" : path.slice(0, slash);
}

/** Whether `path` is `root` or inside it. */
export function isWithinRoot(root: string, path: string): boolean {
	return path === root || path.startsWith(`${root}/`);
}

/** The setting the row holds itself (`undefined` when it has none). A value that is not one of the three states
 * counts as no setting: the map is plain stored data, and the loader drops anything else. */
export function ownDepthOf(map: DepthMap | undefined, rowPath: string): HierarchyDepth | undefined {
	if (!map || !Object.prototype.hasOwnProperty.call(map, rowPath)) return undefined;
	const value = map[rowPath];
	return isHierarchyDepth(value) ? value : undefined;
}

/** The root's own state: `one` or `all`, never `off` (a stored `off` on the root reads as the default). */
export function rootDepthOf(map: DepthMap | undefined, rootPath: string): Exclude<HierarchyDepth, "off"> {
	const own = ownDepthOf(map, rootPath);
	return own === "all" ? "all" : DEFAULT_ROOT_DEPTH;
}

/** The depth the row at `rowPath` resolves to, under the hierarchy rooted at `rootPath`. The root itself resolves to
 * `one` or `all`; a path outside the root resolves to `off` (it is not part of this hierarchy). */
export function resolveDepth(map: DepthMap | undefined, rootPath: string, rowPath: string): HierarchyDepth {
	if (rowPath === rootPath) return rootDepthOf(map, rootPath);
	if (!isWithinRoot(rootPath, rowPath)) return "off";
	const own = ownDepthOf(map, rowPath);
	if (own) return own;
	for (let at = parentPathOf(rowPath); at !== "" && isWithinRoot(rootPath, at); at = parentPathOf(at)) {
		const setting = at === rootPath ? rootDepthOf(map, rootPath) : ownDepthOf(map, at);
		if (!setting) continue;
		return setting === "all" ? "all" : "off";
	}
	// Nothing up to the root had a setting of its own, and the root's default is One level.
	return "off";
}

/** Whether a row at this resolved depth lists its children (and so can unfold). */
export function listsChildren(depth: HierarchyDepth): boolean {
	return depth !== "off";
}

/** Whether the row has a setting of its own that Reset would remove (G18). Never the root: its depth is the module
 * row's setting, and Reset is not offered on it. */
export function canResetDepth(map: DepthMap | undefined, rootPath: string, rowPath: string): boolean {
	return rowPath !== rootPath && ownDepthOf(map, rowPath) !== undefined;
}

/** The states a row's menu offers: a hierarchy's root offers One level and All levels only; a folder row offers all three. */
export function depthChoicesFor(rootPath: string, rowPath: string): readonly HierarchyDepth[] {
	return rowPath === rootPath ? ["one", "all"] : DEPTH_STATES;
}

/** What a row's menu shows: the states it offers, the one in effect (the resolved state, marked as current), and
 * whether Reset is offered. */
export interface DepthMenuModel {
	choices: readonly HierarchyDepth[];
	current: HierarchyDepth;
	showReset: boolean;
}

export function depthMenuModel(map: DepthMap | undefined, rootPath: string, rowPath: string): DepthMenuModel {
	return {
		choices: depthChoicesFor(rootPath, rowPath),
		current: resolveDepth(map, rootPath, rowPath),
		showReset: canResetDepth(map, rootPath, rowPath),
	};
}
