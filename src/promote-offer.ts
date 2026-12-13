import { absolutePathOf, owningRoot, type SourceRootInfo } from "./source-roots";
import { SOURCES_FOLDER, isInSourcesFolder } from "./sources-path";
import { VAULT_SOURCE_NAME } from "./sources-links";

/**
 * PR-12 (G6, E10): where "Make its own source" and "Return to parent" are offered. Pure: the explorer asks, and
 * the menus and the promote action all use the same answer. Atlas-28 (G9): by right-click only; there is no drag.
 *
 * Only a folder can be made a source: a file, a free block, a block, an API/Folder/Table/CSV data-source row and a
 * View (bucket) row never get it. A source's own top folder (a source row) can't be promoted again, nor can
 * the vault itself: neither is a folder row. A folder row is offered in an Inbox section and in Module Contents.
 *
 * PR-3 (F4): a folder of a GitHub or Drive source is offered like any other, downloaded or not, at any depth and in
 * any remote source (a whole-account one, a single-repo or single-folder one added with `tephractl`, or a promoted
 * one): `canMakeOwnSource` reads only the path and the roots, never the disk. Module Contents of a remote folder
 * (`RemoteContentsModal`) is the `module-contents` surface.
 */
export type PromoteRowKind = "folder" | "file" | "block" | "free-block" | "data-source" | "bucket-row" | "section-header";
export type PromoteSurface = "inbox" | "module-contents" | "view";

export interface PromoteRow {
	kind: PromoteRowKind;
	/** The row's vault path (a folder's own path). For a header, ignored. */
	path: string;
	surface: PromoteSurface;
}

export interface PromoteContext {
	/** Where each listed source sits (`computeSourceRoots`). */
	roots: readonly SourceRootInfo[];
	/** A path Atlas keeps out of its units (the pool folder, an excluded folder). */
	isExcluded?: (path: string) => boolean;
}

/**
 * Whether `row` may be made a source of its own: a folder row, in the Inbox or Module Contents, that is not a
 * source's root and lies inside a listed source or the vault proper. Whether Tephra is online is a separate
 * question (`promoteMenuState`): this one is about the row.
 */
export function canMakeOwnSource(row: PromoteRow, context: PromoteContext): boolean {
	if (row.kind !== "folder" || row.surface === "view") return false;
	const path = row.path;
	if (path === "" || path.startsWith("/") || path.endsWith("/")) return false;
	if (context.isExcluded?.(path)) return false;
	if (context.roots.some((root) => root.vaultPath === path)) return false; // a source's own top folder: already a source
	if (path === SOURCES_FOLDER) return false;
	if (isInSourcesFolder(path)) return owningRoot(path, context.roots) !== null; // `Sources/x` with no listed source owns it: nothing to promote out of
	return true; // a folder of the vault proper, or of a promoted vault folder
}

/** The source a folder would leave: its owning source's name, or the vault (`notes`). */
export function parentSourceOf(path: string, roots: readonly SourceRootInfo[]): string {
	return owningRoot(path, roots)?.name ?? VAULT_SOURCE_NAME;
}

/** The folder's absolute path on disk, for Tephra's `root`: the owning source's root plus the rest, or the vault's. */
export function promoteRootPath(path: string, roots: readonly SourceRootInfo[], vaultPath: string | null): string | null {
	const owned = absolutePathOf(path, roots);
	if (owned !== null) return owned;
	if (isInSourcesFolder(path) || vaultPath === null || vaultPath === "") return null;
	return `${vaultPath.replace(/\/+$/, "")}/${path}`;
}

/** "Return to parent" belongs to a promoted source's row only: not the vault's, not a top-level source's. */
export function canReturnToParent(sectionName: string | null, roots: readonly SourceRootInfo[]): boolean {
	if (sectionName === null || sectionName === VAULT_SOURCE_NAME) return false;
	return roots.some((root) => root.name === sectionName && root.parent !== null);
}

export interface PromoteMenuState {
	/** Shown in the menu. */
	offered: boolean;
	/** Shown but greyed out, with the "Tephra offline" tooltip (E1/G13). Never queued. */
	disabled: boolean;
}

/** The menu item's state: only an offered item is shown, and it is disabled while Tephra isn't answering. */
export function promoteMenuState(offered: boolean, tephraOnline: boolean): PromoteMenuState {
	return { offered, disabled: offered && !tephraOnline };
}

/**
 * PR-2 (F6): a folder inside a GitHub or Drive source (a remote one, or a promoted remote one) is promoted by name,
 * not by a disk path: Tephra's `source.promote { name, source, folder }` takes the source that holds it and the
 * folder's path inside that source (`owner/repo`, `My Drive/Notes/2026`). Null for a folder anywhere else, and for a
 * remote source's own top folder (already a source). Whole path segments only.
 */
export function promoteRemoteFolder(path: string, roots: readonly SourceRootInfo[]): { source: string; folder: string } | null {
	const owner = owningRoot(path, roots);
	if (owner === null || owner.remote === undefined || !path.startsWith(`${owner.vaultPath}/`)) return null;
	return { source: owner.name, folder: path.slice(owner.vaultPath.length + 1) };
}
