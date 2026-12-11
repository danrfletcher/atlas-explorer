import { App, Platform, TAbstractFile, TFile, TFolder } from "obsidian";
import { AtlasSettings, isCoveredByNoAutoPromote, normalizeNoAutoPromoteFolders } from "./settings";
import { isInSourcesFolder, skipsSourcesFolder, SOURCES_FOLDER } from "./sources-path";
import { excludeEntryMatcher } from "./source-excludes";
import { computeSourcePromotions, ResolvedLink, sourceModuleOf } from "./source-promotion";
import { isIndexedNote, isListedTephraSource, parseTephraId, TephraEdge, TephraPath } from "./tephra-backlinks";
import { getPromotedRoots, NOTES_SOURCE } from "./source-links";
import { owningSourceName } from "./inbox-sections";
import { AddedItem, DismissScope, Unit, UnitRef, rewritePathString, rewriteRefPath, unitRefKey, unitRefsEqual, unitToRef } from "./types";

/** One non-note Tephra edge with both ids already read (see `UnitIndex.setTephraEdges`). */
interface TephraLink {
	from: TephraPath;
	to: TephraPath;
	subpath: string;
}

/** PR-2: adds or removes `ref` from `list` by `unitRefKey` equality, returning a new array only when
 * membership actually changes (so callers can skip a no-op persist). */
function setRefMembership(list: UnitRef[], ref: UnitRef, value: boolean): UnitRef[] {
	const present = list.some((existing) => unitRefsEqual(existing, ref));
	if (value === present) return list;
	return value ? [...list, ref] : list.filter((existing) => !unitRefsEqual(existing, ref));
}

/** PR-1.S1: `data.json` is hand-editable, so an `addedItems` entry with a missing ref, an unknown
 * kind, or a non-string path is skipped by every reader rather than allowed to throw. */
function isUsableAddedItem(item: AddedItem): boolean {
	const ref = item?.ref;
	return !!ref && (ref.kind === "file" || ref.kind === "folder" || ref.kind === "block") && typeof ref.path === "string";
}

/** PR-1.S1 R3: true for a vault-root path (no `/`). Only vault-root folders are base units (README
 * "Only vault-root folders are base units"), so a folder rewritten onto one of these paths is no
 * longer an addable item — it already surfaces as a `folder-unit` with its own placement. */
function isRootFolderPath(path: string): boolean {
	return !path.includes("/");
}

/** True when `itemPath` is `hiddenPath` or lives under it (hiding a folder hides what it holds). */
function isPathHiddenBy(itemPath: string, hiddenPath: string): boolean {
	return itemPath === hiddenPath || itemPath.startsWith(`${hiddenPath}/`);
}

/** `data.json` is hand-editable: keeps only string-array values under string keys, dropping anything
 * else (and duplicate or empty entries) rather than letting a bad shape throw later. */
export function sanitizeHiddenModuleItems(raw: unknown): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const [modulePath, items] of Object.entries(raw as Record<string, unknown>)) {
		if (!Array.isArray(items)) continue;
		const paths = Array.from(new Set(items.filter((item): item is string => typeof item === "string" && item.length > 0)));
		if (paths.length > 0) out[modulePath] = paths;
	}
	return out;
}

/** The Show hidden choice (Module contents, PR-4 of "Hierarchies per item"): view id -> module path -> true.
 * Only a real `true` counts, so off is simply absent, and a missing key, a non-object or a hand-edited
 * non-boolean value all read as off everywhere rather than throwing. A key for a module or view that no
 * longer exists is kept as it is (nothing looks it up) and costs nothing. */
export function sanitizeShowHiddenModules(raw: unknown): Record<string, Record<string, true>> {
	const out: Record<string, Record<string, true>> = {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
	for (const [viewId, modules] of Object.entries(raw as Record<string, unknown>)) {
		if (!modules || typeof modules !== "object" || Array.isArray(modules)) continue;
		const on: Record<string, true> = {};
		for (const [modulePath, value] of Object.entries(modules as Record<string, unknown>)) if (value === true) on[modulePath] = true;
		if (Object.keys(on).length > 0) out[viewId] = on;
	}
	return out;
}

/**
 * In-memory index of every unit in the vault (F2). Rebuilt fully on load, then kept current by
 * two separate incremental paths: vault structure events (create/delete/rename — cheap, O(1) per
 * file) and metadataCache's `resolved` event (recomputes the promoted-* overlay from the link
 * graph — proportional to link count, not full file/folder re-listing). Both paths are timed and
 * logged at debug level so the F2/F11 performance ACs can be checked against real numbers rather
 * than a guess.
 */
export class UnitIndex {
	private folderUnits = new Map<string, Unit>();
	private baseFileUnits = new Map<string, Unit>(); // root-file, free-block
	private promotedFiles = new Map<string, Unit>();
	private promotedFolders = new Map<string, Unit>();
	private promotedBlocks = new Map<string, Unit>();
	/** PR-4 (G1): the pop-out rule inside each Tephra source: a deeper file linked from outside its own
	 * top-level folder, in the same source, is a `promoted-*` unit with a `Sources/<name>/…` path. Derived
	 * from the link graph on every `computePromotions`, never stored, and empty unless `skipsSources()`. */
	private sourcePromoted = new Map<string, Unit>();
	/** PR-8 (G12): Tephra's last answer for the links Obsidian can't read (code comments, PDFs, Office files),
	 * kept in memory only: never persisted, never written to disk. It is replaced whole by `setTephraEdges` and
	 * emptied by `clearTephraEdges`; a failed call leaves it as it was, so promotions don't flicker when Tephra
	 * drops. Only edges into a source are kept, with their ids read once (R2) and repeats dropped; which of them
	 * count is decided on every `computePromotions`. */
	private tephraLinks: TephraLink[] = [];
	/** PR-4 (T1): every ref any Folder source currently manages (`ViewsManager.getFolderSourceManagedRefs`),
	 * lifted into the same `promoted-*` shape a manual/link promotion gets — so a Folder-source child
	 * (an ordinary nested file/folder, never a vault-root folder) resolves through `getUnits()`/
	 * `ExplorerView.resolveRef`'s normal lookup instead of falling through to the missing-ref fallback.
	 * Kept separate from `manualPromotions` (never persisted as one — `main.ts` only ever persists
	 * `getManualPromotions()`) since this set is derived fresh from the current view tree on every
	 * change, not a standing user choice. */
	private folderSourceUnits = new Map<string, Unit>();
	private manualPromotions: UnitRef[];
	/** PR-2: per-view dismiss state — view id -> dismissed refs for that view. A global dismiss is
	 * never enumerated into these; see `dismissedGlobal`. */
	private dismissedByView: Map<string, UnitRef[]>;
	/** PR-2: the single cross-view dismiss set written when dismissing from Global view. */
	private dismissedGlobal: UnitRef[];
	/** PR-2: units manually added to the inbox via "+" — distinct from `manualPromotions`. */
	private addedItems: AddedItem[];
	/** PR-2 (G2): per module path, the vault paths of items inside it that the user has hidden from the
	 * Module Contents modal. Pure plugin state: nothing on disk changes, and placed units are untouched.
	 * A hidden item that only a link promoted is kept out of the inbox (`isSuppressedFromInbox`). */
	private hiddenModuleItems: Record<string, string[]>;
	private changeListeners = new Set<() => void>();
	/** Paths whose units are kept out of `getUnits` (a count each, so overlapping holds are safe). */
	private held = new Map<string, number>();
	/** R2: memoises `normalizeNoAutoPromoteFolders` by the settings array's own identity, so the
	 * per-unit inbox filter (`isLinkOnlyInNoAutoPromoteFolder`) normalises once per settings change
	 * rather than once per unit per render. Every writer replaces the array rather than mutating it
	 * in place (load, the settings-tab save, and the rename rewrite all assign a fresh array), so
	 * reference equality is a safe cache key. */
	private noAutoPromoteFoldersCache: { raw: string[]; poolFolder: string; normalized: string[] } | null = null;

	constructor(
		private app: App,
		private settings: AtlasSettings,
		manualPromotions: UnitRef[],
		dismissedByView: Record<string, UnitRef[]> = {},
		dismissedGlobal: UnitRef[] = [],
		addedItems: AddedItem[] = [],
		hiddenModuleItems: Record<string, string[]> = {}
	) {
		this.manualPromotions = manualPromotions;
		this.hiddenModuleItems = sanitizeHiddenModuleItems(hiddenModuleItems);
		this.dismissedByView = new Map(Object.entries(dismissedByView));
		this.dismissedGlobal = dismissedGlobal;
		this.addedItems = addedItems;
	}

	onChange(cb: () => void): () => void {
		this.changeListeners.add(cb);
		return () => this.changeListeners.delete(cb);
	}

	/** PR-3.F1 (R4 review): a public wrapper over the same exclusion rule `classifyBaseUnits`/
	 * `topLevelFolderFor` already apply — so the `add_node` MCP tool can refuse a path inside an
	 * excluded folder without re-reading `excludedFolders`/`poolFolder` itself and risking drift from
	 * this class's own rule. */
	isExcludedPath(path: string): boolean {
		return this.isExcluded(path);
	}

	/** PR-3.F1 (R4 review): a public wrapper over `interfaceNoteFolderFor`'s own "is this file's
	 * folder's interface note" check — AGENTS.md: a bare `Foo/Foo.md` is not a unit ref, so `add_node`
	 * must refuse it the same way this class already never counts it as one. */
	isInterfaceNoteFile(file: TFile): boolean {
		return this.interfaceNoteFolderFor(file) !== null;
	}

	private notifyChange(): void {
		for (const cb of this.changeListeners) cb();
	}

	getUnits(): Unit[] {
		const usableAdded = this.addedItems.filter(isUsableAddedItem);
		const addedRefKeys = new Set(usableAdded.map((item) => unitRefKey(item.ref)));
		// R3: "added" is a terminal state later promotion passes never rewrite (spec edge case) — a
		// promoted-file unit for a path that was manually added is dropped here so the "added" badge
		// keeps surfacing instead of flipping to "promoted" once the file is also auto-/manually
		// promoted. This covers both auto-promotion and manual promotion, since both land in
		// `promotedFiles` (see `applyManualPromotions`).
		// PR-1.S1 (G8): the same terminal rule for folders — an added-folder suppresses any promoted-folder
		// (link, Module Contents promote-and-place, or Folder source) with the same key, so the folder is
		// always one row and keeps "added".
		// PR-4 R12 fix: `promotedFiles`/`promotedFolders`/`promotedBlocks` key by a bare path (or
		// `path#subpath`), while `folderSourceUnits` keys by `unitRefKey` (`setFolderSourceRefs`) — two
		// different formats, so a ref that's both link-/manually-promoted and Folder-source-managed
		// wouldn't collide in either Map and would otherwise survive into `base` twice. Compare by
		// `unitRefKey` on the resolved ref instead of relying on either Map's own key shape.
		const promotedRefKeys = new Set(
			[...this.promotedFiles.values(), ...this.promotedFolders.values(), ...this.promotedBlocks.values(), ...this.sourcePromoted.values()].map((unit) =>
				unitRefKey(unitToRef(unit))
			)
		);
		const base = [
			...this.folderUnits.values(),
			...this.baseFileUnits.values(),
			...this.promotedFiles.values(),
			...this.promotedFolders.values(),
			...this.promotedBlocks.values(),
			...this.sourcePromoted.values(),
			// Folder-source units sit in `base` so the R3 and R1 rules below treat them like any other promoted unit.
			...Array.from(this.folderSourceUnits.values()).filter((unit) => !promotedRefKeys.has(unitRefKey(unitToRef(unit)))),
		].filter((unit) => {
			if (unit.type !== "promoted-file" && unit.type !== "promoted-folder") return true;
			return !addedRefKeys.has(unitRefKey(unitToRef(unit)));
		});
		// R1 (E4): dedup the added-file overlay by *file-kind ref*, not by bare path — a promoted-block
		// unit's `.path` is its containing file's path (it's still kind "block" per `unitToRef`), so it
		// must never shadow that same file's own added-file row. Only a unit that is itself a file-kind
		// ref (root-file, free-block, promoted-file) is "the file already present as a unit" here.
		const knownFileRefKeys = new Set(
			base.filter((unit) => unitToRef(unit).kind === "file").map((unit) => unitRefKey(unitToRef(unit)))
		);
		const added: Unit[] = usableAdded
			.filter((item) => item.ref.kind === "file" && !knownFileRefKeys.has(unitRefKey(item.ref)))
			.map((item) => ({ type: "added-file", path: item.ref.path }));
		// PR-1.S1 (G2): one row per added folder, however many duplicate entries `addedItems` holds.
		const addedFolderKeys = new Set<string>();
		const addedFolders: Unit[] = [];
		for (const item of usableAdded) {
			if (item.ref.kind !== "folder" || addedFolderKeys.has(unitRefKey(item.ref))) continue;
			addedFolderKeys.add(unitRefKey(item.ref));
			addedFolders.push({ type: "added-folder", path: item.ref.path });
		}
		const all = [...base, ...added, ...addedFolders];
		return this.held.size === 0 ? all : all.filter((unit) => !this.held.has(unit.path));
	}

	/** PR-4 (T1): replaces the whole set of Folder-source-managed refs with `refs` (the caller —
	 * `main.ts`, fed by `ViewsManager.getFolderSourceManagedRefs` — always passes the complete
	 * current list), so a ref no longer managed by any source drops out on its own rather than
	 * needing an explicit remove call. */
	setFolderSourceRefs(refs: UnitRef[]): void {
		const next = new Map<string, Unit>();
		for (const ref of refs) {
			const topLevelFolder = this.topLevelFolderFor(ref.path) ?? "";
			if (ref.kind === "file") {
				next.set(`file:${ref.path}`, { type: "promoted-file", path: ref.path, topLevelFolder });
			} else if (ref.kind === "folder") {
				next.set(`folder:${ref.path}`, { type: "promoted-folder", path: ref.path, topLevelFolder });
			} else {
				next.set(`block:${ref.path}#${ref.subpath}`, { type: "promoted-block", path: ref.path, subpath: ref.subpath });
			}
		}
		// PR-2 (S3): the same refs again change nothing a listener could show, so nobody is told. A ref
		// whose unit changed (e.g. its top-level folder) or a ref added or dropped is a change.
		const prev = this.folderSourceUnits;
		let same = prev.size === next.size;
		if (same) {
			for (const [key, unit] of next) {
				const old = prev.get(key);
				if (!old || JSON.stringify(old) !== JSON.stringify(unit)) {
					same = false;
					break;
				}
			}
		}
		this.folderSourceUnits = next;
		if (!same) this.notifyChange();
	}

	/** Keeps the unit at `path` out of `getUnits` until the returned release is called (once; extra
	 * calls do nothing). The index itself still updates from vault events, so nothing is lost: Create
	 * uses this so a folder or file it is still setting up is not listed as unplaced before its view
	 * node has been swapped in. Release tells listeners, so views redraw with the unit visible. */
	holdUnit(path: string): () => void {
		this.held.set(path, (this.held.get(path) ?? 0) + 1);
		let released = false;
		return () => {
			if (released) return;
			released = true;
			const left = (this.held.get(path) ?? 1) - 1;
			if (left > 0) this.held.set(path, left);
			else this.held.delete(path);
			this.notifyChange();
		};
	}

	getManualPromotions(): UnitRef[] {
		return this.manualPromotions;
	}

	/** F3 will call this from the drag-to-promote action; wired up now since F2 owns the storage/data-model AC. */
	addManualPromotion(ref: UnitRef): void {
		if (this.manualPromotions.some((existing) => unitRefsEqual(existing, ref))) return;
		this.manualPromotions.push(ref);
		this.computePromotions();
	}

	removeManualPromotion(ref: UnitRef): void {
		this.manualPromotions = this.manualPromotions.filter((existing) => !unitRefsEqual(existing, ref));
		this.computePromotions();
	}

	getDismissedByView(): Record<string, UnitRef[]> {
		return Object.fromEntries(this.dismissedByView);
	}

	getDismissedGlobal(): UnitRef[] {
		return this.dismissedGlobal;
	}

	getAddedItems(): AddedItem[] {
		return this.addedItems;
	}

	/** `"global"` only ever reads the single cross-view set. `"view"` reads that view's own set, but
	 * also reads true if `ref` was dismissed globally — a global dismiss reads as dismissed from every
	 * view's perspective without needing an entry in every view's own map. The fallback runs one way
	 * only: a view-scoped dismiss never makes `isDismissed(ref, "global")` true. */
	isDismissed(ref: UnitRef, scope: "global"): boolean;
	isDismissed(ref: UnitRef, scope: "view", viewId: string): boolean;
	isDismissed(ref: UnitRef, scope: DismissScope, viewId?: string): boolean {
		if (scope === "global") return this.dismissedGlobal.some((existing) => unitRefsEqual(existing, ref));
		if (this.dismissedGlobal.some((existing) => unitRefsEqual(existing, ref))) return true;
		const viewSet = viewId ? this.dismissedByView.get(viewId) : undefined;
		return !!viewSet && viewSet.some((existing) => unitRefsEqual(existing, ref));
	}

	setDismissed(ref: UnitRef, scope: "global", value: boolean): void;
	setDismissed(ref: UnitRef, scope: "view", value: boolean, viewId: string): void;
	setDismissed(ref: UnitRef, scope: DismissScope, value: boolean, viewId?: string): void {
		if (scope === "global") {
			this.dismissedGlobal = setRefMembership(this.dismissedGlobal, ref, value);
			return;
		}
		if (!viewId) return;
		const next = setRefMembership(this.dismissedByView.get(viewId) ?? [], ref, value);
		if (next.length === 0) this.dismissedByView.delete(viewId);
		else this.dismissedByView.set(viewId, next);
	}

	isAdded(ref: UnitRef): boolean {
		return this.addedItems.some((item) => isUsableAddedItem(item) && unitRefsEqual(item.ref, ref));
	}

	/** True when `unit` is promoted only because a link or embed reaches it, and its path sits under a
	 * folder listed in `noAutoPromoteFolders`. Manual promotions and "added" items are never blocked.
	 * The inbox lists read it through `isSuppressedFromInbox`: promotion itself is unchanged, so
	 * placed items keep resolving. */
	isLinkOnlyInNoAutoPromoteFolder(unit: Unit): boolean {
		if (!isCoveredByNoAutoPromote(unit.path, this.getNormalizedNoAutoPromoteFolders())) return false;
		return this.isLinkOnlyPromotion(unit);
	}

	/** PR-1 (G1): the classification helper. True when `unit` is a promoted-* unit that no user choice
	 * backs: not in `manualPromotions` and not an `addedItems` entry, so only a link or embed (or a
	 * Folder source's managed ref) put it in the index. Never true for base units (folders, root
	 * files, free blocks) or for `added-*` units. */
	isLinkOnlyPromotion(unit: Unit): boolean {
		if (unit.type !== "promoted-file" && unit.type !== "promoted-folder" && unit.type !== "promoted-block") return false;
		const ref = unitToRef(unit);
		if (this.isAdded(ref)) return false;
		return !this.manualPromotions.some((manual) => unitRefsEqual(manual, ref));
	}

	/** PR-1 (G1): the one inbox rule both inbox lists read. While `settings.autoPromotion` is off every
	 * link-only promoted unit is kept out, whatever folder it sits in (this global suppression takes
	 * precedence over `noAutoPromoteFolders`). While it is on, link-only units under a
	 * `noAutoPromoteFolders` entry are kept out, and so is a link-only unit the user hid inside a module
	 * (PR-2, `isModuleItemHidden`). Manual promotions, "added" items and placed units are never kept out
	 * by a hide. Read live on every call, so flipping the setting or a hide takes effect on the next
	 * render with no index rebuild; promotion itself is unchanged, so placed units keep resolving. */
	isSuppressedFromInbox(unit: Unit): boolean {
		if (!this.settings.autoPromotion) return this.isLinkOnlyPromotion(unit);
		if (this.isLinkOnlyPromotion(unit) && this.isModuleItemHidden(unit.path)) return true;
		return this.isLinkOnlyInNoAutoPromoteFolder(unit);
	}

	/** PR-2 (G2): a copy of the hidden-item record, one path list per module that has any. */
	getHiddenModuleItems(): Record<string, string[]> {
		return Object.fromEntries(Object.entries(this.hiddenModuleItems).map(([modulePath, items]) => [modulePath, [...items]]));
	}

	/** PR-2 (G2): whether `path` is itself hidden in some module, or sits under a hidden folder. */
	isModuleItemHidden(path: string): boolean {
		return Object.values(this.hiddenModuleItems).some((items) => items.some((hidden) => isPathHiddenBy(path, hidden)));
	}

	/** The hidden-list entry (in any module) that hides `path`: `path` itself or the nearest folder above
	 * it, or null when nothing does. This is the `isModuleItemHidden` rule with its reason attached, so
	 * a module opened directly can say why everything in it is kept out of the inbox. */
	findHiddenCover(path: string): string | null {
		let best: string | null = null;
		for (const items of Object.values(this.hiddenModuleItems)) {
			for (const hidden of items) {
				if (isPathHiddenBy(path, hidden) && (best === null || hidden.length > best.length)) best = hidden;
			}
		}
		return best;
	}

	/** Whether `itemPath` itself is on the hidden list of any module. This is what the eye button shows:
	 * the flags are stored per module, but a hide made while viewing `Mod` also applies to the same item
	 * seen through its added sub-folder module `Mod/sub` (`isModuleItemHidden` reads every module), so the
	 * eye must read every module too or it would disagree with the inbox. */
	isItemHiddenInAnyModule(itemPath: string): boolean {
		return Object.values(this.hiddenModuleItems).some((items) => items.includes(itemPath));
	}

	/** Unhides `itemPath` in every module that lists it, in one change notification. Returns whether
	 * anything changed; the caller persists. */
	unhideItemEverywhere(itemPath: string): boolean {
		let changed = false;
		for (const [modulePath, items] of Object.entries(this.hiddenModuleItems)) {
			if (!items.includes(itemPath)) continue;
			changed = true;
			const next = items.filter((path) => path !== itemPath);
			if (next.length === 0) delete this.hiddenModuleItems[modulePath];
			else this.hiddenModuleItems[modulePath] = next;
		}
		if (changed) this.notifyChange();
		return changed;
	}

	/** PR-2 (G2): hides or unhides `itemPath` inside `modulePath` (exact path, not its descendants). Only
	 * the in-memory record changes; the caller persists. Listeners are told, so the inbox redraws.
	 * Returns whether anything changed — an unhide of a path that was not hidden is a no-op. */
	setModuleItemHidden(modulePath: string, itemPath: string, hidden: boolean): boolean {
		const current = this.hiddenModuleItems[modulePath] ?? [];
		const present = current.includes(itemPath);
		if (present === hidden) return false;
		const next = hidden ? [...current, itemPath] : current.filter((path) => path !== itemPath);
		if (next.length === 0) delete this.hiddenModuleItems[modulePath];
		else this.hiddenModuleItems[modulePath] = next;
		this.notifyChange();
		return true;
	}

	/** PR-2 (G2): a deleted file or folder (and everything under it) leaves the hidden record, and so
	 * does a deleted module's whole entry. Returns whether anything was removed; the caller persists. */
	pruneHiddenModuleItems(deletedPath: string): boolean {
		let changed = false;
		const next: Record<string, string[]> = {};
		for (const [modulePath, items] of Object.entries(this.hiddenModuleItems)) {
			if (isPathHiddenBy(modulePath, deletedPath)) {
				changed = true;
				continue;
			}
			const kept = items.filter((path) => !isPathHiddenBy(path, deletedPath));
			if (kept.length !== items.length) changed = true;
			if (kept.length > 0) next[modulePath] = kept;
		}
		if (changed) this.hiddenModuleItems = next;
		return changed;
	}

	/** PR-2 (G2): follows a rename or move — the module key and every hidden path are rewritten by exact
	 * path or `oldPath/` prefix. An item that is moved out of its module no longer belongs to it, so its
	 * entry is dropped rather than left pointing outside. Exception: a child's rename event can arrive
	 * before its parent folder's, so the module key is still the old one here. A module folder that no
	 * longer exists at its key was renamed (its own event follows and re-keys it), so the item is kept at
	 * its rewritten path rather than treated as moved out. Returns whether anything changed; the caller
	 * persists. */
	rewriteHiddenModuleItems(oldPath: string, newPath: string): boolean {
		let changed = false;
		const next: Record<string, string[]> = {};
		for (const [modulePath, items] of Object.entries(this.hiddenModuleItems)) {
			const newModule = rewritePathString(modulePath, oldPath, newPath);
			const rewritten = items.map((path) => rewritePathString(path, oldPath, newPath));
			const moduleRenamedAway = !this.app.vault.getAbstractFileByPath(newModule);
			const kept = Array.from(new Set(rewritten.filter((path) => moduleRenamedAway || path.startsWith(`${newModule}/`))));
			if (newModule !== modulePath || kept.length !== items.length || kept.some((path, i) => path !== items[i])) changed = true;
			if (kept.length === 0) continue;
			next[newModule] = [...(next[newModule] ?? []), ...kept.filter((path) => !(next[newModule] ?? []).includes(path))];
		}
		if (changed) this.hiddenModuleItems = next;
		return changed;
	}

	/** R2: the memoised read side of `noAutoPromoteFoldersCache` — recomputes only when the settings
	 * array or pool folder has actually changed since the last call. */
	private getNormalizedNoAutoPromoteFolders(): string[] {
		const raw = this.settings.noAutoPromoteFolders;
		const poolFolder = this.settings.poolFolder;
		const cache = this.noAutoPromoteFoldersCache;
		if (cache && cache.raw === raw && cache.poolFolder === poolFolder) return cache.normalized;
		const normalized = normalizeNoAutoPromoteFolders(raw, poolFolder);
		this.noAutoPromoteFoldersCache = { raw, poolFolder, normalized };
		return normalized;
	}

	/** No corresponding "unmark added" — per F1, dismiss is still the only removal write for every
	 * inbox item regardless of how it got there, including one added via "+"; the inbox menu's
	 * "Remove" label for added rows (Polish R1, PR-4 finding) overrides only the label, not this.
	 * Accepts a folder ref (PR-1.S1, G2) as well as a file ref. Adds to the in-memory list only: the
	 * caller persists. */
	markAdded(ref: UnitRef): void {
		if (this.isAdded(ref)) return;
		this.addedItems.push({ ref, tag: "added" });
	}

	/** PR-1.F2 (G10): drops the `addedItems` entry for `ref` (file or folder kind) and nothing else —
	 * other entries and every dismissal are left as they are, and an unknown ref is a no-op. Only the
	 * inbox's "(missing)" Remove calls this. Changes the in-memory list only: the caller persists. */
	removeAdded(ref: UnitRef): void {
		this.addedItems = this.addedItems.filter((item) => !(isUsableAddedItem(item) && unitRefsEqual(item.ref, ref)));
	}

	/** Create Module on a root file: a manual promotion of the file becomes one of the new module
	 * (folder) instead. Also catches the interface-note path `<folder>/<folder>.md`, in case the
	 * rename hook ran first; a result equal to the new folder ref is dropped if already present
	 * (other entries are never deduped). Returns how many promotions changed;
	 * the caller persists (data-only, never touches disk). */
	convertManualPromotionToModule(filePath: string, folderPath: string): number {
		const folderRef: UnitRef = { kind: "folder", path: folderPath };
		const interfacePath = `${folderPath}/${folderPath.split("/").pop()}.md`;
		let changed = 0;
		const next: UnitRef[] = [];
		for (const ref of this.manualPromotions) {
			const matches = ref.kind === "file" && (ref.path === filePath || ref.path === interfacePath);
			const candidate = matches ? folderRef : ref;
			if (matches) changed++;
			if (unitRefsEqual(candidate, folderRef) && next.some((existing) => unitRefsEqual(existing, folderRef))) continue;
			next.push(candidate);
		}
		if (changed === 0) return 0;
		this.manualPromotions = next;
		this.computePromotions();
		return changed;
	}

	/** R3-1: with the Tephra toggle on (desktop), `Sources/` belongs to Tephra's links, not to the vault: this
	 * index never makes it a module, never promotes a file into or out of it, and never lists a manual
	 * promotion under it. With the toggle off a real folder called `Sources` is an ordinary module. */
	private skipsSources(): boolean {
		return skipsSourcesFolder(this.settings, Platform.isMobile);
	}

	private isExcludedBySources(path: string): boolean {
		return isInSourcesFolder(path) && this.skipsSources();
	}

	/** PR-12 (G6, R2): `path` is inside a promoted source's folder that lies in the vault proper (`Projects/Atlas`
	 * made `[atlas]`), not under `Sources/`. Such a folder is its own source: the pop-out rule reads it by the
	 * per-source rule, as it does a `Sources/<name>/…` path. A promoted folder under `Sources/` is already covered
	 * by `isExcludedBySources`. Always false with the Tephra toggle off (no promoted roots are shown then). */
	private isInPromotedVaultFolder(path: string): boolean {
		if (!this.skipsSources()) return false;
		for (const root of getPromotedRoots()) {
			if (!isInSourcesFolder(root.vaultPath) && (path === root.vaultPath || path.startsWith(`${root.vaultPath}/`))) return true;
		}
		return false;
	}

	/** A path the per-source pop-out rule owns: under `Sources/`, or inside a promoted vault folder (R2). */
	private isSourcePath(path: string): boolean {
		return this.isExcludedBySources(path) || this.isInPromotedVaultFolder(path);
	}

	/** A path (folder or file) is excluded unless it's inside the pool folder — the pool folder
	 * itself is excluded from being a folder-unit, but its contents are never excluded as files.
	 * `Sources/` is excluded as a whole while the Tephra toggle is on (R3-1). */
	private isExcluded(path: string): boolean {
		const poolFolder = this.settings.poolFolder;
		if (path.startsWith(`${poolFolder}/`)) return false;
		if (isInSourcesFolder(path) && this.skipsSources()) return true;
		return this.isInExcludedFolder(path);
	}

	/** `path` is, or lives under, an `excludedFolders` entry. Applies to `Sources/<name>/…` paths as to any vault path (G12). */
	private isInExcludedFolder(path: string): boolean {
		return this.settings.excludedFolders.some((excluded) => path === excluded || path.startsWith(`${excluded}/`));
	}

	/** The top-level folder-unit containing `path`, or null if `path` is at vault root, in the
	 * pool folder, or inside an excluded folder — all of which mean "not inside any folder-unit".
	 * PR-8 (G12): with Tephra on, a path under `Sources/` is source-aware: its module is
	 * `Sources/<name>/<top>` for the longest listed source root, and a file at a source's root (or under no
	 * listed source) has none. */
	private topLevelFolderFor(path: string): string | null {
		if (this.isSourcePath(path)) return path === SOURCES_FOLDER ? null : sourceModuleOf(path, this.sourceNamesInVault());
		const slash = path.indexOf("/");
		if (slash === -1) return null;
		const top = path.slice(0, slash);
		return this.isExcluded(top) ? null : top;
	}

	private interfaceNoteFolderFor(file: TFile): string | null {
		const parent = file.parent;
		if (!parent || parent.isRoot()) return null;
		if (file.name === `${parent.name}.md`) return parent.path;
		if (this.settings.interfaceNoteAcceptAltNames && (file.name === "index.md" || file.name === "README.md")) {
			return parent.path;
		}
		return null;
	}

	/** Full rebuild: base classification (folders, root files, free blocks) + the promoted-* overlay. Runs on load. */
	rebuild(): void {
		const start = performance.now();
		this.classifyBaseUnits();
		this.computePromotions();
		const elapsed = performance.now() - start;
		const units = this.getUnits();
		const counts: Record<string, number> = {};
		for (const unit of units) counts[unit.type] = (counts[unit.type] ?? 0) + 1;
		console.debug(`[Atlas] full index rebuild in ${elapsed.toFixed(1)}ms (${units.length} units) ${JSON.stringify(counts)}`);
	}

	private classifyBaseUnits(): void {
		const folderUnits = new Map<string, Unit>();
		const baseFileUnits = new Map<string, Unit>();

		for (const child of this.app.vault.getRoot().children) {
			if (child instanceof TFolder) {
				if (this.isExcluded(child.path)) continue;
				folderUnits.set(child.path, { type: "folder-unit", path: child.path });
			} else if (child instanceof TFile) {
				baseFileUnits.set(child.path, { type: "root-file", path: child.path });
			}
		}

		const poolFolder = this.settings.poolFolder;
		for (const file of this.app.vault.getFiles()) {
			if (file.extension === "md" && file.parent?.path === poolFolder) {
				baseFileUnits.set(file.path, { type: "free-block", path: file.path });
			}
		}

		this.folderUnits = folderUnits;
		this.baseFileUnits = baseFileUnits;
	}

	/** Recomputes promoted-file / promoted-folder / promoted-block from the current link graph.
	 * Reuses the already-current folder/file base classification, so this alone is the incremental
	 * path fired from metadataCache's `resolved` event — it never re-lists the vault. */
	private computePromotions(): void {
		const start = performance.now();
		const promotedFiles = new Map<string, Unit>();
		const promotedFolders = new Map<string, Unit>();
		const promotedBlocks = new Map<string, Unit>();
		let linkCount = 0;
		const sourceLinks: ResolvedLink[] = [];
		const sourceNames = this.skipsSources() ? this.sourceNamesInVault() : [];

		// Single pass over every file's link/embed cache. A reference with a subpath (`#^id` or
		// `#Heading`) promotes only the block, never its containing file — a link to one paragraph
		// isn't a link to the whole note. Only a subpath-less reference can promote the file/folder.
		for (const file of this.app.vault.getMarkdownFiles()) {
			if (this.isSourcePath(file.path)) {
				// R3-1: nothing under `Sources/` (or inside a promoted vault folder, R2) promotes into or out of the vault's own units. Its links are
				// read for the per-source pop-out rule instead (`computeSourcePromotions` below).
				this.collectSourceLinks(file, sourceLinks);
				continue;
			}
			if (this.isExcluded(file.path)) continue;
			const cache = this.app.metadataCache.getFileCache(file);
			if (!cache) continue;
			const sourceTop = this.topLevelFolderFor(file.path);

			for (const ref of [...(cache.links ?? []), ...(cache.embeds ?? []), ...(cache.frontmatterLinks ?? [])]) {
				linkCount++;
				const hashIndex = ref.link.indexOf("#");
				const linkpath = hashIndex === -1 ? ref.link : ref.link.slice(0, hashIndex);
				const subpath = hashIndex === -1 ? "" : ref.link.slice(hashIndex + 1);
				const destPath = linkpath ? this.app.metadataCache.getFirstLinkpathDest(linkpath, file.path)?.path : file.path;
				if (!destPath || destPath === file.path) continue; // unresolved, or "from another file" fails
				if (this.isSourcePath(destPath)) {
					// PR-8 (G12): a vault note's link into a source is a link from outside it; the vault section
					// itself never changes (R3-1). This file already passed the vault-side exclusions above.
					sourceLinks.push({ from: file.path, to: destPath, subpath });
					continue;
				}
				if (this.isExcluded(destPath)) continue;

				// The same-module check applies to every reference the same way, subpath or not — a
				// block reference from inside the same module is exactly as "not outside it" as a
				// plain file link from inside the same module would be, so it must run before the
				// subpath branch decides whether to promote the block. Having no module of your own
				// (vault-root files, pool free blocks) is not the same as sharing a module, so the
				// `=== null` guard keeps a null targetTop from ever matching a null sourceTop here:
				// a block reference between two such module-less files still promotes, exactly as it
				// did before this PR; see the R3/R5 tests for that edge case.
				const targetTop = this.topLevelFolderFor(destPath);
				if (targetTop !== null && targetTop === sourceTop) continue; // only a genuine same-module match is "not outside"

				if (subpath) {
					// Unlike a plain file/folder reference, a promoted *block* doesn't need its own module:
					// pool free blocks and vault-root files aren't inside any folder-unit to begin with, so a
					// reference to one of their blocks — from inside a real module, from another module-less
					// file, or from a different pool free block — is still "from outside" and should promote,
					// exactly as it did before bug 1's fix.
					promotedBlocks.set(`${destPath}#${subpath}`, { type: "promoted-block", path: destPath, subpath });
					continue;
				}

				// A promoted file/folder entry records its module (`topLevelFolder: targetTop`) for display,
				// so a target with no module of its own has nothing meaningful to promote.
				if (targetTop === null) continue;

				const targetFile = this.app.vault.getAbstractFileByPath(destPath);
				if (!(targetFile instanceof TFile)) continue;

				const interfaceFolder = this.interfaceNoteFolderFor(targetFile);
				if (interfaceFolder) {
					if (interfaceFolder !== targetTop) {
						promotedFolders.set(interfaceFolder, { type: "promoted-folder", path: interfaceFolder, topLevelFolder: targetTop });
					}
				} else {
					promotedFiles.set(destPath, { type: "promoted-file", path: destPath, topLevelFolder: targetTop });
				}
			}
		}

		this.promotedFiles = promotedFiles;
		this.promotedFolders = promotedFolders;
		this.promotedBlocks = promotedBlocks;
		this.collectTephraLinks(sourceNames, sourceLinks);
		this.sourcePromoted = this.computeSourcePromoted(sourceLinks, sourceNames);
		this.applyManualPromotions();
		this.notifyChange();

		const elapsed = performance.now() - start;
		console.debug(`[Atlas] promotions recomputed in ${elapsed.toFixed(2)}ms (${linkCount} links scanned)`);
	}

	/** PR-4 (G1): the links written in a file under `Sources/`, resolved the way Obsidian resolves them. Only
	 * a link that resolves to a file counts; a self-link is dropped later by the rule itself. */
	private collectSourceLinks(file: TFile, out: ResolvedLink[]): void {
		const cache = this.app.metadataCache.getFileCache(file);
		if (!cache) return;
		for (const ref of [...(cache.links ?? []), ...(cache.embeds ?? []), ...(cache.frontmatterLinks ?? [])]) {
			const hashIndex = ref.link.indexOf("#");
			const linkpath = hashIndex === -1 ? ref.link : ref.link.slice(0, hashIndex);
			const subpath = hashIndex === -1 ? "" : ref.link.slice(hashIndex + 1);
			const to = linkpath ? this.app.metadataCache.getFirstLinkpathDest(linkpath, file.path)?.path : file.path;
			if (to) out.push({ from: file.path, to, subpath });
		}
	}

	/** The Tephra sources as the vault shows them: one folder link per top-level source, directly under `Sources/`,
	 * and each promoted source (a folder inside another source's, or the vault's). */
	private sourceNamesInVault(): string[] {
		// PR-12 (G6): a promoted source has no folder of its own under `Sources/`; its root is a folder inside its parent's.
		const promoted = getPromotedRoots().map((root) => root.name);
		const folder = this.app.vault.getAbstractFileByPath(SOURCES_FOLDER);
		if (!(folder instanceof TFolder)) return promoted;
		return [...folder.children.filter((child) => child instanceof TFolder).map((child) => child.name), ...promoted.filter((name) => !folder.children.some((child) => child.name === name))];
	}

	/** PR-8 (G12): replaces Tephra's last answer for non-note links (see `tephraLinks`) and recomputes the
	 * promotions. Edges that don't point into a source are dropped here. Each id is read once, here, not on
	 * every `computePromotions`, and an edge repeated with the same (from, to, subpath) is kept once; nothing is
	 * stored anywhere else. */
	setTephraEdges(edges: readonly TephraEdge[]): boolean {
		const seen = new Set<string>();
		const next: TephraLink[] = [];
		for (const edge of edges) {
			if (edge.to === null) continue;
			// A block-level edge names its target as `@source:path#^id`: the path part maps, the rest is the subpath.
			const hash = edge.to.indexOf("#");
			const to = parseTephraId(hash === -1 ? edge.to : edge.to.slice(0, hash));
			const from = parseTephraId(edge.from);
			if (to === null || from === null || to.source === NOTES_SOURCE) continue; // not a link into a source
			const subpath = hash === -1 ? edge.subpath : edge.to.slice(hash + 1);
			const key = `${from.path}\0${to.path}\0${subpath}`;
			if (seen.has(key)) continue;
			seen.add(key);
			next.push({ from, to, subpath });
		}
		if (next.length === 0 && this.tephraLinks.length === 0) return false;
		this.tephraLinks = next;
		return this.recomputeSourcePromotions();
	}

	/** True when the set of source-promoted units differs after recomputing. */
	private recomputeSourcePromotions(): boolean {
		const before = [...this.sourcePromoted.keys()].sort().join("\0");
		this.computePromotions();
		return before !== [...this.sourcePromoted.keys()].sort().join("\0");
	}

	/** PR-12 (G6): the promoted roots changed (a promote, a return, Tephra's list). The sources a linked file lies in
	 * are read from them, so the promotions are computed again. True when the promoted set changed. */
	onSourceRootsChanged(): boolean {
		return this.recomputeSourcePromotions(); // `computePromotions` tells the listeners itself
	}

	/** Forgets Tephra's answer (the toggle went off). A no-op when there is none. True when the promoted set changed. */
	clearTephraEdges(): boolean {
		if (this.tephraLinks.length === 0) return false;
		this.tephraLinks = [];
		return this.recomputeSourcePromotions();
	}

	/** PR-8 (G12): the links Tephra reports from files that aren't notes Obsidian indexes (code, PDF, Office, or a markdown file with no file cache),
	 * as vault paths. A link written in a note Obsidian does index is never read here (it comes through the
	 * cache, so a code fence in a note keeps not promoting, whatever Tephra says). An edge naming an unknown or
	 * removed source, or a file that isn't in the vault, is skipped silently. The origin is also held to
	 * `excludedFolders`, as for any vault link, wherever it is (under `Sources/<name>/` too); the target's
	 * exclusion is checked by `computeSourcePromoted` for both kinds of link. */
	private collectTephraLinks(sourceNames: readonly string[], out: ResolvedLink[]): void {
		if (this.tephraLinks.length === 0 || !this.skipsSources()) return;
		const known = new Set(sourceNames);
		const verdicts = new Map<string, boolean>(); // per origin file: does it count?
		for (const link of this.tephraLinks) {
			if (!isListedTephraSource(link.to, known) || !isListedTephraSource(link.from, known)) continue;
			let counts = verdicts.get(link.from.path);
			if (counts === undefined) {
				const file = this.app.vault.getAbstractFileByPath(link.from.path);
				counts = file instanceof TFile && !isIndexedNote(file, this.app.metadataCache.getFileCache(file)) && !this.isExcludedByFolders(link.from.path);
				verdicts.set(link.from.path, counts);
			}
			if (counts) out.push({ from: link.from.path, to: link.to.path, subpath: link.subpath });
		}
	}

	/** `isExcluded` without the `Sources/` rule: a path is only kept out by `excludedFolders` (pool contents never are). */
	private isExcludedByFolders(path: string): boolean {
		return !path.startsWith(`${this.settings.poolFolder}/`) && this.isInExcludedFolder(path);
	}

	private computeSourcePromoted(links: ResolvedLink[], sourceNames: readonly string[]): Map<string, Unit> {
		if (links.length === 0 || !this.skipsSources()) return new Map();
		// Kept out of promotion, as target or origin: a path under an Atlas-excluded folder (`excludedFolders`, as for a
		// vault path), or under an ignored folder (PR-3's exclude entries for the path's own source).
		const matchers = new Map<string, ((path: string) => boolean)[]>();
		const excludedFor = (path: string): boolean => {
			if (this.isExcludedByFolders(path)) return true;
			const owner = owningSourceName(path, sourceNames);
			if (owner === null) return false;
			let list = matchers.get(owner);
			if (!list) {
				list = (this.settings.tephraExcludes?.[owner] ?? []).map(excludeEntryMatcher).filter((m): m is (path: string) => boolean => m !== null);
				matchers.set(owner, list);
			}
			return list.some((matches) => matches(path));
		};
		return computeSourcePromotions(links, {
			sourceNames,
			isExcluded: excludedFor,
			interfaceFolderFor: (path) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				return file instanceof TFile ? this.interfaceNoteFolderFor(file) : null;
			},
		}).units;
	}

	private applyManualPromotions(): void {
		for (const ref of this.manualPromotions) {
			if (this.isExcludedBySources(ref.path)) continue; // R3-1: kept in `manualPromotions`, so they return with the toggle's off state
			if (ref.kind === "file") {
				this.promotedFiles.set(ref.path, { type: "promoted-file", path: ref.path, topLevelFolder: this.topLevelFolderFor(ref.path) ?? "" });
			} else if (ref.kind === "folder") {
				this.promotedFolders.set(ref.path, {
					type: "promoted-folder",
					path: ref.path,
					topLevelFolder: this.topLevelFolderFor(ref.path) ?? "",
				});
			} else {
				this.promotedBlocks.set(`${ref.path}#${ref.subpath}`, { type: "promoted-block", path: ref.path, subpath: ref.subpath });
			}
		}
	}

	/** Called from `metadataCache.on("resolved", ...)` — the link graph has settled after whatever changed. */
	onMetadataResolved(): void {
		this.computePromotions();
	}

	onVaultCreate(file: TAbstractFile): void {
		const start = performance.now();
		if (file instanceof TFolder) {
			if (file.parent?.isRoot() && !this.isExcluded(file.path)) {
				this.folderUnits.set(file.path, { type: "folder-unit", path: file.path });
			}
		} else if (file instanceof TFile) {
			if (file.parent?.isRoot()) {
				this.baseFileUnits.set(file.path, { type: "root-file", path: file.path });
			} else if (file.extension === "md" && file.parent?.path === this.settings.poolFolder) {
				this.baseFileUnits.set(file.path, { type: "free-block", path: file.path });
			}
		}
		this.notifyChange();
		this.logIncremental("create", start);
	}

	onVaultDelete(path: string): void {
		const start = performance.now();
		const prefix = `${path}/`;
		for (const map of [this.folderUnits, this.baseFileUnits, this.promotedFiles, this.promotedFolders]) {
			map.delete(path);
			for (const key of Array.from(map.keys())) {
				if (key.startsWith(prefix)) map.delete(key);
			}
		}
		for (const key of Array.from(this.promotedBlocks.keys())) {
			if (key === path || key.startsWith(`${path}#`) || key.startsWith(prefix)) this.promotedBlocks.delete(key);
		}
		// The per-source pop-outs are keyed by `unitKey`, so they go by the unit's own path instead.
		for (const [key, unit] of Array.from(this.sourcePromoted)) {
			if (unit.path === path || unit.path.startsWith(prefix)) this.sourcePromoted.delete(key);
		}
		this.notifyChange();
		this.logIncremental("delete", start);
	}

	/** Points every manual promotion at `oldPath` (or under it) to `newPath`; true if any changed. */
	rewriteManualPromotions(oldPath: string, newPath: string): boolean {
		const rewritten = this.manualPromotions.map((ref) => rewriteRefPath(ref, oldPath, newPath));
		const changed = rewritten.some((ref, i) => ref !== this.manualPromotions[i]);
		this.manualPromotions = rewritten;
		return changed;
	}

	/** Points every dismissed/added ref at `oldPath` (or under it) to `newPath`, the same way
	 * `rewriteManualPromotions` does, and follows the same rename in the hidden Module Contents record
	 * (`rewriteHiddenModuleItems`); true if any changed. Independent of `rebuild()`, which only
	 * recomputes `Unit` classification and never touches this state — must run even on a folder
	 * rename, where `onVaultRename` takes the full-rebuild branch below. */
	rewriteDismissedAndAddedPaths(oldPath: string, newPath: string): boolean {
		let changed = this.rewriteHiddenModuleItems(oldPath, newPath); // PR-2: same rename hook, same persist trigger

		for (const [viewId, refs] of this.dismissedByView) {
			const rewritten = refs.map((ref) => rewriteRefPath(ref, oldPath, newPath));
			if (rewritten.some((ref, i) => ref !== refs[i])) {
				this.dismissedByView.set(viewId, rewritten);
				changed = true;
			}
		}

		const rewrittenGlobal = this.dismissedGlobal.map((ref) => rewriteRefPath(ref, oldPath, newPath));
		if (rewrittenGlobal.some((ref, i) => ref !== this.dismissedGlobal[i])) {
			this.dismissedGlobal = rewrittenGlobal;
			changed = true;
		}

		// PR-1.S1 (E7): an added folder moved to the vault root drops its entry — root folders are never
		// addable, and a root folder already surfaces as a `folder-unit` with its placement intact.
		const rewrittenAdded: AddedItem[] = [];
		let addedChanged = false;
		for (const item of this.addedItems) {
			if (!isUsableAddedItem(item)) {
				rewrittenAdded.push(item);
				continue;
			}
			const rewritten = rewriteRefPath(item.ref, oldPath, newPath);
			if (rewritten === item.ref) {
				rewrittenAdded.push(item);
				continue;
			}
			addedChanged = true;
			if (item.ref.kind === "folder" && isRootFolderPath(rewritten.path)) continue;
			rewrittenAdded.push({ ...item, ref: rewritten });
		}
		if (addedChanged) {
			this.addedItems = rewrittenAdded;
			changed = true;
		}

		return changed;
	}

	/** Returns whether any manual promotion's, dismissed, added-item or hidden-module-item path was rewritten, so
	 * callers know to persist. */
	onVaultRename(file: TAbstractFile, oldPath: string): boolean {
		const start = performance.now();
		const promotionsChanged = this.rewriteManualPromotions(oldPath, file.path);
		const dismissedChanged = this.rewriteDismissedAndAddedPaths(oldPath, file.path);
		const changed = promotionsChanged || dismissedChanged;

		if (file instanceof TFolder) {
			// A folder rename can move every nested unit's path at once — re-derive from scratch
			// rather than remapping each map entry by hand. Rare event, correctness over the last ms.
			this.rebuild();
			this.logIncremental("rename (folder, full rebuild)", start);
			return changed;
		}
		this.onVaultDelete(oldPath);
		this.onVaultCreate(file);
		this.logIncremental("rename", start);
		return changed;
	}

	private logIncremental(kind: string, start: number): void {
		const elapsed = performance.now() - start;
		console.debug(`[Atlas] incremental ${kind} handled in ${elapsed.toFixed(2)}ms`);
	}
}
