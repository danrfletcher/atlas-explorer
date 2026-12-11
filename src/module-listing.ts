import { TFolder } from "obsidian";
import type { TAbstractFile, Vault } from "obsidian";

/**
 * The one listing of a module folder's direct children (PR-5 of "Hierarchies per item"). The Module contents
 * modal and a module's Disk hierarchy both build their rows from it, so neither keeps its own copy of the rules:
 * the same kinds (every file and folder, the `<Folder>/<Folder>.md` interface note included), the same promoted-
 * source skip, and the same hide list. Disk adds two exclusions on top, which the caller switches on through the
 * rules (`skipDotFolders`, `isExcluded`); with them off this is exactly what Module contents has always listed.
 *
 * Pure with respect to the vault: it reads `TFolder.children`, the same path every other folder listing takes, and
 * does nothing special for a symlink.
 */
export interface ModuleListingRules {
	/** The hide list's answer for one path (`AtlasPlugin.isModuleItemHidden`). */
	isHidden: (path: string) => boolean;
	/** True to drop hidden entries from the result (counted in `leftOut`); false to return them flagged `hidden`. */
	leaveHiddenOut: boolean;
	/** A folder that is a promoted source's root: it has its own place in the explorer, so it is not listed. */
	isPromotedRoot?: (path: string) => boolean;
	/** Disk only: skip folders whose name starts with a dot. */
	skipDotFolders?: boolean;
	/** Disk only: skip folders in the Atlas excluded-folders setting (`UnitIndex.isExcludedPath`). */
	isExcluded?: (path: string) => boolean;
}

export interface ListedEntry {
	entry: TAbstractFile;
	/** The hide list covers this entry (only ever true when hidden entries are not left out). */
	hidden: boolean;
}

export interface ModuleListing {
	entries: ListedEntry[];
	/** How many entries the hide list kept out of `entries`. */
	leftOut: number;
}

/** True for a folder whose own name starts with a dot (`.git`, `.obsidian`). */
export function isDotFolder(entry: TAbstractFile): boolean {
	return entry instanceof TFolder && entry.name.startsWith(".");
}

/** The direct children of `folder` that pass `rules`, in the vault's own order. */
export function listModuleEntries(folder: TFolder, rules: ModuleListingRules): ModuleListing {
	const entries: ListedEntry[] = [];
	let leftOut = 0;
	for (const child of folder.children) {
		if (child instanceof TFolder) {
			if (rules.isPromotedRoot?.(child.path)) continue;
			if (rules.skipDotFolders && isDotFolder(child)) continue;
			if (rules.isExcluded?.(child.path)) continue;
		}
		// A hidden folder takes its whole subtree with it: those rows are never built, so they keep their own flags
		// and unhiding the folder brings them back (the predicate itself answers true under a hidden folder).
		const hidden = rules.isHidden(child.path);
		if (hidden && rules.leaveHiddenOut) {
			leftOut++;
			continue;
		}
		entries.push({ entry: child, hidden });
	}
	return { entries, leftOut };
}

/** What the Disk hierarchy adds on top of the shared rules, plus the two it shares. */
export interface DiskListingRules {
	isHidden: (path: string) => boolean;
	isPromotedRoot?: (path: string) => boolean;
	/** `UnitIndex.isExcludedPath`: the Atlas excluded-folders setting (which also names the pool folder). */
	isExcluded: (path: string) => boolean;
}

/** The entries a module's Disk hierarchy lists: what Module contents lists for the module's folder (one level, the
 * interface note included), minus dot-folders and excluded folders, with the hide list left out. Empty when the
 * folder is not in the vault (deleted, renamed out from under the row, or not a folder). Read live from the vault's
 * own `TFolder.children` on every call, so nothing is cached and a created or deleted file shows at the next render. */
export function listDiskEntries(vault: Vault, modulePath: string, rules: DiskListingRules): TAbstractFile[] {
	const folder = vault.getAbstractFileByPath(modulePath);
	if (!(folder instanceof TFolder)) return [];
	return listModuleEntries(folder, {
		isHidden: rules.isHidden,
		leaveHiddenOut: true,
		isPromotedRoot: rules.isPromotedRoot,
		skipDotFolders: true,
		isExcluded: rules.isExcluded,
	}).entries.map((listed) => listed.entry);
}

/** The Disk rows of one module for one render (PR-6 of "Hierarchies per item"): the same listing as
 * `listDiskEntries`, but with Show hidden honoured and an optional row limit.
 *
 *  - `showHidden` off: hidden entries (and everything under a hidden folder) are left out and counted in `hiddenOut`.
 *    On: they stay in, flagged `hidden`, so the row can be drawn dimmed with Unhide in its menu.
 *  - `limit`: at most that many rows, taken after the hide filter and after the Disk order. A hidden entry that is
 *    left out was never a candidate for a slot, so with 520 children of which 30 are hidden and a limit of 500 all
 *    490 visible rows show and `more` is 0; with Show hidden on the 30 count again and `more` is 20. The explorer's
 *    500-row cap (a later PR) calls this with its own limit; `undefined` means no limit. */
export interface DiskRowsOptions {
	showHidden: boolean;
	limit?: number;
}

export interface DiskRows {
	rows: ListedEntry[];
	/** Entries the hide list kept out (always 0 when `showHidden` is on). */
	hiddenOut: number;
	/** Rows past `limit` that were not returned. */
	more: number;
}

export function listDiskRows(vault: Pick<Vault, "getAbstractFileByPath">, modulePath: string, rules: DiskListingRules, opts: DiskRowsOptions): DiskRows {
	const folder = vault.getAbstractFileByPath(modulePath);
	if (!(folder instanceof TFolder)) return { rows: [], hiddenOut: 0, more: 0 };
	const listing = listModuleEntries(folder, {
		isHidden: rules.isHidden,
		leaveHiddenOut: !opts.showHidden,
		isPromotedRoot: rules.isPromotedRoot,
		skipDotFolders: true,
		isExcluded: rules.isExcluded,
	});
	const flags = new Map(listing.entries.map((listed) => [listed.entry, listed.hidden] as const));
	const ordered = orderDiskEntries(listing.entries.map((listed) => listed.entry)).map((entry) => ({ entry, hidden: flags.get(entry) === true }));
	const limit = opts.limit === undefined ? ordered.length : Math.max(0, Math.floor(opts.limit));
	return { rows: ordered.slice(0, limit), hiddenOut: listing.leftOut, more: Math.max(0, ordered.length - limit) };
}

const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Disk's default order: folders first, then case-insensitive natural name order ("Item 2" before "Item 10"; names
 * with spaces, unicode or a leading underscore sort by the same rule). Two names that differ only by case both
 * show, ordered by their raw spelling so the order does not flip between renders. */
export function orderDiskEntries(entries: TAbstractFile[]): TAbstractFile[] {
	return [...entries].sort((a, b) => {
		const folderRank = Number(b instanceof TFolder) - Number(a instanceof TFolder);
		if (folderRank !== 0) return folderRank;
		const byName = NAME_COLLATOR.compare(a.name, b.name);
		if (byName !== 0) return byName;
		return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
	});
}
