import { App, FuzzyMatch, FuzzySuggestModal, ItemView, MarkdownView, Menu, Modal, Notice, Platform, TAbstractFile, TFile, TFolder, WorkspaceLeaf, renderResults, setIcon, setTooltip } from "obsidian";
import type AtlasPlugin from "./main";
import type { AtlasSettings } from "./settings";
import { ApiItemState, ClickAction, FolderSourceConfig, HierarchyDepth, PLACEHOLDER_ROW_KIND, StatusGovernance, TruncatedStatusConfig, Unit, UnitRef, View, ViewNode, nodeHoldsLiveDataSource, parseUnitRefKey, unitRefKey, unitRefsEqual, unitToRef } from "./types";
import { depthMapOf, DISK_HIERARCHY_ID, DISK_HIERARCHY_NAME, type HierarchyEntry, type HierarchyLike, childrenOf, draftSourceFacet, folderSourceOf, isDiskShown, isLegacyRow, isSourceType, itemHolderOf, readOnlyShownHierarchy, shownFieldsOf, newSourceHierarchy, showsHierarchy, sortFieldsOf, sourceFacet, sourceFieldsOf, sourceHierarchiesOf, sourceHierarchyOf, sourceStoreKey, subtreeOf, withShownSort } from "./hierarchies";
import { isSourceManagedNodeId, readOnlyDropTarget, refuseReadOnlyDrop, wireReadOnlyDropRefusal } from "./read-only-drops";
import { hierarchyDeleteConfirmMessage, removalConfirmMessage } from "./removal-confirm";
import { disposeChevronHoldsIn, disposeDetachedChevronHolds, wireHierarchyChevron } from "./hierarchy-chevron";
import { depthChoicesFor } from "./hierarchy-depth";
import { type FolderTreeEntry, OUTSIDE_ROOT_KEY, folderChildKey, folderRootKey, folderRowKey, listFolderTree } from "./folder-hierarchy-depth";
import { type DiskDepthMenu, closeHierarchyPopup, openHierarchyPopup } from "./hierarchy-popup";
import { matchesActiveFile } from "./active-highlight";
import {
	ApiSourceIdPair,
	MetaTarget,
	RemovalResult,
	ViewsManager,
	collectApiSourceNodeIdPairs,
	collectOutsideFolderSourceNodeIdPairs,
	flattenMetaFolders,
	nodeHasApiRows,
	resolveClickAction,
} from "./views";
import { listOutsideChildrenUnder, outsideChildMtime, resolveOutsidePath } from "./folder-source-outside";
import { DropDecision, DropZone, resolveDropDecision, resolveDropZone } from "./drop-zones";
import { resolveUnit } from "./unit-display";
import { ExplorerRemote, type RowRemote } from "./explorer-remote";
import { listRemoteFolder, setSourceCache, failureInWords } from "./remote-client";
import type { RemoteKind } from "./remote-model";
import { RemoteContentsModal } from "./remote-folder-modal";
import { addKeepDownloadedItem } from "./remote-menu";
import { InboxSection, groupInboxSections, parseUnitList, sourceUnitsFromEntries } from "./inbox-sections";
import { isInSourcesFolder, skipsSourcesFolder } from "./sources-path";
import { getPromotedRoots, vaultRootOfSource } from "./source-links";
import { canReturnToParent, type PromoteMenuState } from "./promote-offer";
import { isPromotedRootPath, type SourceRootInfo } from "./source-roots";
import { addMakeOwnSourceItem, promoteOffer, sourceRootsOf, tephraOnlineOf } from "./promote-ui";
import { excludeEntryMatcher } from "./source-excludes";
import { openSourceBlock, openSourceFile } from "./source-open";
import { TEPHRA_VAULT_SOURCE_NAME } from "./settings";
import { isUsableSourceName, type TephraSource } from "./tephra-client";
import type { TephraConnection } from "./tephra-connection";
import { SOURCE_MISSING_TOOLTIP, TEPHRA_OFFLINE_TOOLTIP, attachElementTooltip, attachMenuItemTooltip } from "./menu-item-tooltip";
import { attachLongPress } from "./long-press";
import { pointOutsideRect } from "./module-contents-drag";
import { TextPromptModal, ConfirmModal, ConfirmDeleteRowsModal, StatusesModal } from "./modals";
import { ClickActionModal, ClickActionTarget } from "./click-action-modal";
import { StatusDefinition, pluralizeStatusLabel } from "./statuses";
import { openStatusPickerPopup } from "./status-popup";
import { createInterfaceNote, findInterfaceNote } from "./interface-notes";
import { type DiskListingRules, listDiskRows, listModuleEntries } from "./module-listing";
import { capRows, nextLimit, revealKey, revealStoreOf } from "./row-cap";
import { renderDiskMoreRow } from "./disk-more-row";
import { refTargetExists, suppressMiddleButtonAutoscroll, wireMiddleClickOpen } from "./middle-click-open";
import { addBlock } from "./commands";
import { addCreateModuleItem, startCreateModule, unitForRef } from "./create-module";
import { isRefPresent, presentEntryLabel, presentRefEntry } from "./ref-presence";
import { CreateKind, addCreateItem, startCreateFromMeta } from "./create-from-meta";
import { AddUnderKind, addAddUnderItem, canAddUnder, startAddUnder } from "./add-under";
import { AddUnderFolderDeps, startAddUnderFolder } from "./add-under-folder";
import { AddUnderBlockDeps, startAddUnderBlock } from "./add-under-block";
import { AddUnderFileDeps, startAddUnderFile } from "./add-under-file";
import { AddUnderModuleDeps, startAddUnderModule } from "./add-under-module";
import { AddUnderHiddenNoticeSignals, noticeIfAddedRowHidden } from "./add-under-hidden-notice";
import { SwapCandidate, SwapPickerModal, SwapSourceBlock, buildSwapCandidates, canSwapForAtlasFolder, canSwapNode } from "./swap";
import { noticeIfLinksNotUpdated } from "./links-notice";
import { generateBlockId, getFreeBlockDisplayTextFromContent } from "./display-text";
import { ApiSourceModal, type HierarchyModalResult } from "./api-source-modal";
import { ViewLoadTrigger, dotStateFor, dotTooltip } from "./api-source-controller";
import { obsidianRequestImpl } from "./api-request-obsidian";
import { apiItemMatchesFilter, formatLocalDateFromIso } from "./api-mapping";
import { MIN_REFRESH_MINUTES, RefreshEveryTimers } from "./api-refresh-timer";
import { executeApiCommand } from "./api-command-runner";
import { buildClickFunctionItem } from "./api-click-function";
import { createClickFunctionLayer, hasActiveItemOverride, runApiItemClick } from "./api-item-click";
import { ClickActionRunner, ClickActionRunnerOptions, clickActionForEnter, clickHitsRowControl, hasModifier, rowClickAction, sharedClickActionRunner } from "./click-action-runner";
import { resolveArgv, tokenizeCommand } from "./command-argv";
import { RenderTriggerKind, observeRender, renderCauseOr, withRenderCause } from "./render-log";
import {
	SortKey,
	compareSortKeys,
	currentSortMode,
	isDirectSortMode,
	ATLAS_SORT_AZ_ICON_ID,
	SORT_MODE_CHOICES,
	activeSortFor,
	sortModeLabel,
	sortedFolderNoticeText,
	SORT_MODE_ICONS,
	SortRefreshGate,
	EffectiveSort,
	displayNameFor,
	validPlacedAt,
} from "./sort";

export const ATLAS_VIEW_TYPE = "atlas-explorer";

/** A press whose target is inside this selector started inside an Atlas pane (any Atlas leaf, not
 * just this view's own): `.atlas-explorer` is the rendered content (toolbar, filter box, section
 * headers, rows), the leaf-content attribute covers the rest of the pane. */
const ATLAS_PANE_SELECTOR = `.atlas-explorer, .workspace-leaf-content[data-type="${ATLAS_VIEW_TYPE}"]`;

/** F11: fixed row height assumed for inbox virtualization (all inbox rows are single-line,
 * `white-space: nowrap` per `.atlas-row` in styles.css, so this holds across Obsidian's own font
 * settings closely enough — a few px of slack either way just means a bit of overscan, not overlap). */
const INBOX_ROW_HEIGHT = 28;
/** Extra rows rendered above/below the visible window, so a fast scroll doesn't show blank gaps
 * before the next frame's window recomputes. */
const INBOX_OVERSCAN = 8;

/** Row indices `[start, end)` that the inbox must have in the DOM, given the single scroll body's
 * `scrollTop`, how far the inbox list sits below the top of that body's content (`listOffset`), and
 * the body's visible height. Pure so the window maths can be tested without a layout engine. A
 * zero-height body (hidden leaf) yields only the overscan rows; nothing negative ever leaves here. */
export function computeInboxWindow(
	scrollTop: number,
	listOffset: number,
	viewportHeight: number,
	rowHeight: number,
	overscan: number,
	total: number
): { start: number; end: number } {
	const finite = (n: number) => (Number.isFinite(n) ? n : 0);
	if (total <= 0 || rowHeight <= 0) return { start: 0, end: 0 };
	const viewTop = finite(scrollTop) - finite(listOffset);
	const viewBottom = viewTop + Math.max(0, finite(viewportHeight));
	const firstVisible = Math.floor(Math.max(0, viewTop) / rowHeight);
	const endVisible = Math.ceil(Math.max(0, viewBottom) / rowHeight);
	const start = Math.min(total, Math.max(0, firstVisible - overscan));
	const end = Math.max(start, Math.min(total, endVisible + overscan));
	return { start, end };
}

/** PR-1.B1 (G5, G7): the scroll position that puts a section's header at its stuck position, with
 * the headers above it stacked at the top. Title clicks and collapse settles both land here. */
export function stuckScrollTarget(headerTop: number, stackOffset: number, maxScrollTop: number): number {
	return Math.min(Math.max(0, maxScrollTop), Math.max(0, headerTop - stackOffset));
}

/** Must match `.atlas-meta-children`'s and `.atlas-filter-wrap`'s `transition-duration` in
 * styles.css. Toggles that re-render the whole panel (meta-folder collapse, the filter-reveal toggle)
 * delay that re-render by this long so the CSS collapse/expand transition finishes first. The bucket
 * and inbox sections don't re-render on collapse (PR-1.F1): both always render their content, so the
 * click flips the state in place, and the one scroll body keeps its position. Title clicks on a
 * collapsed section wait this long for the expansion before they scroll. */
const COLLAPSE_TRANSITION_MS = 160;

/** PR-4 (G1/E5): the one place Tephra's connection (a changed source list, a source gone or back, Tephra
 * reachable or not) reaches the Atlas panes: every open explorer queues a render, so sections appear, go, turn
 * "(missing)" or return without a reload. `main.ts` subscribes with exactly this; tests drive it with a real
 * `TephraConnection`. `views` is read on each change, so a pane opened later is covered. Returns the unsubscribe. */
export function refreshExplorersOnTephraChange(connection: Pick<TephraConnection, "onChange">, views: () => Iterable<unknown>): () => void {
	return connection.onChange(() => {
		for (const view of views()) {
			if (view instanceof AtlasExplorerView) view.refreshForTephra();
		}
	});
}

/** The two sticky sections of the pane. The Tephra sources are rows inside the Inbox, not sections of their own. */
type SectionKey = "bucket" | "inbox";

/** The Tephra toggle is on and this is desktop (G16). Read live; a plugin with no settings object counts as off. */
function remoteSectionsOn(plugin: Pick<AtlasPlugin, "settings">): boolean {
	const enabled = (plugin.settings as Partial<AtlasSettings> | undefined)?.tephraEnabled === true;
	return skipsSourcesFolder({ tephraEnabled: enabled }, Platform.isMobile);
}

/** PR-13: one `ExplorerRemote` per plugin. A function of the plugin, not a method of the view, so the row and menu
 * code that tests run against a bare `{ plugin }` still works: with the toggle off it is never reached. */
const remoteHelpers = new WeakMap<object, ExplorerRemote>();
function remoteOf(plugin: AtlasPlugin): ExplorerRemote {
	let helper = remoteHelpers.get(plugin);
	if (helper === undefined) {
		helper = new ExplorerRemote(plugin);
		remoteHelpers.set(plugin, helper);
	}
	return helper;
}

/** PR-13 (F3): `path` is `Sources/<remote source>` or something under it. Those files are Tephra's cache (or Dan's
 * own clone), so Atlas never creates, moves or renames anything there, whether the row came from `unit.list` or
 * from a cached copy in the vault. Holds with Tephra down since Obsidian started too: the recorded
 * `tephraLinks` target under `<data dir>/remote/` identifies the folder. False with the toggle off and for local
 * sources, which are the user's own. */
function inRemoteCache(plugin: AtlasPlugin, path: string): boolean {
	return remoteSectionsOn(plugin) && remoteOf(plugin).isCachePath(path);
}

/** PR-13 (G14): an Inbox row. A file or folder of a remote source is listed by Tephra even when nothing of it is in
 * the vault, so it is never a greyed "missing" row for not being downloaded. Everything else is `info` as it was. */
function withRemoteRow(plugin: AtlasPlugin, info: RowInfo, ref: UnitRef): RowInfo {
	if (ref.kind === "block" || !remoteSectionsOn(plugin)) return info;
	const remote = remoteOf(plugin).metaForPath(ref.path);
	if (remote === null || remote.relPath === "") return info;
	if (remote.entry === null && info.missing) return info; // nothing listed it: a stale ref stays greyed
	return { ...info, missing: false, remote };
}

/** What the render knows about one root source row (the vault is one) before it is drawn. */
interface InboxSectionPlan {
	section: InboxSection;
	units: Unit[];
	dismissed: Unit[];
}

/** One row of the Inbox's single virtualised list: a root source row (Tephra on) or a unit, which sits one level
 * under its source row when it is drawn under one. Every row is `INBOX_ROW_HEIGHT` tall. */
export type InboxListRow =
	| { kind: "source"; section: InboxSection; expanded: boolean; count: number; icon: string }
	| { kind: "unit"; ref: UnitRef; info: RowInfo; unit: Unit; hidden: boolean; sectionKey: string | null; child: boolean };

/** The plain data one Inbox row's drawing depends on, as a string: the part of the paint signature that markup
 * cannot show for rows outside the drawn window. */
export function inboxRowSignature(row: InboxListRow, remoteKey: (section: InboxSection) => string, rowRemoteKey: (info: RowInfo) => string | null, isAdded: (ref: UnitRef) => boolean): unknown[] {
	if (row.kind === "source") {
		return ["source", row.section.key, row.section.displayName, row.expanded, row.count, row.icon, row.section.missing, row.section.offline, remoteKey(row.section)];
	}
	const { ref, info, hidden } = row;
	return [
		unitRefKey(ref),
		hidden,
		info.text,
		info.secondary ?? null,
		info.icon,
		info.promoted,
		info.added,
		info.missing,
		// Drawn from live state when the row is drawn (the greyed missing-added row), so part of the signature.
		info.missing && isAdded(ref),
		// PR-13: a file's state, pin and downloading flag are drawn on its row, so a change redraws it.
		rowRemoteKey(info),
		row.child,
	];
}

/** The DOM a section's chevron and title act on, passed to the click handlers. */
interface SectionParts {
	section: HTMLElement;
	wrap: HTMLElement;
	chevron: HTMLElement;
}

function prefersReducedMotion(): boolean {
	return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
/** PR 9 (issue 2, point 5): how long a drag has to hover a module (without dropping) before its
 * Contents modal opens automatically, mirroring the "hover a folder while dragging to expand it"
 * pattern most native file managers use. */
const MODULE_HOVER_DWELL_MS = 650;

/** PR 20: both variants now carry an array — a plain single-item drag is just the length-1 case,
 * so every existing drop-handling call site only needed to start iterating instead of gaining a
 * second, parallel "batch" code path next to the original single-item one. */
type DragPayload =
	| { kind: "node"; nodeIds: string[]; viewId: string }
	| { kind: "inbox"; refs: UnitRef[] }
	/** PR-2 (G2): one item dragged out of a Module Contents modal. Unlike an inbox row it is not yet a
	 * unit: dropping it on the Inbox marks it "added", dropping it on the view promotes and places it. It
	 * never takes part in the module-icon drop (a real disk move) or the hover-to-open-contents dwell. */
	| { kind: "module-item"; ref: UnitRef };

/** PR-4: nothing to drop. No drag is active, or an Inbox drag whose every ref `buildInboxDragPayload`
 * filtered out (an undownloaded remote row, a missing added row): a View or the Inbox must neither
 * highlight nor accept it. A free function so a drop zone's `this` needs no extra method. */
function dragCarriesNothing(payload: DragPayload | null): boolean {
	return !payload || (payload.kind === "inbox" && payload.refs.length === 0);
}

/** PR-3: a row-level drop target (`"node"`) also carries an edge zone (`DropZone`, from
 * `drop-zones.ts`); `"bucket-root"`/`"inbox-area"` targets never do — both are empty-space drops
 * that still always append, unchanged from before this PR. */
type DropTarget = { kind: "node"; nodeId: string; viewId: string } | { kind: "bucket-root"; viewId: string } | { kind: "inbox-area"; viewId: string };

/** R14: an API item's label is arbitrary upstream data, not a filename Atlas chose — strip path
 * separators and other characters the vault/filesystem reject or reinterpret before using it as
 * one, so attaching a note/block/module to an item never throws or nests into an unrelated path. */
function sanitizeFileName(name: string): string {
	return name.replace(/[/\\:*?"<>|]/g, "-").trim();
}

/** PR-1.F2 (G3): one inbox row as the sort sees it. */
export interface InboxSortRow {
	unit: Unit;
	/** The row's displayed text (`RowInfo.text`), used for name order. */
	text: string;
}

/** PR-1.F2 (G3): the inbox sort, extracted as a pure comparator so it is unit-testable. Alphabetical
 * mode orders every row by name, files and modules interleaved. Newest-first (any other mode) puts
 * files first by ctime, newest first, then every module (folder-kind unit: folder-unit, promoted-folder,
 * added-folder) ordered by name. Ties on name or ctime fall back to path, so a re-render never reorders
 * rows that compare equal. `lookup` is the vault's `getAbstractFileByPath`, read only for a file's ctime. */
export function compareInboxRows(
	a: InboxSortRow,
	b: InboxSortRow,
	alphabetical: boolean,
	lookup: (path: string) => TAbstractFile | null
): number {
	const byName = (): number => a.text.localeCompare(b.text) || a.unit.path.localeCompare(b.unit.path);
	if (alphabetical) return byName();
	const aIsModule = unitToRef(a.unit).kind === "folder";
	const bIsModule = unitToRef(b.unit).kind === "folder";
	if (aIsModule !== bIsModule) return aIsModule ? 1 : -1;
	if (aIsModule) return byName();
	const fileA = lookup(a.unit.path);
	const fileB = lookup(b.unit.path);
	const ctimeA = fileA instanceof TFile ? fileA.stat.ctime : 0;
	const ctimeB = fileB instanceof TFile ? fileB.stat.ctime : 0;
	return ctimeB - ctimeA || byName();
}

interface RowInfo {
	text: string;
	secondary?: string;
	icon: string;
	promoted: boolean;
	/** PR-3 (G3): renders an "added" badge in place of "promoted" — the two are mutually exclusive.
	 * PR-1 (polish): both badges are inbox-only (renderInboxRow); renderNode (bucket rows) never
	 * renders either, even when this flag is true. */
	added: boolean;
	missing: boolean;
	/** PR-13 (G14): set when the row is a file or folder of a GitHub or Google Drive source. Such a row is never
	 * `missing` for being un-downloaded: it is listed by Tephra, and opening it fetches it. */
	remote?: RowRemote;
}

export class ViewSuggestModal extends FuzzySuggestModal<View> {
	constructor(app: AtlasPlugin["app"], private views: View[], private onChoose: (view: View) => void) {
		super(app);
	}
	getItems(): View[] {
		return this.views;
	}
	getItemText(view: View): string {
		return view.name;
	}
	onChooseItem(view: View): void {
		this.onChoose(view);
	}
}

export class MetaFolderSuggestModal extends FuzzySuggestModal<MetaTarget> {
	constructor(app: AtlasPlugin["app"], private targets: MetaTarget[], private onChoose: (target: MetaTarget) => void) {
		super(app);
	}
	getItems(): MetaTarget[] {
		return this.targets;
	}
	getItemText(target: MetaTarget): string {
		return target.label;
	}
	onChooseItem(target: MetaTarget): void {
		this.onChoose(target);
	}
}

/** PR-3 (G2): the "+" inbox-add modal. Deliberately broader than auto-promotion eligibility — its
 * list source is every vault file, not the "references outside the module" rule (F3) — narrowed only
 * by the candidate builders' already-a-unit-somewhere exclusion. PR-1.F1: one mixed list of files
 * and sub-folders; a folder row shows as `path/` with a folder icon, a file row as `path` with a file icon. */
export class AddFileSuggestModal extends FuzzySuggestModal<TFile | TFolder> {
	constructor(app: AtlasPlugin["app"], private items: (TFile | TFolder)[], private onChoose: (item: TFile | TFolder) => void) {
		super(app);
	}
	getItems(): (TFile | TFolder)[] {
		return this.items;
	}
	getItemText(item: TFile | TFolder): string {
		return item instanceof TFolder ? `${item.path}/` : item.path;
	}
	onChooseItem(item: TFile | TFolder): void {
		this.onChoose(item);
	}
	renderSuggestion(match: FuzzyMatch<TFile | TFolder>, el: HTMLElement): void {
		el.addClass("atlas-add-suggest-item");
		const iconEl = el.createSpan({ cls: "atlas-add-suggest-icon" });
		setIcon(iconEl, match.item instanceof TFolder ? "folder" : "file");
		const textEl = el.createSpan({ cls: "atlas-add-suggest-text" });
		renderResults(textEl, this.getItemText(match.item), match.match);
	}
}

/** PR-3 (G2, E4): every vault file minus any file already a unit somewhere (auto-promoted, manually
 * promoted, already added) or already placed/nested as a node in any view — so picking one from the
 * modal can never produce a duplicate inbox row. List-level exclusion only: no runtime dedupe is
 * exercised once a file is chosen. PR-1.F1 (G12): an added folder's interface note is excluded too,
 * until that folder is dismissed for good (`isGloballyDismissed`); a promoted folder's note is still
 * offered. PR-1.F1 R2: `interfaceNotePathFor` defaults to the bare `<Folder>/<Folder>.md` convention
 * (every existing caller/test keeps compiling and behaving unchanged), but the real call site resolves
 * through `findInterfaceNote` instead, so an `index.md`/`README.md` alt name (when
 * `interfaceNoteAcceptAltNames` is on) is excluded the same way the conventional name is. */
export function candidateFilesForAdd(
	allFiles: TFile[],
	units: Unit[],
	isPlacedAnywhere: (ref: UnitRef) => boolean,
	isGloballyDismissed: (ref: UnitRef) => boolean = () => false,
	interfaceNotePathFor: (folderPath: string) => string | null = (folderPath) =>
		`${folderPath}/${folderPath.slice(folderPath.lastIndexOf("/") + 1)}.md`
): TFile[] {
	// R2: only a *file-kind* ref counts as "the file already present as a unit" (G2) — a promoted-block
	// unit's `.path` is its containing file's path even though it's kind "block" (per `unitToRef`), so
	// comparing bare paths wrongly excluded a file whose only unit is a promoted block from this list.
	const fileRefKeys = new Set(
		units.filter((unit) => unitToRef(unit).kind === "file").map((unit) => unitRefKey(unitToRef(unit)))
	);
	for (const unit of units) {
		if (unit.type !== "added-folder") continue;
		if (isGloballyDismissed({ kind: "folder", path: unit.path })) continue;
		const notePath = interfaceNotePathFor(unit.path);
		if (notePath) fileRefKeys.add(unitRefKey({ kind: "file", path: notePath }));
	}
	return allFiles.filter(
		(file) => !fileRefKeys.has(unitRefKey({ kind: "file", path: file.path })) && !isPlacedAnywhere({ kind: "file", path: file.path })
	);
}

/** PR-1.F1 (G1, F2, E9): every sub-folder the "+" picker may offer. Lists the folders itself from
 * `allLoaded` (`vault.getAllLoadedFiles()`). A folder is offered only when it is not a vault-root
 * folder, not already a unit (folder-units, promoted, Folder-source-managed or added folders), not
 * placed in any view (bucket or inbox), not the pool folder or inside it, and not inside an excluded
 * folder. Unit and placed lookups are Sets built once per call, so the cost is linear in the vault. */
export function candidateFoldersForAdd(
	allLoaded: TAbstractFile[],
	units: Unit[],
	placedRefKeys: Set<string>,
	settings: Pick<AtlasSettings, "poolFolder" | "excludedFolders">
): TFolder[] {
	const unitFolderKeys = new Set(
		units.filter((unit) => unitToRef(unit).kind === "folder").map((unit) => unitRefKey(unitToRef(unit)))
	);
	const { poolFolder, excludedFolders } = settings;
	const isWithin = (path: string, parent: string): boolean => path === parent || path.startsWith(`${parent}/`);
	return allLoaded.filter((entry): entry is TFolder => entry instanceof TFolder).filter((folder) => {
		const key = unitRefKey({ kind: "folder", path: folder.path });
		if (folder.isRoot() || !folder.path.includes("/")) return false;
		if (unitFolderKeys.has(key) || placedRefKeys.has(key)) return false;
		if (isWithin(folder.path, poolFolder)) return false;
		return !excludedFolders.some((excluded) => isWithin(folder.path, excluded));
	});
}

/** PR 9 (issue 2): replaces inline fold/unfold for modules with a browsable read-only tree of the
 * module's physical internals — modules are opaque, first-class units whose internal organization
 * Atlas doesn't otherwise rearrange, so this is look-don't-touch by default (clicking a file opens
 * it and closes the modal; right-click still offers "Reveal in native explorer", same as before).
 * In `dropTarget` mode (only ever passed when opened via the hover-during-drag gesture, issue 2
 * point 5) every folder shown — including the module's own root — becomes a live drop target for
 * whatever's still being dragged, skipping the usual confirm dialog entirely, since choosing an
 * exact destination inside this modal already *is* the confirmation.
 *
 * PR-2 (G2) adds controls that touch only Atlas's own data, never the files: a Hide / Unhide entry in a
 * row's right-click menu (kept per module; a hidden row is absent from the modal until the "Show hidden"
 * control at its top is on, and then it is dimmed), a "Promote to inbox" entry in the same menu, and
 * dragging a row out of the modal (the frame fades and goes click-through so the Inbox/view can take
 * the drop). */
export interface ModuleContentsModalCallbacks {
	onOpenFile: (file: TFile) => void;
	onRevealInNative: (path: string) => void;
	onPromoteAndPlace: (path: string, isFolder: boolean) => void;
	/** Set only when opened via the hover-during-drag gesture — every folder shown becomes a live
	 * drop target for the drag still in progress, and dropping skips the usual confirm dialog. */
	dropTarget?: { onDrop: (targetFolderPath: string) => void };
	onCloseCallback?: () => void;
	/** PR 10: whether a subfolder (by vault path) should render expanded — backed by
	 * `AtlasPlugin.isModuleFolderExpanded`, persisted across modal close/reopen and Obsidian
	 * restarts. Defaults to collapsed for any path never toggled before. */
	isFolderExpanded: (path: string) => boolean;
	/** PR 10: called when the user clicks a subfolder's chevron, so the explorer view can persist
	 * the new state via `AtlasPlugin.setModuleFolderExpanded`. */
	onToggleFolder: (path: string, expanded: boolean) => void;
	/** PR-2 (G2): whether this item is hidden (in this module or, for an item seen through a sub-folder
	 * module, in the module it was hidden from) — backed by `AtlasPlugin.isModuleItemHidden`, so the hidden
	 * state survives closing and reopening the modal and matches what the inbox does. */
	isItemHidden: (path: string) => boolean;
	/** The hidden-list entry that hides this module's own folder (the folder itself or one above it), or
	 * null. `isModuleItemHidden` hides everything under a hidden folder, so a module opened directly
	 * (an added sub-folder hidden from its parent module) shows its rows dimmed with an Unhide notice, and
	 * its rows never vanish, whatever "Show hidden" says (that would leave an empty module). */
	hiddenBy?: (path: string) => string | null;
	/** PR-2 (G2): the right-click Hide / Unhide entry and the notice's Unhide — set or clear the item's
	 * hidden flag in plugin data (never on disk). An unhide clears the item from every module's list. */
	onToggleItemHidden: (path: string, hidden: boolean) => void;
	/** Whether hidden rows are shown (dimmed) in this module for the active view; off by default. Backed by
	 * `AtlasPlugin.isShowHiddenInModule`, so the choice survives closing the modal and a restart. */
	isShowHidden: () => boolean;
	/** The "Show hidden" / "Hide hidden" control at the top of the modal. Plugin data only. */
	onToggleShowHidden: (show: boolean) => void;
	/** PR-2 (G2): the "Promote to inbox" menu item — marks the item "added". The modal closes after. */
	onPromoteToInbox: (path: string, isFolder: boolean) => void;
	/** PR-2 (G2): a drag of one item row has started. The explorer arms its drop zones with this item. */
	onItemDragStart: (path: string, isFolder: boolean) => void;
	/** PR-2 (G2): the drag is over (dropped or cancelled). Returns true when a drop zone took the item,
	 * in which case the modal closes; false leaves it open and nothing has changed. */
	onItemDragEnd: () => boolean;
	/** PR-12 (G6): whether this folder is the root of a promoted source: it is shown in its own section, so the
	 * modal leaves it out. */
	isPromotedRoot?: (path: string) => boolean;
	/** PR-12 (G6): the state of "Make its own source" for a folder row (null: not offered). */
	makeOwnSourceState?: (path: string) => PromoteMenuState | null;
	onMakeOwnSource?: (path: string) => void;
}

/** PR-2 (G2): modal-frame opacity while an item is dragged outside it (the backdrop gets the same). */
export const MODULE_DRAG_OUT_CLASS = "atlas-module-drag-out";
/** The only drag-data type a Module Contents item drag carries. Deliberately not text/plain: see `wireItemDrag`. */
export const MODULE_ITEM_DRAG_MIME = "application/x-atlas-module-item";

export class ModuleContentsModal extends Modal {
	private filterText = "";
	private readonly rows: { el: HTMLElement; name: string }[] = [];
	/** The part of the modal that is rebuilt when a row is hidden or unhidden or Show hidden flips: the
	 * notice, the tree and the empty-state text. The Show hidden control above it is never rebuilt. */
	private bodyEl: HTMLElement | null = null;
	private showHiddenBtn: HTMLButtonElement | null = null;
	/** The item row being dragged out of this modal, from `dragstart` to `dragend`. */
	private internalDrag: { path: string } | null = null;
	/** Set when Escape (or a close request) aborted that drag; held until the browser's own `dragend` (or
	 * the next `dragstart`). The native drag may outlive the abort, and for a modal opened by the drag
	 * dwell, whose folder rows are live drop zones with a confirm-free disk move, a release over one of
	 * them must not count as a drop. */
	private dragCancelled = false;
	private removeDragListeners: (() => void) | null = null;

	constructor(app: App, private folder: TFolder, private callbacks: ModuleContentsModalCallbacks) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.folder.name);
		this.contentEl.addClass("atlas-module-modal-content");
		// G21: the Show hidden control sits above the part that is rebuilt, so a click on it never
		// replaces the button itself (focus stays on it) and only its label is repainted.
		const bar = this.contentEl.createDiv({ cls: "atlas-module-show-hidden-bar" });
		this.showHiddenBtn = bar.createEl("button", { cls: "atlas-module-show-hidden" });
		this.showHiddenBtn.addEventListener("click", () => {
			this.callbacks.onToggleShowHidden(!this.callbacks.isShowHidden());
			this.paintShowHiddenControl();
			this.render();
		});
		this.paintShowHiddenControl();
		this.bodyEl = this.contentEl.createDiv({ cls: "atlas-module-modal-body" });
		this.render();
	}

	/** "Show hidden" while hidden rows are left out, "Hide hidden" while they are shown (same pattern as
	 * Show Dismissed on the inbox header). */
	private paintShowHiddenControl(): void {
		const on = this.callbacks.isShowHidden();
		this.showHiddenBtn?.setText(on ? "Hide hidden" : "Show hidden");
		this.showHiddenBtn?.setAttr("aria-pressed", on ? "true" : "false");
	}

	/** Builds the notice, the tree and the empty-state text from the current hidden state. Called on open
	 * and again whenever a row is hidden or unhidden or Show hidden flips, so a hidden row leaves (and comes
	 * back) without closing the modal. It saves and restores the modal's own scroll position, so no caller
	 * can forget to. Fold state is persisted per folder, so a rebuilt tree opens as it was. */
	private render(): void {
		const bodyEl = this.bodyEl;
		if (!bodyEl) return;
		const modalScroll = this.modalEl.scrollTop;
		const contentScroll = this.contentEl.scrollTop;
		bodyEl.empty();
		this.rows.length = 0;
		const hiddenNoticeEl = bodyEl.createDiv({ cls: "atlas-module-hidden-notice" });
		const treeEl = bodyEl.createDiv({ cls: "atlas-module-modal-tree" });
		// This module's own folder may be hidden (from its parent module's modal): the inbox then keeps
		// everything in it out, so the rows are dimmed (never left out) and the notice offers the unhide.
		const cover = this.callbacks.hiddenBy?.(this.folder.path) ?? null;
		treeEl.toggleClass("atlas-module-hidden-branch", cover !== null);
		hiddenNoticeEl.toggleClass("is-visible", cover !== null);
		if (cover !== null) {
			const own = cover === this.folder.path;
			hiddenNoticeEl.createSpan({
				text: own
					? "This folder is hidden, so everything in it is kept out of the inbox."
					: `"${cover}" is hidden, so everything in here is kept out of the inbox.`,
			});
			const unhide = hiddenNoticeEl.createEl("button", { cls: "atlas-module-hidden-unhide", text: "Unhide" });
			unhide.addEventListener("click", () => {
				this.callbacks.onToggleItemHidden(cover, false);
				this.render();
			});
		}

		if (this.callbacks.dropTarget) {
			const rootRow = treeEl.createDiv({ cls: "atlas-row atlas-row-internal atlas-module-modal-root" });
			rootRow.createSpan({ cls: "atlas-row-text", text: `${this.folder.name} (module root)` });
			this.wireDropZone(rootRow, this.folder.path);
			this.rows.push({ el: rootRow, name: this.folder.name });
		}

		// A module that is itself hidden shows every row (dimmed): leaving them out would show an empty module.
		const leaveHiddenOut = !this.callbacks.isShowHidden() && cover === null;
		const leftOut = this.renderTree(this.folder, treeEl, 0, leaveHiddenOut);
		if (this.folder.children.length === 0) {
			bodyEl.createDiv({ cls: "atlas-module-modal-empty", text: "This module is empty." });
		} else if (leftOut > 0 && treeEl.querySelector(".atlas-row-internal:not(.atlas-module-modal-root)") === null) {
			bodyEl.createDiv({ cls: "atlas-module-modal-empty", text: "Everything in this module is hidden. Use Show hidden at the top to see it." });
		}
		if (this.filterText) this.setFilterText(this.filterText);
		this.modalEl.scrollTop = modalScroll;
		this.contentEl.scrollTop = contentScroll;
	}

	/** PR-3 (E4): a close request while a boundary drag is in progress aborts the drag instead and the
	 * modal stays open. Obsidian handles Escape in its own `window` capture listener, registered before
	 * any plugin's, so it reaches this modal's scope and calls `close()` before a plugin listener can
	 * take the key (and that close removes the plugin listener before it runs). Guarding `close()` is
	 * the only point that sees the Escape first. A drag that has ended (`dragend`, a drop) has already
	 * cleared `internalDrag`, so those closes go through. */
	close(): void {
		if (this.internalDrag) {
			this.cancelItemDrag();
			return;
		}
		super.close();
	}

	onClose(): void {
		this.cancelItemDrag(); // a drag still in progress must not leave the explorer's drop zones armed
		this.contentEl.empty();
		this.bodyEl = null;
		this.showHiddenBtn = null;
		this.callbacks.onCloseCallback?.();
	}

	/** Re-applies match highlighting against a (possibly changed) filter without closing/reopening —
	 * called live by the explorer view while this modal is open and the filter text changes. */
	setFilterText(text: string): void {
		this.filterText = text;
		const needle = text.trim().toLowerCase();
		for (const { el, name } of this.rows) {
			el.toggleClass("atlas-row-filter-match", needle.length > 0 && name.toLowerCase().includes(needle));
		}
	}

	/** PR 10: a folder child gets its own chevron and a dedicated children-wrapper (the same
	 * `.atlas-meta-children`/`-inner` grid-collapse technique used everywhere else in the plugin),
	 * so fold/unfold animates and each subfolder's state is independent. Toggling here has no
	 * re-render side effect to worry about (unlike the main tree's meta-folder collapse, whose
	 * persist call triggers a full external re-render) — it's just a class toggle plus a debounced
	 * write, so no delayed-persist trick is needed. */
	private renderTree(folder: TFolder, container: HTMLElement, depth: number, leaveHiddenOut: boolean): number {
		// The shared listing (`module-listing.ts`) decides which entries show, the same one Disk uses. G20: with Show
		// hidden off a hidden row is not rendered at all, and a hidden folder takes its whole subtree with it (those
		// rows are never built, so they keep their own flags and unhiding the folder brings them back). With it on,
		// the row is dimmed in place, and so is everything under a hidden folder (via the
		// `atlas-module-hidden-branch` class on its wrapper).
		const listing = listModuleEntries(folder, {
			isHidden: (path) => this.callbacks.isItemHidden(path),
			leaveHiddenOut,
			isPromotedRoot: (path) => this.callbacks.isPromotedRoot?.(path) ?? false,
		});
		const leftOut = listing.leftOut;
		for (const { entry: child, hidden } of listing.entries) {
			const row = container.createDiv({ cls: "atlas-row atlas-row-internal" });
			const isFolder = child instanceof TFolder;
			row.style.paddingLeft = `${depth * 16 + 16}px`;
			// Always reserve the chevron's slot, even for a file (which never gets one) — otherwise
			// a file's icon sits flush against the row's edge while a folder's icon is pushed right
			// by its chevron, so icons at the same depth don't line up (found in Dan's own testing
			// of this PR). An empty same-width spacer keeps every icon at a depth aligned regardless
			// of which rows happen to be folders.
			const chevron = row.createDiv({ cls: "atlas-chevron" });
			const iconEl = row.createDiv({ cls: "atlas-icon" });
			setIcon(iconEl, child instanceof TFolder ? "folder" : "file");
			row.createSpan({ cls: "atlas-row-text", text: child.name });
			this.rows.push({ el: row, name: child.name });
			row.toggleClass("atlas-module-item-hidden", hidden);

			this.wireItemDrag(row, child.path, isFolder);

			if (child instanceof TFile) {
				row.addEventListener("click", () => {
					this.callbacks.onOpenFile(child);
					this.close();
				});
			} else if (this.callbacks.dropTarget) {
				this.wireDropZone(row, child.path);
			}
			row.addEventListener("contextmenu", (evt) => {
				evt.preventDefault();
				const menu = new Menu();
				menu.addItem((item) =>
					item
						.setTitle("Reveal in native explorer")
						.setIcon("folder-open")
						.onClick(() => this.callbacks.onRevealInNative(child.path))
				);
				menu.addItem((item) =>
					item
						.setTitle("Promote and place in view…")
						.setIcon("arrow-right-left")
						.onClick(() => {
							this.callbacks.onPromoteAndPlace(child.path, child instanceof TFolder);
							this.close();
						})
				);
				menu.addItem((item) =>
					item
						.setTitle("Promote to inbox")
						.setIcon("inbox")
						.onClick(() => {
							this.callbacks.onPromoteToInbox(child.path, isFolder);
							this.close();
						})
				);
				// G20: Hide on a visible row, Unhide on a hidden one (never both). Plugin data only; the
				// modal is rebuilt, so a hidden row leaves (or an unhidden one un-dims) at once.
				menu.addItem((item) =>
					item
						.setTitle(hidden ? "Unhide" : "Hide")
						.setIcon(hidden ? "eye" : "eye-off")
						.onClick(() => {
							this.callbacks.onToggleItemHidden(child.path, !hidden);
							this.render();
						})
				);
				const own = isFolder ? (this.callbacks.makeOwnSourceState?.(child.path) ?? null) : null;
				if (own !== null) {
					menu.addItem((item) => {
						item
							.setTitle("Make its own source")
							.setIcon("folder-symlink")
							.setDisabled(own.disabled)
							.onClick(() => {
								this.callbacks.onMakeOwnSource?.(child.path);
								this.close();
							});
						if (own.disabled) attachMenuItemTooltip(menu, item, TEPHRA_OFFLINE_TOOLTIP);
					});
				}
				menu.showAtMouseEvent(evt);
			});

			if (child instanceof TFolder) {
				let expanded = this.callbacks.isFolderExpanded(child.path);
				setIcon(chevron, expanded ? "chevron-down" : "chevron-right");

				const childrenWrap = container.createDiv({ cls: "atlas-meta-children" });
				childrenWrap.toggleClass("is-collapsed", !expanded);
				childrenWrap.toggleClass("atlas-module-hidden-branch", hidden);
				const childrenInner = childrenWrap.createDiv({ cls: "atlas-meta-children-inner" });
				this.renderTree(child, childrenInner, depth + 1, leaveHiddenOut);

				chevron.addEventListener("click", (evt) => {
					evt.stopPropagation();
					expanded = !expanded;
					setIcon(chevron, expanded ? "chevron-down" : "chevron-right");
					childrenWrap.toggleClass("is-collapsed", !expanded);
					this.callbacks.onToggleFolder(child.path, expanded);
				});
			}
		}
		return leftOut;
	}

	/** PR-2 (G2): makes an item row draggable out of the modal. Crossing the modal's frame dims it (and
	 * its backdrop) and makes it click-through, so the Inbox and view drop zones underneath can take the
	 * drop; coming back inside, or ending the drag anywhere else, restores it. */
	private wireItemDrag(row: HTMLElement, path: string, isFolder: boolean): void {
		row.setAttr("draggable", "true");
		row.addEventListener("dragstart", (evt) => {
			evt.stopPropagation();
			this.stopItemDrag();
			this.dragCancelled = false;
			this.internalDrag = { path };
			// Private type only: a text/plain payload would let a drop on an open note's editor insert the
			// path into the note (CodeMirror reads "Text"), which is Atlas editing file content.
			evt.dataTransfer?.setData(MODULE_ITEM_DRAG_MIME, path);
			if (evt.dataTransfer) evt.dataTransfer.effectAllowed = "move";
			this.callbacks.onItemDragStart(path, isFolder);
			// Once the frame is click-through the modal itself stops hearing the drag, so the position
			// is tracked on the document (capture) for the rest of it.
			const onOver = (e: DragEvent) => this.updateDragOut(e.clientX, e.clientY);
			const onDragLeave = (e: DragEvent) => {
				if (e.relatedTarget instanceof Node && this.modalEl.contains(e.relatedTarget)) return;
				this.updateDragOut(e.clientX, e.clientY);
			};
			const onDrop = (e: DragEvent) => {
				// Released back over the modal's own frame: not a drop on anything underneath it.
				if (pointOutsideRect(e.clientX, e.clientY, this.modalEl.getBoundingClientRect())) return;
				e.preventDefault();
				e.stopPropagation();
			};
			// PR-3 (E4): Escape aborts the drag. The browser cancels a native drag itself, but if the key
			// does reach the page it must neither close the modal nor leave the explorer's drop zones
			// armed, so it is taken here and the drag is ended with no state change. This is the fallback:
			// Obsidian's own `window` capture listener is registered earlier and runs first, so the
			// modal-close it triggers is stopped in `close()`, which also ends the drag; this listener then
			// no longer exists. It still covers an Escape Obsidian does not route to this modal.
			const onKey = (e: KeyboardEvent) => {
				if (e.key !== "Escape") return;
				e.preventDefault();
				e.stopImmediatePropagation();
				this.cancelItemDrag();
			};
			document.addEventListener("dragover", onOver, true);
			this.modalEl.addEventListener("dragleave", onDragLeave);
			document.addEventListener("drop", onDrop, true);
			window.addEventListener("keydown", onKey, true);
			this.removeDragListeners = () => {
				document.removeEventListener("dragover", onOver, true);
				this.modalEl.removeEventListener("dragleave", onDragLeave);
				document.removeEventListener("drop", onDrop, true);
				window.removeEventListener("keydown", onKey, true);
			};
		});
		row.addEventListener("dragend", () => {
			this.dragCancelled = false; // the native drag is over, so drops mean something again
			if (!this.internalDrag) return;
			this.stopItemDrag();
			if (this.callbacks.onItemDragEnd()) this.close();
		});
	}

	/** Dims the modal while the dragged item is outside its frame; restores it the moment it is back. */
	private updateDragOut(x: number, y: number): void {
		if (!this.internalDrag) return;
		this.containerEl.toggleClass(MODULE_DRAG_OUT_CLASS, pointOutsideRect(x, y, this.modalEl.getBoundingClientRect()));
	}

	/** Aborts a drag in progress (Escape, or the modal closing under it): this side is reset as in
	 * `stopItemDrag`, and the explorer is told so it disarms its drop zones. Nothing is promoted or
	 * placed, and a no-op when no drag is in progress. The abort is remembered in `dragCancelled` until
	 * the native drag ends, so the modal's own drop zones ignore a release that still arrives. */
	private cancelItemDrag(): void {
		if (!this.internalDrag) return;
		this.stopItemDrag();
		this.dragCancelled = true;
		this.callbacks.onItemDragEnd();
	}

	/** Ends the item drag on this side: listeners off, opacity back, no state change. */
	private stopItemDrag(): void {
		this.removeDragListeners?.();
		this.removeDragListeners = null;
		this.internalDrag = null;
		this.containerEl.removeClass(MODULE_DRAG_OUT_CLASS);
	}

	private wireDropZone(row: HTMLElement, folderPath: string): void {
		// An item dragged out of this very modal is never a drop on one of its own rows, and neither is the
		// tail of such a drag that Escape already aborted.
		row.addEventListener("dragover", (evt) => {
			if (this.internalDrag || this.dragCancelled) return;
			evt.preventDefault();
			row.addClass("atlas-drop-target");
		});
		row.addEventListener("dragleave", () => row.removeClass("atlas-drop-target"));
		row.addEventListener("drop", (evt) => {
			if (this.internalDrag || this.dragCancelled) return;
			evt.preventDefault();
			row.removeClass("atlas-drop-target");
			this.callbacks.dropTarget?.onDrop(folderPath);
			this.close();
		});
	}
}

/**
 * F8 — the explorer view. A flat unit index (F2) arranged into a bucket tree per view (F9). This
 * view never moves anything on disk — the only filesystem writes anywhere in it are `vault.create`
 * (Add block/file/folder) and `createInterfaceNote`, both already on Part 7's allowed list. Every
 * drag/promote/placement path below is plugin-data only.
 */
/** PR-11: hierarchy deletions whose confirmation is open (`view:row:hierarchy`), so a second Delete on the same
 * hierarchy does not open a second dialog. Module-level because a confirmation belongs to the app, not the leaf: it
 * clears on confirm and on any other close of the dialog. */
const hierarchyDeletesPending = new Set<string>();

/** The explorer methods the shared source/status menu items call. Passed in as `host` rather than read
 * off `this`, so the helper is a plain function — every call is made from inside a menu click, never while
 * the menu is being built. */
interface SourceMenuHost {
	openStatusesModal(view: View, nodeId: string | null): void;
}

/** Runs one removal (PR-3 of "Hierarchies per item") and then clears the device-local source state (headers,
 * Outside-Vault path) of every row that held a source, in any of its hierarchies, and really left the view. It is
 * called only after the confirmation, so a cancel never reaches it; a row that is already gone removes nothing and
 * clears nothing, and a row that lifted into the old slot keeps its state. */
function removeRowByRule(plugin: Pick<AtlasPlugin, "viewsManager" | "forgetDeviceLocalSourceState">, viewId: string, nodeId: string, remove: (nodeId: string) => RemovalResult | null): void {
	const node = plugin.viewsManager.getNode(viewId, nodeId);
	if (!node) return;
	const sourcedIds = new Set(subtreeOf([node]).filter(nodeHoldsLiveDataSource).map((row) => row.id));
	const result = remove(nodeId);
	for (const id of result?.removedNodeIds ?? []) if (sourcedIds.has(id)) plugin.forgetDeviceLocalSourceState(id);
}

/** Display name for a unit node, from its ref's basename — used where a row's own label isn't to hand. */
function unitBasename(node: ViewNode): string {
	return node.ref?.path.split("/").pop() ?? "this item";
}

interface SwapMenuHost {
	openSwapPicker(view: View, node: ViewNode): void;
	openSwapForFolder(view: View, node: ViewNode, displayName: string): void;
}

/** PR-2 (G1-G4): the Swap items. "Swap with…" on any swappable bucket node; "Swap for Atlas folder" only on
 * a unit, since an Atlas folder already is one (G4). Adds no separator — the caller owns it. */
function addSwapItems(menu: Menu, host: SwapMenuHost, view: View, node: ViewNode, displayName: string): void {
	if (!canSwapNode(node)) return;
	menu.addItem((item) => item.setTitle("Swap with…").setIcon("replace").onClick(() => host.openSwapPicker(view, node)));
	if (canSwapForAtlasFolder(node)) {
		menu.addItem((item) =>
			item
				.setTitle("Swap for Atlas folder")
				.setIcon("folder-plus")
				.onClick(() => host.openSwapForFolder(view, node, displayName))
		);
	}
}

/** PR-1 (G6/G7): the "Sort children…" item + its submenu — same two-click shim as "Place in
 * view ▸" above (`placeInViewFlow`'s own comment: Obsidian's public Menu API has no real
 * submenu). Shared by the Atlas-folder menu, the unit menu and the Bucket header's own menu
 * (`showBucketHeaderMenu`), so the four choices, their order, the ticked current mode and the
 * Reverse-disabled-for-Manual rule (G11/F8) can't drift between call sites. `governance` is read
 * live, right when the submenu opens (not captured once at the outer menu's build time), so the
 * ticked mode and Reverse's checked/disabled state can never go stale between the two clicks.
 * G19: picking any mode here always resets Reverse to off; the Reverse item flips the effective
 * direction and changes the mode only to pin an inherited status sort to this row (PR-2 R12).
 * Adds no separator — the caller owns it. */
function addSortMenuItem(
	menu: Menu,
	evt: Pick<MouseEvent, "clientX" | "clientY">,
	governance: Pick<StatusGovernance, "sortMode" | "sortReverse" | "statusEnabled" | "statusSetId">,
	statusGovernor: StatusGovernance | null,
	onChange: (patch: Partial<StatusGovernance>) => void
): void {
	menu.addItem((item) =>
		item
			.setTitle("Sort children…")
			// PR-2 (T12): neither a bare nor a lucide-prefixed Lucide id ever resolved here —
			// see ATLAS_SORT_AZ_ICON_ID's doc comment in sort.ts. Use Atlas's own registered icon,
			// same as the G13 indicator's setIcon() call below.
			.setIcon(ATLAS_SORT_AZ_ICON_ID)
			.onClick(() => {
				const chooser = new Menu();
				// PR-2 (R1/G19/E5): the ticks and the Reverse-disabled state are derived from
				// `activeSortFor` — the *effective* sort this list actually renders by — never from
				// the literal `currentSortMode(governance)`. An absent own setting under an
				// inheriting status governor is effectively sorted by status, not Manual: ticking
				// Manual there as well as Status (inherited) would claim two contradictory sorts are
				// both active, and leaving Reverse disabled would block reversing a sort that *is*
				// running. `active === null` means effectively Manual (either an explicit own
				// "manual", or no own setting and no inherited status sort).
				const active = activeSortFor(governance, statusGovernor);
				for (const { mode: choice, label } of SORT_MODE_CHOICES) {
					const checked = choice === "manual" ? active === null : active?.mode === choice;
					chooser.addItem((entry) => entry.setTitle(label).setChecked(checked).onClick(() => onChange({ sortMode: choice, sortReverse: false })));
				}
				// PR-2 (G12/G19/F4): Status is offered only when this row or a reaching ancestor
				// governs a status set (`statusGovernor`, the same `findSortGovernor` lookup the
				// render pass's own status sort uses) — never unconditionally, unlike the four modes
				// above. Labeled "(inherited)" whenever the governing status set belongs to an
				// ancestor rather than this row itself (E5). The tick uses `activeSortFor` so an
				// absent own setting that's currently following an inherited status sort shows ticked
				// here too.
				if (statusGovernor) {
					// PR-1 (PR-2 R9): "(inherited)" only when this row really is following its
					// ancestor's status sort — no own setting, and the reaching governor is another
					// row that sorts by status. An explicit own Status, or a governor that isn't
					// sorting by status, inherits nothing.
					const isOwnGovernor = !!governance.statusEnabled && !!governance.statusSetId;
					const isInherited = !isOwnGovernor && governance.sortMode === undefined && statusGovernor.sortMode === "status";
					chooser.addItem((entry) =>
						entry
							.setTitle(isInherited ? "Status (inherited)" : "Status")
							.setChecked(active?.mode === "status")
							.onClick(() => onChange({ sortMode: "status", sortReverse: false }))
					);
				}
				chooser.addSeparator();
				chooser.addItem((entry) =>
					entry
						.setTitle("Reverse order")
						.setChecked(active !== null && !!active.reverse)
						.setDisabled(active === null)
						.onClick(() => {
							if (!active) return;
							// PR-1 (PR-2 R12): flips the *effective* direction. A row with no own mode
							// is following an inherited status sort whose direction comes from the
							// governor, so flipping only this row's own `sortReverse` would change
							// nothing on screen; write the effective mode alongside it so the flip
							// takes effect and stays in step with the render pass.
							if (governance.sortMode === undefined) onChange({ sortMode: active.mode, sortReverse: !active.reverse });
							else onChange({ sortReverse: !active.reverse });
						})
				);
				chooser.showAtPosition({ x: evt.clientX, y: evt.clientY });
			})
	);
}

/** The Statuses item of the Atlas-folder menu and the unit menu, shared so a unit and a folder offer the same one.
 * Statuses shows when the node has children or source rows. PR-11 (G11): `Data source…`, `Refresh now` and
 * `Remove data source` are not row-menu entries any more: a data source is a hierarchy, made with the popup's +,
 * edited, refreshed and deleted from that hierarchy's own right-click. Adds no separator: the caller owns it. */
function addSourceAndStatusItems(menu: Menu, host: SourceMenuHost, view: View, node: ViewNode): void {
	const hasStatuses = childrenOf(node).length > 0 || nodeHasApiRows(node);
	if (hasStatuses) {
		menu.addItem((item) => item.setTitle("Statuses").setIcon("circle-dot").onClick(() => host.openStatusesModal(view, node.id)));
	}
}

/** True when a view's pane is not on screen (a background tab, a collapsed sidebar). Obsidian adds
 * `isShown()` to every element; where it is missing (a bare DOM, no element at all) the pane counts as shown. */
function isPaneHidden(el: (HTMLElement & { isShown?: () => boolean }) | undefined): boolean {
	return !!el && typeof el.isShown === "function" && !el.isShown();
}

/** A pane's output as compared for "did anything visible change". It is the pane's markup, except that a
 * connection dot's hover tooltip (`aria-label` on an element carrying `data-atlas-tip`) is left out: it
 * holds clock-dependent text while hovered, and the time-free `data-atlas-tip` copy already says
 * everything that can change without the clock. */
function paneOutput(pane: HTMLElement): string {
	const tipped = pane.querySelectorAll("[data-atlas-tip]");
	if (tipped.length === 0) return pane.innerHTML;
	const copy = pane.cloneNode(true) as HTMLElement;
	copy.querySelectorAll("[data-atlas-tip]").forEach((el) => el.removeAttribute("aria-label"));
	return copy.innerHTML;
}

/** T1: an API row's `ViewNode` and `ApiItemState` captured when the row was drawn can go stale: an API refresh
 * replaces the `apiItemState` objects, while a render whose output matches the live pane keeps the old DOM
 * and its listeners. Row menus and clicks therefore look the owning Folder and the item up again from
 * `ViewsManager` each time they run. Null when either is gone (the row was removed), so nothing runs. */
function liveApiRow(
	viewsManager: { getNode(viewId: string, nodeId: string): ViewNode | null },
	view: View,
	folderNode: ViewNode,
	item: ApiItemState
): { folderNode: ViewNode; item: ApiItemState } | null {
	const liveFolder = viewsManager.getNode(view.id, folderNode.id);
	const liveItem = liveFolder ? itemHolderOf(liveFolder, item.id)?.apiItemState?.[item.id] : undefined;
	return liveFolder && liveItem ? { folderNode: liveFolder, item: liveItem } : null;
}

/** Atlas-18 (G9): the Click function layer for a Folder's API source, or undefined when it has none (so a
 * source without a function takes exactly the path it always did). `item.extra` comes from the cached mapped
 * row (`{}` when the row is not found or the cache has been cleared). The debounce shares the runner and key
 * of an Item override (E9) and is claimed before the function is called. */
function clickFunctionLayerFor(folderNode: ViewNode, runner: ClickActionRunner) {
	const source = sourceFieldsOf(folderNode).apiSource?.clickFunction;
	if (!source?.trim()) return undefined;
	return createClickFunctionLayer({
		source,
		buildItem: (row) => buildClickFunctionItem(row, sourceFieldsOf(folderNode).apiCache?.rows.find((r) => r.id === row.id)?.extra),
		claim: (row) => runner.tryStart(`${folderNode.id}:${row.id}`),
		run: (outcome) => runner.runFunctionOutcome(outcome),
		notify: (message) => new Notice(message),
	});
}

/** PR-1 R3 (PR-3): the view's Click action runner, fetched lazily. It is the one runner shared by every Atlas
 * leaf of this app (`sharedClickActionRunner`), so the 1 s debounce window (E9) holds when the same row is
 * clicked in two open Atlas leaves. Kept on the view once fetched, so a test can hand in its own. */
function clickRunnerFor(view: { clickActionRunner: ClickActionRunner | null }, app: unknown): ClickActionRunner {
	view.clickActionRunner ??= sharedClickActionRunner(app as ClickActionRunnerOptions["app"]);
	return view.clickActionRunner;
}

/** PR-1 R2 (PR-4): keyboard-focus keys for API item rows, which have no `data-select-key` (they are not
 * selectable nodes, and a select key would put them into `bucketVisibleOrder`'s shift-click ranges). Kept off
 * the markup (a property, not an attribute) so the row's pinned markup is unchanged. */
const apiRowFocusKeys = new WeakMap<HTMLElement, string>();

/** G7: with the Tephra toggle on, a file under `Sources/` opens by the source-open rule (a registered Obsidian
 * view, else the default app). Everything else, and everything with the toggle off (G16), takes the original
 * `getLeaf(newTab).openFile` path unchanged. A plain function, not a method, so `openRef` needs nothing but
 * `this.plugin`. */
async function openTFile(plugin: Pick<AtlasPlugin, "app" | "settings">, file: TFile, newTab: boolean): Promise<void> {
	if (skipsSourcesFolder(plugin.settings, Platform.isMobile) && isInSourcesFolder(file.path)) {
		await openSourceFile(plugin.app, file, newTab);
		return;
	}
	await plugin.app.workspace.getLeaf(newTab).openFile(file);
}

/** PR-12 (G8): which hierarchy a run of derived folder rows belongs to, so the one Disk renderer serves a module's Disk
 * (PR-5/7) and the rows a user-made Folder hierarchy derives under one of its sub-folder rows. `host` is the row that
 * stores the hierarchy's depth map and row state (the module for Disk; the Folder source's owner for a Folder hierarchy),
 * `owner` the row whose children are listed (the module itself; the sub-folder row), and `rootKey` the root of the depth
 * rule. Folder rows are keyed by vault path, as Disk's are. */
interface DiskScope {
	kind: "disk" | "folder";
	host: ViewNode;
	hierarchyId: string;
	rootKey: string;
	name: string;
	owner: ViewNode;
}

/** PR-12: the scope of a Folder hierarchy's rows under `owner` (a sub-folder row it lists), keyed by the hierarchy that
 * `getFolderScopeOf` found on the row that holds it. */
function folderDiskScope(found: { host: ViewNode; hierarchyId: string; name: string; source: FolderSourceConfig }, owner: ViewNode): DiskScope {
	return { kind: "folder", host: found.host, hierarchyId: found.hierarchyId, rootKey: folderRootKey(found.source), name: found.name, owner };
}

/** PR-12: the scope of a Folder hierarchy at the row that holds it (its root), for its entry's right-click. */
function folderOwnScope(host: ViewNode, hierarchyId: string, name: string, source: FolderSourceConfig): DiskScope {
	return { kind: "folder", host, hierarchyId, rootKey: folderRootKey(source), name, owner: host };
}

function diskScopeOf(module: ViewNode): DiskScope {
	return { kind: "disk", host: module, hierarchyId: DISK_HIERARCHY_ID, rootKey: module.ref?.path ?? "", name: DISK_HIERARCHY_NAME, owner: module };
}

/** The "Show 500 more" scope of a run of rows: a module's Disk keeps `<view>|<module>` (PR-8); a Folder hierarchy's rows
 * under a sub-folder row add the hierarchy's id, so the two never share a reveal. */
function revealScopeOf(view: View, scope: DiskScope): string {
	return scope.kind === "disk" ? `${view.id}|${scope.owner.id}` : `${view.id}|${scope.hierarchyId}|${scope.owner.id}`;
}

/** The depth `rowKey` resolves to under the scope's hierarchy, and whether the row has a setting of its own. */
function scopeDepthOf(vm: ViewsManager, view: View, scope: DiskScope, rowKey: string): { depth: HierarchyDepth; own: boolean } {
	return scope.kind === "disk" ? vm.getDiskDepth(view.id, scope.host.id, rowKey) : vm.getFolderDepth(view.id, scope.host.id, scope.hierarchyId, rowKey);
}

function scopeSetDepth(vm: ViewsManager, view: View, scope: DiskScope, rowKey: string, depth: HierarchyDepth | undefined): boolean {
	return scope.kind === "disk" ? vm.setDiskDepth(view.id, scope.host.id, rowKey, depth) : vm.setFolderDepth(view.id, scope.host.id, scope.hierarchyId, rowKey, depth);
}

/** PR-7 (G7): whether a Disk folder row lists its children (its depth resolves to One level or All levels; Off keeps
 * it a leaf) and whether it is folded. Read live on every render, so a change on an ancestor shows with nothing written
 * to this row. A fold never hides a filter match. PR-12: the same for a Folder hierarchy's derived rows. */
function diskFolderState(plugin: AtlasPlugin, filterActive: boolean, entry: TAbstractFile, view: View, scope: DiskScope): { depth: HierarchyDepth; listsChildren: boolean; folded: boolean } {
	if (!(entry instanceof TFolder)) return { depth: "off", listsChildren: false, folded: false };
	const vm = plugin.viewsManager;
	const depth = scopeDepthOf(vm, view, scope, entry.path).depth;
	const listsChildren = depth !== "off";
	const folded = listsChildren && vm.getDiskRowState(view.id, scope.host.id, entry.path, scope.hierarchyId)?.collapsed === true && !filterActive;
	return { depth, listsChildren, folded };
}

/** What a module's Disk (`scope.kind === "disk"`) or a Folder hierarchy lists under `modulePath`, shared by the rows
 * drawn and the filter's match walk so the two agree. PR-6 (G21): Show hidden is per module and per view, off by
 * default. With it off a hidden row (and everything under a hidden folder) is not listed at all. PR-12: Show hidden
 * stays Disk-only, so a Folder hierarchy's rows never list the hidden ones. */
function diskListingFor(plugin: AtlasPlugin, view: View, scope: DiskScope, modulePath: string): { listRules: DiskListingRules; showHidden: boolean } {
	return {
		showHidden: scope.kind === "disk" && plugin.isShowHiddenInModule(view.id, modulePath),
		listRules: {
			isHidden: (path: string) => plugin.isModuleItemHidden(path),
			isPromotedRoot: (path: string) => getPromotedRoots().some((root) => root.vaultPath === path),
			isExcluded: (path: string) => plugin.unitIndex.isExcludedPath(path),
		},
	};
}

/** Whether the rows listed from `folderPath` hold a name match for the active filter, looking only as deep as each
 * sub-folder's own depth lists. */
function diskListingHasMatch(plugin: AtlasPlugin, matches: (name: string) => boolean, view: View, scope: DiskScope, folderPath: string, rules: DiskListingRules, showHidden: boolean): boolean {
	const children = listDiskRows(plugin.app.vault, folderPath, rules, { showHidden }).rows;
	return children.some(({ entry }) => matches(entry.name) || (entry instanceof TFolder && diskFolderHasFilterMatch(plugin, matches, view, scope, entry.path, rules, showHidden)));
}

/** PR-7 (G7): `diskListingHasMatch` for a sub-folder row (an Off folder lists nothing, so nothing under it can match). */
function diskFolderHasFilterMatch(plugin: AtlasPlugin, matches: (name: string) => boolean, view: View, scope: DiskScope, folderPath: string, rules: DiskListingRules, showHidden: boolean): boolean {
	if (scopeDepthOf(plugin.viewsManager, view, scope, folderPath).depth === "off") return false;
	return diskListingHasMatch(plugin, matches, view, scope, folderPath, rules, showHidden);
}

/** PR-12 (G8): the live listing a sub-folder row of a user-made Folder hierarchy carries, shared by the row drawn and
 * the filter's match walk so the two agree. `undefined` for any other row. `lists` is false when the row resolves to
 * Off, or shows rows or a hierarchy of its own (then that is what its chevron folds). Asks for the Folder scope only
 * of a Folder-source-managed folder row. */
function folderRowListing(vm: ViewsManager, view: View, node: ViewNode) {
	const ref = node.ref;
	if (ref?.kind !== "folder" || !node.folderSourceManaged) return undefined;
	const found = vm.getFolderScopeOf(view.id, node);
	if (!found) return undefined;
	const key = folderRowKey(found.source, ref.path);
	const depth = vm.getFolderDepth(view.id, found.host.id, found.hierarchyId, key).depth;
	const lists = depth !== "off" && childrenOf(node).length === 0 && !nodeHasApiRows(node) && !showsHierarchy(node);
	return { found, key, depth, lists };
}

/** The direct children an Outside-Vault Folder hierarchy reads for the folder keyed `folderKey` (`outside:/...`). */
function listOutsideFolder(rootPath: string, folderKey: string, source: FolderSourceConfig): UnitRef[] {
	const prefix = `${OUTSIDE_ROOT_KEY}/`;
	const rel = folderKey.startsWith(prefix) ? folderKey.slice(prefix.length) : "";
	return listOutsideChildrenUnder(rootPath, rel, { showFiles: source.showFiles, showFolders: source.showFolders });
}

/** PR-7 (G7/G18): the depth choices for one row of a scope's hierarchy (a module's own folder, or a folder row under
 * it; for a Folder hierarchy its root key, or a sub-folder row). Plugin data only: a choice writes the row's one
 * `depth` entry and the save repaints. A function, not a method, so the popup opener that uses it needs nothing from
 * the view. PR-12: a Folder hierarchy offers Reset on its root too, once the root has a setting of its own. */
function diskDepthMenu(vm: ViewsManager, view: View, scope: DiskScope, rowKey: string): DiskDepthMenu {
	return {
		model: () => {
			const resolved = scopeDepthOf(vm, view, scope, rowKey);
			const showReset = scope.kind === "folder" ? resolved.own : rowKey !== scope.rootKey && resolved.own;
			return { choices: depthChoicesFor(scope.rootKey, rowKey), current: resolved.depth, showReset };
		},
		set: (depth) => {
			scopeSetDepth(vm, view, scope, rowKey, depth);
		},
		reset: () => {
			scopeSetDepth(vm, view, scope, rowKey, undefined);
		},
	};
}

/** PR-7 (G7): the popup a Disk folder row's chevron opens: its one Disk entry (marked while the row lists its
 * children), whose right-click holds the depth choices. A folder row has no hierarchy to switch or add, so a click on
 * the entry only closes the popup and there is no "New hierarchy". PR-12: a row derived by a Folder hierarchy opens the
 * same popup with that hierarchy's entry (its own name, locked) in Disk's place. */
function openDiskFolderPopup(vm: ViewsManager, scope: DiskScope, view: View, rowKey: string, anchor: HTMLElement): void {
	const menu = diskDepthMenu(vm, view, scope, rowKey);
	openHierarchyPopup({
		anchor,
		allowCreate: false,
		getEntries: () => [{ id: scope.hierarchyId, name: scope.name, type: scope.kind === "disk" ? "disk" : "folder", shown: scopeDepthOf(vm, view, scope, rowKey).depth !== "off", locked: true }],
		onSwitch: () => {},
		onCreate: () => Promise.resolve(false),
		validateRename: () => ({ valid: false, message: `${scope.name} can't be renamed` }),
		onRename: () => {},
		onDelete: () => {},
		canDelete: () => false,
		diskDepth: scope.kind === "disk" ? menu : undefined,
		depthFor: scope.kind === "folder" ? () => menu : undefined,
	});
}

/** PR-10: every data-source hierarchy that is NOT its row's first one (the row-level walks below and the row
 * menu see only the first), with its row, so a second API, CSV or Markdown Table hierarchy on one row refreshes
 * like the first. Legacy rows hold at most one source and never appear here. A Folder hierarchy is not listed:
 * `folderSourceOf` already finds it wherever it is, and a row has one. */
function collectExtraSources(nodes: ViewNode[]): { node: ViewNode; holder: HierarchyLike }[] {
	const out: { node: ViewNode; holder: HierarchyLike }[] = [];
	for (const node of nodes) {
		if (!isLegacyRow(node)) {
			const first = sourceHierarchyOf(node);
			for (const holder of sourceHierarchiesOf(node)) if (holder !== first) out.push({ node, holder });
		}
		out.push(...collectExtraSources(childrenOf(node)));
	}
	return out;
}

/** PR-10: the row as the source controllers should see it: with the given source hierarchy, else the row's first
 * one, as a row of its own keyed by that hierarchy's device-local key. A row whose first source hierarchy is keyed
 * by the row's id (every row with one source) is returned as it is. */
function facetOf(row: ViewNode, holder?: HierarchyLike): ViewNode {
	const target = holder ?? sourceHierarchyOf(row);
	return target ? sourceFacet(row, target) : row;
}

/** PR-10: the device-local key (API headers) of the row's first data-source hierarchy: the row's id unless the
 * hierarchy is one that joined another on the row. */
function headersKeyOf(row: ViewNode): string {
	return facetOf(row).id;
}

export class AtlasExplorerView extends ItemView {
	private filterText = "";
	private sortMode: "manual" | "alphabetical" = "manual";
	/** Both sections start open on every load and are never persisted (PR-1.S1 / F8). */
	private bucketCollapsed = false;
	private inboxCollapsed = false;
	/** PR-13: the explorer's side of remote sources (in-memory list entries, header badges, row labels). */
	private get remote(): ExplorerRemote {
		return remoteOf(this.plugin);
	}
	/** PR-4: each source's own shift-click order, keyed `source:<name>`. A range never leaves its source. */
	private sourceSelectOrders = new Map<string, string[]>();
	/** PR-1.B1: the one scroll body and the section parts the sticky headers and title clicks act on.
	 * `bucketWrap`/`inboxWrap` (each section's `.atlas-meta-children`) stand in for the section
	 * element itself when measuring natural (unstuck) position — `.atlas-section` is `display:
	 * contents` so it has no box of its own to measure. Set by `render()` after each rebuild; null
	 * before the first render. */
	private stickyEls: {
		body: HTMLElement;
		bucketHeader: HTMLElement;
		bucketWrap: HTMLElement;
		inboxHeader: HTMLElement;
		inboxWrap: HTMLElement;
	} | null = null;
	/** PR-1.F1: bumped by every header click, so a title scroll still waiting for an expansion is
	 * dropped once a newer click supersedes it (E4, chevron-then-title). */
	private sectionClickSeq = 0;
	/** Redraws the inbox's virtual window for the current render. Null between renders and after
	 * close, so a stale scroll/resize callback from a previous render can never draw into the DOM. */
	private inboxRedraw: (() => void) | null = null;
	/** Watches everything that moves the inbox without a scroll (bucket collapse, folder fold, filter
	 * row, toolbar wrap) and calls `inboxRedraw`. Rebuilt on every render, disconnected on close. */
	private inboxLayoutObserver: ResizeObserver | null = null;
	/** The inbox row being dragged, kept alive across virtual redraws so an auto-scroll can't drop the
	 * drag source out from under the browser. */
	private inboxDragRowEl: HTMLElement | null = null;
	/** PR-1 R3: the bucket row being dragged, if any — mirrors `inboxDragRowEl` so `render()`'s own
	 * mid-drag teardown guard (below) covers a bucket-node drag too, not only an inbox one. Bucket rows
	 * aren't virtualized, so this is never "kept alive" the way the inbox row is; it only exists to let
	 * that guard detect "a drag is live and its source row is about to be torn down" before `dragend`
	 * (which never fires on an already-detached element) would otherwise have cleared `dragPayload`. */
	private bucketDragRowEl: HTMLElement | null = null;
	/** PR-1.S1: the scroll position the newest in-flight render must restore. Set when a render starts
	 * and cleared once that render has restored it. A render that starts while another is still
	 * awaiting reads this, because the body it would otherwise read from the DOM is brand-new and
	 * still at 0. */
	private pendingScrollTop: number | null = null;
	/** PR-1.S1: bumped on every `render()`. A render whose number is no longer the latest has been
	 * superseded (its container was emptied by the newer one) and must stop after each await rather
	 * than register its redraw/observer against the newer render's DOM. */
	private renderSeq = 0;
	/** PR-5 (R10 fix): one `resolveOutsidePath` (fs.statSync) result per Outside-Vault source owner,
	 * reused by every managed child row within a single render pass instead of re-stat'ing the same
	 * path once per row. Cleared at the top of every `render()`, so a stale result never survives
	 * past the pass that computed it — the indicator dot (which must stay live on every render, per
	 * its own doc comment) deliberately keeps calling `resolveOutsidePath` directly and does not read
	 * this cache. */
	private outsideResolvedCache = new Map<string, boolean>();
	/** Per render: the Outside-Vault folders the filter's match walk has read, so it reads each at most once. */
	private outsideMatchListings = new Map<string, UnitRef[]>();
	/** PR-5 (G7/G8): whether dismissed inbox rows render inline, tagged "hidden". Mirrors
	 * `inboxCollapsed` — a single instance field rather than per-view, matching this view's existing
	 * convention that transient section-header UI state is shared across view switches within the
	 * same explorer instance, not stored per `View`. Off by default on fresh load, same as collapse. */
	private showDismissed = false;
	/** PR 9: filter input is hidden behind a reveal toggle now instead of always shown. */
	private filterRevealed = false;
	/** One-shot: set when the reveal toggle is clicked open, consumed by the very next
	 * `renderToolbar` call so the newly-created input is auto-focused exactly once, not on every
	 * render while revealed (which would fight the existing focus-preservation logic in `render()`). */
	private focusFilterOnNextRender = false;
	/** PR 9: a folder's collapsed state as it was *before* the current filter run started
	 * auto-revealing folders that contain a match — restored verbatim once the filter clears, so
	 * filtering never permanently changes what the user had manually folded/unfolded. `undefined`
	 * (rather than absent from the map) is a valid stored value, so presence-checking uses `has`. */
	private preFilterCollapsedState: Map<string, boolean | undefined> | null = null;
	/** PR 9 (issue 6): tracked so the filter input's handler can push a live update into an
	 * already-open Module Contents modal, rather than the modal only ever seeing the filter text
	 * that was active at the moment it was opened. */
	private openModuleModal: ModuleContentsModal | null = null;
	/** PR-13: the Module Contents of a remote folder, when one is open. Closed with the view like `openModuleModal`. */
	private openRemoteModal: RemoteContentsModal | null = null;
	/** PR 19: which truncated-status groups are currently expanded back to their individual member
	 * rows, keyed by `${governor kind}:${governor id}:${statusId}` (see `renderNodeList`'s `keyOf`).
	 * Ephemeral UI state, not persisted — matches every other fold-state field on this view, and a
	 * collapsed-by-default group is the expected state on next load, same as a freshly-opened bucket. */
	private expandedTruncationGroups = new Set<string>();
	/** PR 20: multi-select (F8's own spec — "shift/cmd-click; drag moves the whole selection").
	 * Bucket and inbox each get their own selection, mutually exclusive: selecting in one always
	 * clears the other, same as most apps treat two independent list panes rather than trying to
	 * support a single drag gesture that mixes a placed node and an unplaced ref (genuinely different
	 * operations at drop time — `moveNode` vs `placeUnit`). Keyed by node id (bucket) / ref key
	 * (inbox) rather than storing node/ref objects directly, so a stale reference from a prior render
	 * can never leak in — every read goes back through `ViewsManager`/`unitRefKey` at use time. */
	private selectedBucketNodeIds = new Set<string>();
	private selectedInboxRefKeys = new Set<string>();
	/** PR 20: which view's ids the current bucket selection belongs to — see `render()`'s own use of
	 * this (clears the bucket selection on a view switch; inbox selection is unaffected). */
	private lastRenderedViewId: string | null = null;
	/** PR-2 (G9): governs when a Modified-sorted list's cached file mtimes may be refreshed — see
	 * `SortRefreshGate`'s own doc comment for the exact trigger list. Marked dirty from the three
	 * trigger points that aren't already "the very first render" (which `SortRefreshGate` starts
	 * dirty for on its own): `viewLoadTrigger`'s pane-regains-focus/view-opens transition, this
	 * view's own internal view-switch branch below in `render()`, and `viewsManager.onChange`
	 * (covers both "a sort changes" and "the tree changes" — both go through the same `save()`). */
	private sortRefreshGate = new SortRefreshGate();
	/** PR-2 (G9): per-ref file-mtime snapshot `resolvedMtimeForSort` serves from when the gate
	 * above says this render isn't allowed to recompute. Keyed by `unitRefKey`, same convention as
	 * `unitsByRefKey`. Never cleared outright — a stale entry for a ref no longer being sorted by
	 * Modified is just dead weight, not a correctness problem, and clearing it on every refresh
	 * trigger would defeat the point of caching across renders that don't refresh. */
	private modifiedMtimeCache = new Map<string, number | null>();
	/** PR-2 (G9): whether *this* render pass is allowed to recompute Modified mtimes — decided once
	 * per `render()` call (via `sortRefreshGate.consume()`), not per list, so every Modified-sorted
	 * list in the same pass refreshes together or not at all. */
	private sortRefreshAllowedForThisRender = false;
	/** PR-1 (PR-2 R4): true while a render that consumed the gate's refresh has not yet finished as
	 * the current render. Atlas fires unawaited renders, so such a render can be superseded
	 * mid-await; the gate was already cleared, so without this the newer render would see "no
	 * refresh pending" and serve stale cached mtimes for refs the superseded one never reached,
	 * losing the trigger's re-sort until the next trigger. The next render inherits the allowance;
	 * the first one that finishes as current clears it. If a drag has started by then, the next
	 * render instead puts the allowance back on the gate (`markDirty`) so the first render after
	 * the drag takes it. */
	private sortRefreshUnfinished = false;
	/** PR-1 (PR-2 R5): true from a window-level `dragstart` until the drag is known to be over. A
	 * render clears `dragPayload`/`inboxDragRowEl`/`bucketDragRowEl` (the dragged row is about to be
	 * detached), so only the first render during a drag could see "a drag is in progress"; this
	 * outlives that clearing so every render during the same physical drag defers the sort refresh.
	 * Cleared by `dragend`, `drop`, or any pointer event — the browser fires none of the pointer
	 * events during a native drag, so one arriving means the drag is over even when `dragend` was
	 * lost with a detached drag source. */
	private nativeDragActive = false;
	/** True between a `pointerdown` inside an Atlas pane and the end of that press (`pointerup`,
	 * `dragend`, or a `pointermove` with no button held; after a right-click, only once its context
	 * menu has closed).
	 * Obsidian activates a leaf from a capture-phase `pointerdown`, and that activation refreshes the
	 * data sources, which rebuild the list; rendering mid-press detaches the row under the pointer
	 * and its click never fires. So `render()` and `queueRender()` both hold while this is set. */
	private pointerGestureActive = false;
	/** A render was requested mid-press (through any route) and is waiting for the press to end. */
	private renderAfterPointerGesture = false;
	/** The promise `render()` hands back for renders held mid-press, so `awaitRenderSettled()` treats a
	 * held render as pending. Resolved when the render that runs after the press finishes. */
	private heldRender: { promise: Promise<void>; settle: () => void } | null = null;
	/** The current press produced a `contextmenu`: its release waits until the menu has closed. */
	private contextMenuGesture = false;
	/** Watches the document body while a right-click's menu is up, so closing the menu by keyboard (Escape, Enter on
	 * an item) ends the press too. No pointer event follows such a close, and without this a held render (a Tephra
	 * flip, an index change) waited for the next pointer move. Null when no right-click press is being watched. */
	private contextMenuWatcher: MutationObserver | null = null;
	/** Set by `onClose()`; a closed view holds and runs no renders. */
	private closed = false;
	/** The last row clicked (in either scope) — where a following shift-click's range starts from.
	 * Cleared implicitly by scope: a shift-click only extends a range if the anchor's own scope
	 * matches the row just clicked, so a stray shift-click in the *other* list can't try to build a
	 * range across two unrelated lists. */
	private selectionAnchor: string | null = null;
	private selectionAnchorScope: "bucket" | "inbox" | null = null;
	/** Atlas-28 (G7, E5): the filter session's click-to-fold overrides for the Inbox's source rows, fold key to
	 * whether the user left it unfolded. While a filter is active every source that shows is auto-unfolded, and a
	 * click on its row only flips its entry here; the persisted `expandedInboxSources` is never read or written
	 * for it. In memory only: it survives re-renders (a Tephra push, a vault change, a sort flip) and is dropped by
	 * `syncFilterFoldSession` as soon as `filterText.trim()` changes or clears. */
	private filterFoldOverrides = new Map<string, boolean>();
	/** The `filterText.trim()` that `filterFoldOverrides` belongs to. */
	private filterFoldQuery = "";
	/** PR 20: the bucket's own node-list container from the most recent render — queried live at
	 * shift-click time (`getBoundingClientRect().height > 0`) to build the visible row order a range
	 * selects across, so a collapsed folder's hidden contents and a filtered-out row are both
	 * correctly excluded from the range without a second, parallel bookkeeping structure to keep in
	 * sync with the DOM. */
	private bucketListEl: HTMLElement | null = null;
	/** PR 20: the inbox's own stable sort order from the most recent render, captured once right
	 * after it's computed (`renderInboxSection`) rather than queried from the DOM like the bucket's
	 * — F11's virtualization means most inbox rows genuinely aren't in the DOM at any given moment,
	 * so a DOM query would silently miss whatever's currently scrolled out of view. */
	private inboxSelectOrder: string[] = [];
	private inboxRefByKey = new Map<string, UnitRef>();
	/** PR-1.F2 R1: keys of the inbox's currently-missing added rows (G10), from the same render pass
	 * as `inboxRefByKey`. A missing row stays clickable/shift-selectable (so Remove still works from
	 * a range selection), but its ref is never let into a drag payload — dropping a missing ref onto
	 * a module icon would otherwise place a ref with no real file behind it into the bucket. */
	private missingAddedInboxKeys = new Set<string>();
	/** PR-4 (G14): Inbox rows of a remote source whose target is not in the vault yet (not downloaded). Such a row is
	 * never draggable itself (`renderInboxRow`), and `buildInboxDragPayload` keeps its key out of a multi-select drag,
	 * so a remote file or folder that is not on disk can never be placed in a View. Rebuilt on every Inbox render. */
	private undownloadedRemoteInboxKeys = new Set<string>();
	private dragPayload: DragPayload | null = null;
	/** PR-2 (G2): set by `handleDrop` when a drop zone takes a `module-item` drag; read (and cleared) by
	 * `endModuleItemDrag` when the drag ends. */
	private moduleDragCommitted = false;
	/** PR-3 (G1): the single shared drop-indicator line element, repositioned (never duplicated)
	 * across whichever row the pointer is currently hovering an edge zone of. `null` whenever no
	 * row is currently showing one — cleared on `dragleave`, on `drop`, and by the window-level
	 * `dragend` backstop below, same three places `dragPayload` itself is cleared. */
	private dropIndicatorEl: HTMLElement | null = null;
	/** PR-4 (G5): the single shared "this whole list is a sorted-insert target" outline element —
	 * same one-at-a-time convention as `dropIndicatorEl` above, just applied to a row's *parent*
	 * list element instead of as a sibling of the row. `null` whenever no list currently shows it —
	 * cleared on `dragleave`, on `drop`, and by the window-level `dragend` backstop below. */
	private sortedDropOutlineEl: HTMLElement | null = null;
	/** Review follow-up (retroactive PR 9 finding): cancels whichever module row's dwell timer is
	 * currently pending, if any — invoked from the window-level `dragend` backstop below. At most
	 * one dwell timer is ever pending at a time in practice (only one row can be mid-hover during a
	 * single drag), so a single reference is enough; each `wireModuleRow` call points this at its
	 * own `cancelDwell` while its timer is live and clears it again once the timer fires or cancels
	 * normally via `dragleave`/`drop`. */
	private cancelActiveDwell: (() => void) | null = null;
	/** PR-1.S1 R3: which row `cancelActiveDwell` belongs to, if any — lets `drawWindow` tell a dwell on
	 * a bucket module icon (which stays in the DOM through an inbox redraw) apart from one on an inbox
	 * row it's about to tear down. Set/cleared alongside `cancelActiveDwell` in `wireModuleRow`. */
	private activeDwellRow: HTMLElement | null = null;
	/** G5a: fires refresh-on-view-load exactly once per open/return of this leaf, not on every
	 * unrelated re-render. */
	private viewLoadTrigger = new ViewLoadTrigger();
	/** G5b/F3: one interval per API Folder with "Refresh every X minutes" on, scoped to the *active*
	 * named View only — same scoping G5a's own view-load refresh already uses, so switching to a
	 * different View stops timers for Folders that aren't currently showing, and returning to this one
	 * schedules them fresh (with at most one immediate catch-up refresh if it's overdue, never a burst).
	 * Alive only for as long as this Atlas leaf itself is open — `onClose()` stops every one of them. */
	private refreshEveryTimers = new RefreshEveryTimers();
	private unsubscribers: (() => void)[] = [];
	/** R1: a `ConfirmDeleteRowsModal` opened from `refreshApiSource` belongs to the app, not this leaf —
	 * Obsidian never closes it just because the leaf that opened it did. Tracked here so `onClose` can
	 * close every still-open one itself, resolving it as "dismissed" (the edge case: "confirmation modal
	 * dismissed by ... view close counts as unanswered on an automatic refresh"). */
	private openConfirmDeleteModals: ConfirmDeleteRowsModal[] = [];
	/** PR-10: the hierarchy modals (+ and Edit...) this view opened. A modal belongs to the app, not the leaf, so
	 * `onClose` closes any still open. */
	private openHierarchyModals: ApiSourceModal[] = [];
	/** Add under… > Folder's label prompt, while it is open. Same reason as above: closing the leaf
	 * must close it too (resolving the flow as a cancel), or confirming it afterwards would mutate
	 * and `render()` a view that is gone. */
	private openAddUnderPrompts = new Set<{ close(): void }>();
	/** Atlas-18: the Click action… modals currently open (closed with the view, like every other modal). */
	private openClickActionModals = new Set<ClickActionModal>();
	/** Atlas-18 (E9): runs Click actions and holds the per-node 1 s debounce. Filled lazily by `clickRunnerFor`
	 * (module level, hence not `private`) with the runner every Atlas leaf of this app shares (PR-1 R3). */
	clickActionRunner: ClickActionRunner | null = null;
	private renderQueued = false;
	/** Render log: the kind of the first trigger that queued the pending `queueRender()` timeout. Later
	 * requests in the same tick coalesce into it and don't overwrite it. */
	private queuedRenderKind: RenderTriggerKind | null = null;
	/** Render log: the kind of the first render request held back mid-press; the one render that runs
	 * after the press is logged with it. */
	private heldRenderKind: RenderTriggerKind | null = null;
	/** Whether the latest render that finished as the current one put a new pane on screen (true) or
	 * found its output identical to the live pane and threw the staged pane away (false). Null while
	 * a render is in flight, and after one that was superseded or threw. Read by the render log. */
	private lastRenderPainted: boolean | null = null;
	/** The kind of the first render request made while this pane was hidden (a background tab, a
	 * collapsed sidebar). It is rendered when the pane is shown, and logged with this kind. */
	private hiddenRenderKind: RenderTriggerKind | null = null;
	/** Watches the pane's size while a render waits for it to be shown (a hidden element has no size).
	 * Not a timer: it fires once, when Obsidian shows the pane. */
	private shownWatcher: ResizeObserver | null = null;
	/** What the pane now on screen owns, kept so a staged build that never goes on screen can put the
	 * live references back (see `restoreLivePaneRefs`). Null before the first paint. */
	private livePane: {
		filterInputEl: HTMLInputElement | null;
		bucketListEl: HTMLElement | null;
		stickyEls: AtlasExplorerView["stickyEls"];
	} | null = null;
	/** The inbox redraw of the staged pane while it is being built. It moves to `inboxRedraw` only when
	 * the staged pane goes on screen, so the live pane keeps redrawing on scroll during a build. */
	private stagedInboxRedraw: (() => void) | null = null;
	/** Draws the staged inbox window at once (no animation frame). `renderNow()` moves it to
	 * `inboxDrawNow` with the rest of the staged pane. */
	private stagedInboxDrawNow: (() => void) | null = null;
	private inboxDrawNow: (() => void) | null = null;
	/** PR-2 (R4): the virtualised inbox puts only its visible window of rows in the DOM, so comparing
	 * markup cannot see a change to a row outside it. This is a signature of every inbox row (key, label,
	 * icon, badges, hidden and missing state, in order) of the staged pane while it is being built, and of
	 * the pane on screen. A render is skipped only when both the markup and this signature are equal.
	 * The staged one moves to the live one when the staged pane goes on screen. Null before the first build. */
	private stagedInboxSignature: string | null = null;
	private liveInboxSignature: string | null = null;
	/** PR-2.F2 R2: every call to `render()` (direct or via `queueRender`'s timeout) overwrites this
	 * with its own promise before any `await` inside it can yield, so this always names the most
	 * recently *started* render even if a later call supersedes an earlier one still in flight
	 * (`renderSeq`'s `isCurrent()` check only tells a superseded render to bail early — it says
	 * nothing about whether the one that superseded it has itself finished building the DOM yet).
	 * `awaitRenderSettled()` polls this to know when the dust has actually settled. */
	private latestRenderPromise: Promise<void> | null = null;
	/** F11: rebuilt once per render from the flat unit list, so resolving a ref is O(1) instead of
	 * an O(n) `find` per row — at thousands of units the naive scan-per-row was O(n^2) per render. */
	private unitsByRefKey = new Map<string, Unit>();
	/** Tracked so `render()` can restore focus/caret after rebuilding the toolbar — see the comment
	 * in `render()` for why this is necessary at all. */
	private filterInputEl: HTMLInputElement | null = null;

	constructor(leaf: WorkspaceLeaf, private plugin: AtlasPlugin) {
		super(leaf);
	}

	getViewType(): string {
		return ATLAS_VIEW_TYPE;
	}

	getDisplayText(): string {
		return "Atlas";
	}

	getIcon(): string {
		return "map";
	}

	async onOpen(): Promise<void> {
		this.closed = false;
		this.unsubscribers.push(this.plugin.unitIndex.onChange(() => withRenderCause("unit-index", () => this.queueRender())));
		this.unsubscribers.push(
			this.plugin.viewsManager.onChange((persisted) => {
				// PR-2 (R3/G9): "the tree changes" means a real, persisted structural/sort change —
				// `persisted` is true only for a call that went through `ViewsManager.save()`, never
				// for a bare `notifyChange()` (a note edit's metadata resolve, a no-op data-source
				// refresh, anything "render this again" that didn't actually change the tree). Marking
				// the gate dirty on every notification re-sorted Modified rows at a plain autosave,
				// which G9/E4 forbid; `queueRender()` below still runs for both, so a render-only
				// notification still repaints.
				if (persisted) this.sortRefreshGate.markDirty();
				withRenderCause("views-change", () => this.queueRender());
			})
		);
		this.registerEvent(
			this.plugin.app.workspace.on("active-leaf-change", (leaf) => {
				this.updateActiveHighlight();
				if (leaf === this.leaf) {
					if (this.viewLoadTrigger.activate()) {
						// Render log: the source refreshes below notify inline; the outermost cause wins, so
						// every render this activation queues is logged as `leaf-activate`.
						withRenderCause("leaf-activate", () => this.refreshApiSourcesOnViewLoad());
						this.sortRefreshGate.markDirty(); // PR-2 (G9): "pane regains focus".
						// PR-2 (R2/G9): marking the gate dirty alone does nothing until some other
						// trigger renders next — in a view with no data sources nothing else was
						// going to, so the Modified re-sort was deferred to whatever render happened
						// to come along later (typically the next autosave), which is exactly the
						// timing G9/E4 forbid. Queue the refresh this trigger itself promised.
						// Obsidian activates a leaf from a capture-phase `pointerdown`, so when
						// the user clicks a row while another pane was active this fires *before*
						// the click. `queueRender()` holds while a press is under way inside an
						// Atlas pane (a render now would detach the row under the pointer and
						// swallow the click or the drag) and runs once after the press ends.
						withRenderCause("leaf-activate", () => this.queueRender());
					}
				} else {
					this.viewLoadTrigger.deactivate();
				}
			})
		);
		if (this.viewLoadTrigger.activate()) {
			this.refreshApiSourcesOnViewLoad();
			this.sortRefreshGate.markDirty(); // PR-2 (G9): the pane's very first open.
		}
		this.registerEvent(this.plugin.app.workspace.on("file-open", () => this.updateActiveHighlight()));
		// G11/F10: Outside-Vault connection/children recheck on focus-regain — fires only from this
		// real browser event, never a self-scheduling timer/interval/poll (F10's own fence).
		this.registerDomEvent(window, "focus", () => this.refreshOutsideFolderSourcesOnFocus());
		// Review follow-up (retroactive PR 9 finding): `dragPayload` was only ever cleared by a
		// specific row's own `drop` handler or a Module Contents modal closing — never by a drag
		// ending abnormally (dropped outside the window, over an uninstrumented area, cancelled via
		// Escape). A stale `dragPayload` was harmless before PR 9 (nothing read it outside an active
		// drop), but PR 9's dwell timer treats its mere presence as proof a drag is live, so a later,
		// unrelated drag hovering a module row within the dwell window could pop the Contents modal
		// using stale drag data. This window-level backstop clears it (and cancels any pending dwell
		// timer) whenever a drag ends, regardless of how.
		// Tracks whether a press that started inside an Atlas pane is under way, so `render()` and
		// `queueRender()` can hold until it ends (every route: the index and views-manager change
		// callbacks, `refresh()`, the focus-regain refresh, direct `render()` calls). Registered on the
		// document in the capture phase: that runs before Obsidian's own capture-phase `pointerdown`
		// listener on the leaf container (the one that activates the leaf), so the flag is already set
		// when `active-leaf-change` fires. Browsers dispatch `pointerup`, `mouseup` and `click`
		// back-to-back from one input event, so the `setTimeout(0)` render `queueRender` schedules
		// from `pointerup` runs after the click. A press anywhere else (editor, another sidebar, a menu)
		// is not ours to hold for, and ends a press whose release was lost.
		const doc = document;
		this.registerDomEvent(
			doc,
			"pointerdown",
			(evt) => {
				this.nativeDragActive = false;
				this.contextMenuGesture = false;
				this.stopWatchingContextMenu();
				if (this.isInsideAtlasPane(evt.target)) this.pointerGestureActive = true;
				else this.endPointerGesture();
			},
			true
		);
		this.registerDomEvent(
			doc,
			"pointerup",
			() => {
				this.nativeDragActive = false;
				this.endPointerGestureUnlessMenuOpen();
			},
			true
		);
		// A right-click: the row's own `contextmenu` handler opens the menu right after this capture
		// listener, so the menu isn't there to see yet. Remember it, and `endPointerGestureUnlessMenuOpen`
		// keeps the hold until the menu has closed.
		this.registerDomEvent(doc, "contextmenu", () => {
			if (!this.pointerGestureActive) return;
			this.contextMenuGesture = true;
			this.watchContextMenuClose();
		}, true);
		// A touch that turns into a scroll is cancelled without a `pointerup`. A mouse drag also fires
		// `pointercancel` (at `dragstart`) and must keep the hold, so only touch ends the press here.
		this.registerDomEvent(doc, "pointercancel", (evt) => {
			if (evt.pointerType === "touch") this.endPointerGesture();
		}, true);
		this.registerDomEvent(window, "dragstart", () => (this.nativeDragActive = true), true);
		this.registerDomEvent(window, "drop", () => (this.nativeDragActive = false), true);
		this.registerDomEvent(
			doc,
			"pointermove",
			(evt) => {
				this.nativeDragActive = false;
				// No button held: the press is over even though its `pointerup` never reached us
				// (released over a native menu, say). Don't leave a held-back render waiting.
				if (evt.buttons === 0) this.endPointerGestureUnlessMenuOpen();
			},
			true
		);
		this.registerDomEvent(window, "dragend", () => {
			this.nativeDragActive = false;
			this.endPointerGesture();
			this.dragPayload = null;
			this.clearDropIndicator(); // PR-3 (G1): same abandoned-drag backstop, for the indicator line.
			this.clearSortedDropOutline(); // PR-4 (G5): same abandoned-drag backstop, for the sorted-insert outline.
			// PR-1.S1 R5: if the drag ends while the row is scrolled out of the window, it's sitting
			// hidden (`display:none`) in the spacer purely so the browser's drag source survived it
			// scrolling off-screen (F11/E8) — nothing needs it kept around once the drag itself is over,
			// so drop it now instead of leaving a hidden leftover for `drawWindow`'s next unrelated window
			// change to clean up. A row still visible in the current window is left alone: it's exactly
			// the row the next real render would draw again anyway, so removing it here would just be an
			// unnecessary flash before that render replaces it.
			if (this.inboxDragRowEl?.style.display === "none") this.inboxDragRowEl.remove();
			this.inboxDragRowEl = null;
			this.bucketDragRowEl = null;
			this.cancelActiveDwell?.();
			// PR 20 follow-up (reviewer-caught, A27): a successful drop already repaints via
			// `handleDrop`, but an *abandoned* drag (dropped outside any registered zone, or
			// cancelled with Escape) never reaches that — same "state correct, paint stale" bug
			// family as the two Dan just found, just the one remaining branch.
			//
			// Reviewer follow-up, same review round: the first version of this fix used `queueRender`
			// here specifically to *claim* it would coalesce with a same-tick `handleDrop` render —
			// but `handleDrop` called `void this.render()` directly (like a dozen+ other call sites in
			// this file), which never touches `queueRender`'s own dedup flag, so the two never
			// actually coalesced; a successful drop was silently doing two render passes, harmless but
			// not what the comment claimed. Fixed for real this time, not just re-worded: `handleDrop`
			// now calls `queueRender()` too (both of its own call sites), so the flag this relies on is
			// actually shared and a successful drop really is one render, not two.
			withRenderCause("drop", () => this.queueRender());
		});
		await this.render();
	}

	async onClose(): Promise<void> {
		closeHierarchyPopup(); // the popup is on the document, not in this pane
		disposeChevronHoldsIn(this.containerEl); // a hold still pending must not fire on a closed view
		for (const unsub of this.unsubscribers) unsub();
		this.refreshEveryTimers.stopAll();
		this.inboxLayoutObserver?.disconnect();
		this.inboxLayoutObserver = null;
		this.inboxRedraw = null;
		this.stagedInboxRedraw = null;
		this.stagedInboxDrawNow = null;
		this.inboxDrawNow = null;
		// A render still building when the view closes is superseded: it swaps nothing and registers
		// no observer. Its `finally` leaves `pendingScrollTop` alone as it does for any superseded
		// render, so it is cleared here.
		this.renderSeq++;
		this.pendingScrollTop = null;
		this.stopShownWatch();
		this.hiddenRenderKind = null;
		// R1: closing each modal fires its own onClose, which reports "dismissed" and (via the callback
		// wired in refreshApiSource) removes itself from this array — iterate a copy so that in-loop
		// mutation of the live array never skips an entry.
		for (const modal of [...this.openConfirmDeleteModals]) modal.close();
		for (const modal of [...this.openHierarchyModals]) modal.close();
		// Same iterate-a-copy rule: closing a prompt settles it, which un-registers it from the set.
		for (const prompt of [...this.openAddUnderPrompts]) prompt.close();
		// Same rule for the Click action… modals: closing one un-registers it (and closes its command picker).
		for (const modal of [...this.openClickActionModals]) modal.close();
		this.openRemoteModal?.close();
		this.openRemoteModal = null;
		// Nothing may render on, or stay held for, a closed view: drop the press state and settle any
		// promise a held render handed out so no `awaitRenderSettled()` caller waits on it forever.
		this.closed = true;
		this.pointerGestureActive = false;
		this.contextMenuGesture = false;
		this.stopWatchingContextMenu();
		this.renderAfterPointerGesture = false;
		this.heldRenderKind = null;
		this.heldRender?.settle();
		this.heldRender = null;
	}

	/** True when a press began inside an Atlas pane: the toolbar, filter box, section headers and
	 * rows of any Atlas leaf, this one or the other. */
	private isInsideAtlasPane(target: EventTarget | null): boolean {
		const el = target as Element | null;
		return !!el && typeof el.closest === "function" && el.closest(ATLAS_PANE_SELECTOR) !== null;
	}

	/** Obsidian's context menu is a `.menu` element appended straight to `document.body`. */
	private isContextMenuOpen(): boolean {
		return document.body.querySelector(":scope > .menu") !== null;
	}

	/** From a right-click's `contextmenu` on: once the menu has been seen open and is then gone, the press is over,
	 * whichever way it closed. A menu closed with the keyboard sends no pointer event, so the hold would otherwise
	 * outlive it and every render (Tephra coming back, say) stays held until the pointer moves. */
	private watchContextMenuClose(): void {
		this.stopWatchingContextMenu();
		if (typeof MutationObserver === "undefined") return;
		let seenOpen = false;
		const watcher = new MutationObserver(() => {
			if (this.isContextMenuOpen()) {
				seenOpen = true;
			} else if (seenOpen) {
				this.endPointerGesture();
			}
		});
		watcher.observe(document.body, { childList: true });
		this.contextMenuWatcher = watcher;
	}

	private stopWatchingContextMenu(): void {
		this.contextMenuWatcher?.disconnect();
		this.contextMenuWatcher = null;
	}

	/** Ends the current press and, if renders were held for it, queues the one render that covers
	 * them all (through `queueRender`, so it runs from `setTimeout(0)`, after the click). */
	private endPointerGesture(): void {
		this.pointerGestureActive = false;
		this.contextMenuGesture = false;
		this.stopWatchingContextMenu();
		if (!this.renderAfterPointerGesture) return;
		this.renderAfterPointerGesture = false;
		const kind = this.heldRenderKind ?? "other";
		this.heldRenderKind = null;
		withRenderCause(kind, () => this.queueRender());
	}

	/** The release paths that can arrive while a right-click's menu is still up (`pointerup`, or a
	 * `pointermove` with no button held): the press stays held until the menu has closed, and the
	 * next such event after that ends it. Without a context menu this is `endPointerGesture()`. */
	private endPointerGestureUnlessMenuOpen(): void {
		if (this.contextMenuGesture && this.isContextMenuOpen()) return;
		this.endPointerGesture();
	}

	/** Records that a render was asked for mid-press and returns the promise it will settle, shared
	 * by every request in the press so they merge into the one render after it. */
	private holdRender(): Promise<void> {
		this.renderAfterPointerGesture = true;
		this.heldRenderKind ??= renderCauseOr("other");
		if (!this.heldRender) {
			let settle!: () => void;
			const promise = new Promise<void>((resolve) => (settle = resolve));
			this.heldRender = { promise, settle };
		}
		// `awaitRenderSettled()` follows `latestRenderPromise`: a held render counts as pending.
		this.latestRenderPromise = this.heldRender.promise;
		return this.heldRender.promise;
	}

	/** Collapses bursts of index/view change events (a drag can fire several) into one render. While a
	 * press is under way inside an Atlas pane the request is held instead, and runs once after it. */
	private queueRender(): void {
		// A render must wait while a press that began inside an Atlas pane is under way. The very first
		// render never waits (there is no row to protect yet, and `onOpen` awaits it).
		if (this.pointerGestureActive && !this.closed && this.lastRenderedViewId !== null) {
			void this.holdRender();
			return;
		}
		if (this.renderQueued) return;
		this.renderQueued = true;
		// Render log: the first request in a burst names the render; later ones coalesce into it.
		this.queuedRenderKind = renderCauseOr("other");
		window.setTimeout(() => {
			this.renderQueued = false;
			const queuedKind = this.queuedRenderKind ?? "other";
			this.queuedRenderKind = null;
			if (this.closed) return;
			withRenderCause(queuedKind, () => void this.render());
		}, 0);
	}

	/** PR 15 fix (Dan-found): Glow/Retain icons/Retained icon color are read fresh on every render,
	 * but nothing was triggering a render when they changed in Settings — `unitIndex`/`viewsManager`
	 * changes already auto-refresh via `queueRender` (wired in `onOpen`), these plain settings don't
	 * go through either, so toggling one silently had no visible effect until something else
	 * happened to re-render. Called by the settings tab right after `saveSettings()` for exactly
	 * these toggles. */
	refresh(): void {
		withRenderCause("settings", () => this.queueRender());
	}

	/** PR-4 (G1/E5): Tephra's source list or reachability changed (a source added, removed, gone or back), so the
	 * Inbox sections may have. Queued like any other change: no full reload, and the scroll position is kept. */
	refreshForTephra(): void {
		withRenderCause("other", () => this.queueRender());
	}

	/** PR-11 (G4): a source was renamed. Its fold state is already moved (`remapSourcePaths` rewrites
	 * `expandedInboxSources` before this is called), so the Inbox is only re-rendered: its row reads `<new>` in its
	 * A-Z place. */
	renameSourceSection(_oldName: string, _newName: string): void {
		this.refreshForTephra();
	}

	/** PR-7 (G21): called from `main.ts`'s vault `"modify"` listener on every file save — refreshes
	 * every CSV-sourced node in the active view whose `csvSource.path` matches the modified file.
	 * Scoped to the active view only, mirroring `refreshApiSourcesOnViewLoad`/`syncRefreshTimers`'s own
	 * scoping (a Folder in a non-active view has no live timer either). */
	notifyCsvFileModified(path: string): void {
		const view = this.plugin.viewsManager.getActiveView();
		for (const node of this.collectCsvSourceNodes(view.root)) {
			if (sourceFieldsOf(node).csvSource?.path === path) this.refreshCsvSource(view, node, "automatic");
		}
		for (const { node, holder } of collectExtraSources(view.root)) {
			if (holder.csvSource?.path === path) this.refreshCsvSource(view, node, "automatic", holder);
		}
	}

	/** PR-8 (G21): same role as `notifyCsvFileModified` above, for Markdown Table sources — called
	 * from `main.ts`'s vault `"modify"` listener on every file save, reusing the exact same
	 * refresh-toggle plumbing (no new refresh UI). */
	notifyMarkdownTableFileModified(path: string): void {
		const view = this.plugin.viewsManager.getActiveView();
		for (const node of this.collectMarkdownTableSourceNodes(view.root)) {
			if (sourceFieldsOf(node).markdownTableSource?.path === path) this.refreshMarkdownTableSource(view, node, "automatic");
		}
		for (const { node, holder } of collectExtraSources(view.root)) {
			if (holder.markdownTableSource?.path === path) this.refreshMarkdownTableSource(view, node, "automatic", holder);
		}
	}

	// --- G1/G5/G6/G11: API-backed Folders ---------------------------------------------------------

	/** G5a/PR-4 (G10): refreshes every API source in the active view that has "refresh when Atlas view
	 * loads" on. PR-1 (G4): every Folder (inside and outside), CSV and markdown-table source in the
	 * active view refreshes on load with no toggle — those three types have no refresh settings at all
	 * any more, and their live triggers (vault events, file saves) cover everything between loads. */
	private refreshApiSourcesOnViewLoad(): void {
		const view = this.plugin.viewsManager.getActiveView();
		for (const node of this.collectApiSourceNodes(view.root)) {
			if (sourceFieldsOf(node).apiSource?.refreshOnViewLoad) this.refreshApiSource(view, node, "automatic");
		}
		for (const node of this.collectFolderSourceNodes(view.root)) {
			this.refreshFolderSource(view, node);
		}
		for (const node of this.collectCsvSourceNodes(view.root)) {
			this.refreshCsvSource(view, node, "automatic");
		}
		for (const node of this.collectMarkdownTableSourceNodes(view.root)) {
			this.refreshMarkdownTableSource(view, node, "automatic");
		}
		for (const { node, holder } of collectExtraSources(view.root)) {
			if (holder.apiSource?.refreshOnViewLoad) this.refreshApiSource(view, node, "automatic", holder);
			if (holder.csvSource) this.refreshCsvSource(view, node, "automatic", holder);
			if (holder.markdownTableSource) this.refreshMarkdownTableSource(view, node, "automatic", holder);
		}
	}

	/** G11/F10: re-checks every Outside-Vault Folder source in the active view on focus-regain —
	 * recomputes its children (via `refreshFolderSource`, which looks the current device-local path up
	 * fresh) so a since-resolved or since-unresolved path's managed children reappear/clear
	 * automatically; the indicator dot itself needs no separate refresh call since it already
	 * recomputes `resolveOutsidePath` live on every render. */
	private refreshOutsideFolderSourcesOnFocus(): void {
		// PR-2 (G7): focus is also the retry for a closed or failed watcher, so a replugged drive
		// reconnects here, before the rows reconcile below.
		this.plugin.outsideFolderWatchers.retry();
		const view = this.plugin.viewsManager.getActiveView();
		for (const node of this.collectFolderSourceNodes(view.root)) {
			if (folderSourceOf(node)?.location === "outside") this.refreshFolderSource(view, node);
		}
	}

	/** PR-1 (G11b): every node is visited and every node's children are walked, units included, so a
	 * sourced node nested anywhere in the tree still refreshes at load and on its timer. */
	private collectApiSourceNodes(nodes: ViewNode[]): ViewNode[] {
		const out: ViewNode[] = [];
		for (const node of nodes) {
			if (sourceFieldsOf(node).apiSource) out.push(node);
			out.push(...this.collectApiSourceNodes(childrenOf(node)));
		}
		return out;
	}

	/** PR-4 (G10): same walk as `collectApiSourceNodes`, for Folder sources — kept as its own
	 * function rather than merged into one, since the two are gated/dispatched on different fields
	 * (`apiSource` vs `folderSource`) at every call site anyway. */
	private collectFolderSourceNodes(nodes: ViewNode[]): ViewNode[] {
		const out: ViewNode[] = [];
		for (const node of nodes) {
			if (folderSourceOf(node)) out.push(node);
			out.push(...this.collectFolderSourceNodes(childrenOf(node)));
		}
		return out;
	}

	/** PR-7 (G21): same walk as `collectApiSourceNodes`/`collectFolderSourceNodes`, for CSV sources —
	 * kept as its own function for the same reason the other two are: each is gated/dispatched on its
	 * own field at every call site anyway. */
	private collectCsvSourceNodes(nodes: ViewNode[]): ViewNode[] {
		const out: ViewNode[] = [];
		for (const node of nodes) {
			if (sourceFieldsOf(node).csvSource) out.push(node);
			out.push(...this.collectCsvSourceNodes(childrenOf(node)));
		}
		return out;
	}

	/** PR-8 (G21): same walk as `collectCsvSourceNodes`, for Markdown Table sources. */
	private collectMarkdownTableSourceNodes(nodes: ViewNode[]): ViewNode[] {
		const out: ViewNode[] = [];
		for (const node of nodes) {
			if (sourceFieldsOf(node).markdownTableSource) out.push(node);
			out.push(...this.collectMarkdownTableSourceNodes(childrenOf(node)));
		}
		return out;
	}

	/** G5b/F3: (re)schedules this Atlas view's "Refresh every X minutes" timers against the active
	 * View's current set of eligible API sources. PR-1 (G2): Folder, CSV and markdown-table sources no
	 * longer have that setting, so they never get a timer here. Called after every render, so a saved
	 * config change (interval edited, toggle flipped, source removed) reschedules cleanly on the very
	 * next render rather than needing a dedicated call site of its own for each way that can happen. */
	private syncRefreshTimers(view: View): void {
		const apiNodes = this.collectApiSourceNodes(view.root)
			.filter((node) => sourceFieldsOf(node).apiSource?.refreshEveryMinutesEnabled)
			.map((node) => ({
				id: headersKeyOf(node),
				enabled: true,
				minutes: sourceFieldsOf(node).apiSource?.refreshEveryMinutes ?? MIN_REFRESH_MINUTES,
				lastFetchedAt: sourceFieldsOf(node).apiCache?.fetchedAt ?? null,
			}));
		// PR-10: a second API hierarchy on a row has its own timer, keyed by its device-local key.
		for (const { node, holder } of collectExtraSources(view.root)) {
			if (!holder.apiSource?.refreshEveryMinutesEnabled) continue;
			apiNodes.push({ id: sourceStoreKey(node, holder), enabled: true, minutes: holder.apiSource.refreshEveryMinutes ?? MIN_REFRESH_MINUTES, lastFetchedAt: holder.apiCache?.fetchedAt ?? null });
		}
		this.refreshEveryTimers.sync(apiNodes, (nodeId) => {
			const activeView = this.plugin.viewsManager.getActiveView();
			const apiTarget = this.collectApiSourceNodes(activeView.root).find((n) => headersKeyOf(n) === nodeId);
			if (apiTarget) {
				this.refreshApiSource(activeView, apiTarget, "automatic");
				return;
			}
			const extra = collectExtraSources(activeView.root).find((e) => sourceStoreKey(e.node, e.holder) === nodeId);
			if (extra) this.refreshApiSource(activeView, extra.node, "automatic", extra.holder);
		});
	}

	/** R8/G13: the one choke point every refresh trigger in this file goes through (view-load, the
	 * every-X-minutes timer, "Refresh now", post-save) — mobile shows cached rows only and can never
	 * trigger a live request. `trigger` (G5/G6b) distinguishes "Refresh now" (always asks again when a
	 * delete needs confirming) from the two automatic triggers (ask at most once per Folder). */
	refreshApiSource(view: View, row: ViewNode, trigger: "manual" | "automatic" = "manual", holder?: HierarchyLike): void {
		// PR-10: `holder` is one of the row's several source hierarchies; the controller sees it as a row of its own
		// (`sourceFacet`), keyed by that hierarchy's device-local key. Without it, the row's one source, as before.
		const node = facetOf(row, holder);
		const apiSource = sourceFieldsOf(node).apiSource;
		if (!apiSource || Platform.isMobile) return;
		const headers = this.plugin.apiHeadersStore.get(node.id);
		void this.plugin.apiSourceController.refresh(node, apiSource, headers, (changed) => withRenderCause("folder-source-refresh", () => (changed ? this.plugin.viewsManager.notifyExternalMutation() : undefined)), {
			requestImpl: obsidianRequestImpl,
			trigger,
			confirmDelete: (count) =>
				new Promise((resolve) => {
					const modal = new ConfirmDeleteRowsModal(this.plugin.app, count, (answer) => {
						this.openConfirmDeleteModals = this.openConfirmDeleteModals.filter((m) => m !== modal);
						resolve(answer);
					});
					this.openConfirmDeleteModals.push(modal);
					modal.open();
				}),
		});
	}

	/** PR-4 (G3/G10/F5): resolves and reconciles an Inside-Vault Folder source's children against its
	 * target folder. Purely a data-layer operation (`ViewsManager.refreshFolderSource` only reads the
	 * vault, never writes it) — the resulting real unit children render for free through the normal
	 * tree, with no Folder-source-specific rendering path. */
	refreshFolderSource(view: View, node: ViewNode): void {
		// PR-5: Outside-Vault reconciliation needs the device-local path, which `ViewsManager` itself
		// never holds (same reason `apiHeadersStore` lookups live here, not in `ViewsManager`, for API
		// sources) — looked up fresh on every call so a since-changed path is always current.
		const outsidePath = folderSourceOf(node)?.location === "outside" ? this.plugin.folderSourcePathStore.get(node.id) : undefined;
		withRenderCause("folder-source-refresh", () => this.plugin.viewsManager.refreshFolderSource(view.id, node.id, outsidePath));
	}

	/** PR-7 (G17-G19/G21-G23): the CSV equivalent of `refreshApiSource` — a vault file read stands in
	 * for the HTTP fetch, so (unlike `refreshApiSource`) this deliberately has no `Platform.isMobile`
	 * guard: reading a file already in the vault works offline/on mobile exactly as well as it does on
	 * desktop, there's no live request to skip. */
	refreshCsvSource(view: View, row: ViewNode, trigger: "manual" | "automatic" = "manual", holder?: HierarchyLike): void {
		const node = facetOf(row, holder);
		const csvSource = sourceFieldsOf(node).csvSource;
		if (!csvSource) return;
		// PR-1 R4 fix -> PR-2 (S3): a refresh that found nothing comparably different neither writes
		// data.json nor notifies — this runs on every view load/switch with no toggle, so a save or a
		// re-render here would churn for a no-op refresh.
		void this.plugin.csvSourceController.refresh(
			node,
			csvSource,
			(changed) => withRenderCause("folder-source-refresh", () => (changed ? this.plugin.viewsManager.notifyExternalMutation() : undefined)),
			{
				vault: this.plugin.app.vault,
				trigger,
				confirmDelete: (count) =>
					new Promise((resolve) => {
						const modal = new ConfirmDeleteRowsModal(this.plugin.app, count, (answer) => {
							this.openConfirmDeleteModals = this.openConfirmDeleteModals.filter((m) => m !== modal);
							resolve(answer);
						});
						this.openConfirmDeleteModals.push(modal);
						modal.open();
					}),
			}
		);
	}

	/** PR-8 (G17-G20/G22-G24): the Markdown Table equivalent of `refreshCsvSource` — same no-mobile-
	 * guard reasoning (a vault file read, not a live request). */
	refreshMarkdownTableSource(view: View, row: ViewNode, trigger: "manual" | "automatic" = "manual", holder?: HierarchyLike): void {
		const node = facetOf(row, holder);
		const markdownTableSource = sourceFieldsOf(node).markdownTableSource;
		if (!markdownTableSource) return;
		// PR-1 R4 fix -> PR-2 (S3): same no-op guard as `refreshCsvSource` above.
		void this.plugin.markdownTableSourceController.refresh(
			node,
			markdownTableSource,
			(changed) => withRenderCause("folder-source-refresh", () => (changed ? this.plugin.viewsManager.notifyExternalMutation() : undefined)),
			{
				vault: this.plugin.app.vault,
				trigger,
				confirmDelete: (count) =>
					new Promise((resolve) => {
						const modal = new ConfirmDeleteRowsModal(this.plugin.app, count, (answer) => {
							this.openConfirmDeleteModals = this.openConfirmDeleteModals.filter((m) => m !== modal);
							resolve(answer);
						});
						this.openConfirmDeleteModals.push(modal);
						modal.open();
					}),
			}
		);
	}

	/** R3/G7: `duplicateNode` deep-copies `apiSource` itself, but the device-local headers for it (and
	 * for any nested sourced Folder in the duplicated subtree) live outside the synced view tree in
	 * `ApiHeadersStore` — copied across separately here using the original/clone id pairs, or the copy's
	 * first refresh of a token-authed API would fail 401 despite its modal showing the same settings. */
	private duplicateFolder(view: View, node: ViewNode): void {
		const clone = this.plugin.viewsManager.duplicateNode(view.id, node.id);
		if (!clone) return;
		const pairs: ApiSourceIdPair[] = collectApiSourceNodeIdPairs(node, clone);
		for (const pair of pairs) {
			const headers = this.plugin.apiHeadersStore.get(pair.originalId);
			if (headers.length > 0) this.plugin.apiHeadersStore.set(pair.cloneId, headers);
		}
		// PR-5 (G6/F6 mirror of the headers copy above): an Outside-Vault Folder source's device-local
		// path has the same "lives outside the synced tree" problem `duplicateNode` can't solve on its
		// own — copied across the same way, scoped to Outside-Vault sourced nodes in the subtree.
		const outsidePairs = collectOutsideFolderSourceNodeIdPairs(node, clone);
		let copiedOutsidePath = false;
		for (const pair of outsidePairs) {
			const path = this.plugin.folderSourcePathStore.get(pair.originalId);
			if (path) {
				this.plugin.folderSourcePathStore.set(pair.cloneId, path);
				copiedOutsidePath = true;
			}
		}
		// PR-2 R4 fix: `duplicateNode` above already saved and notified before this loop ever ran, so
		// the watcher-sync listener it triggered read the clone's outside path as unset and opened no
		// watcher for it. Re-notifying now (no second save — the path store isn't part of `data.json`)
		// re-runs that same sync with the path now in place.
		if (copiedOutsidePath) this.plugin.viewsManager.notifyChange();
	}

	/** G9: opens an API item's already-attached note/block/module. Only ever called once `item.noteRef`
	 * is set (R7: a click on an unattached item is a no-op — attaching is a deliberate, menu-driven
	 * action, not an accidental side effect of the default click). */
	private async openApiItemAttachment(item: ApiItemState): Promise<void> {
		if (!item.noteRef) return;
		await this.openRef(item.noteRef);
	}

	/** G9: creates a new note (file), block, or module (folder) and attaches it to this API item as
	 * its one attachment, replacing whatever was attached before. Mirrors the existing "Add
	 * note"/"Add block"/"Add module" creation shapes elsewhere in this file (`addFile`, `addBlock`,
	 * `addFolder`) rather than inventing a fourth. */
	private async attachApiItem(view: View, folderNode: ViewNode, item: ApiItemState, kind: "file" | "block" | "folder"): Promise<void> {
		const { vault } = this.plugin.app;
		// R14: the API label is arbitrary upstream data — '/' or '\\' would otherwise be read as
		// path separators (nesting into/creating folders vault.create/createFolder don't expect)
		// and ':' throws on some platforms; sanitising keeps the created file/folder name a sibling
		// in the current location, matching every other "Add …" action in this file.
		const label = sanitizeFileName(item.label.trim()) || "Untitled";
		let ref: UnitRef;
		let openable: TFile | null = null;
		if (kind === "file") {
			const file = await vault.create(await this.uniquePath(label, "md"), "");
			ref = { kind: "file", path: file.path };
			openable = file;
		} else if (kind === "folder") {
			const folder = await vault.createFolder(await this.uniquePath(label, null));
			ref = { kind: "folder", path: folder.path };
			// R14: "Add module" created a plain folder with nothing else linked to it, so openRef's
			// folder branch (which only ever opens a *found* interface note) had nothing to open —
			// a click on the row silently did nothing. Give it the same interface note the existing
			// module flow creates (`createInterfaceNote`, used from the bucket unit's own menu).
			openable = await createInterfaceNote(this.plugin.app, folder);
		} else {
			const poolFolder = this.plugin.settings.poolFolder;
			if (!(vault.getAbstractFileByPath(poolFolder) instanceof TFolder)) await vault.createFolder(poolFolder);
			let path: string;
			do {
				path = `${poolFolder}/${generateBlockId(new Date())}.md`;
			} while (vault.getAbstractFileByPath(path));
			const file = await vault.create(path, `# ${item.label}\n`);
			ref = { kind: "block", path: file.path, subpath: file.basename };
			openable = file;
		}
		this.plugin.viewsManager.setApiItemNoteRef(view.id, folderNode.id, item.id, ref);
		if (openable) {
			const leaf = this.plugin.app.workspace.getLeaf(false);
			await leaf.openFile(openable);
			if (kind === "block") this.plugin.app.workspace.getActiveViewOfType(MarkdownView)?.editor.setCursor({ line: 1, ch: 0 });
		}
	}

	/** G9/G26/G28: "Add note / block / module" plus (G29: gated on the item's shared placeholder tag,
	 * never an API-specific check) "Remove attachment" whenever `noteRef` is set, and "Remove"
	 * whenever the row is `notFound` — the only context-menu actions for a placeholder item besides
	 * status (G10: no drag, nest, reorder, rename, or duplicate, all of which require a real
	 * `ViewNode`, which items never get). With action = run command, the attachment stays reachable
	 * from this menu. Status itself is set via the dot click (R5), not this menu. Remove/Remove
	 * attachment are additive — "Open attachment"/"Add note"/"Add block"/"Add module" keep their
	 * existing conditions and ordering. */
	private showApiItemMenu(evt: MouseEvent, view: View, staleFolderNode: ViewNode, staleItem: ApiItemState): void {
		// T1: read the row as it is now, not as it was when this row was drawn (see `liveApiRow`).
		const live = liveApiRow(this.plugin.viewsManager, view, staleFolderNode, staleItem);
		if (!live) return;
		const { folderNode, item } = live;
		const menu = new Menu();
		const isPlaceholder = item.kind === PLACEHOLDER_ROW_KIND;
		// Atlas-18 (G15): API item rows only (a row of an API source), never a Table or CSV row.
		if (sourceFieldsOf(folderNode).apiSource) {
			menu.addItem((mi) => mi.setTitle("Click action…").setIcon("mouse-pointer-click").onClick(() => this.openClickActionModal(view, folderNode, item)));
			// G10: only while an Item override is set (an explicit None counts); one click removes it.
			if (item.clickAction !== undefined) {
				menu.addItem((mi) =>
					mi.setTitle("Clear click action").setIcon("x").onClick(() => this.plugin.viewsManager.setApiItemClickAction(view.id, folderNode.id, item.id, undefined))
				);
			}
			menu.addSeparator();
		}
		if (item.noteRef) {
			menu.addItem((mi) => mi.setTitle("Open attachment").setIcon("file-text").onClick(() => void this.openApiItemAttachment(item)));
			menu.addSeparator();
		}
		menu.addItem((mi) => mi.setTitle("Add note").setIcon("file-plus").onClick(() => void this.attachApiItem(view, folderNode, item, "file")));
		menu.addItem((mi) => mi.setTitle("Add block").setIcon("square-plus").onClick(() => void this.attachApiItem(view, folderNode, item, "block")));
		menu.addItem((mi) => mi.setTitle("Add module").setIcon("folder-plus").onClick(() => void this.attachApiItem(view, folderNode, item, "folder")));
		if (isPlaceholder && (item.noteRef || item.notFound)) menu.addSeparator();
		// G28: a manual backstop, available for any reason noteRef went stale — not conditioned on
		// G27's auto-clear having run or being able to.
		if (isPlaceholder && item.noteRef) {
			menu.addItem((mi) =>
				mi.setTitle("Remove attachment").setIcon("unlink").onClick(() => this.plugin.viewsManager.clearApiItemNoteRef(view.id, folderNode.id, item.id))
			);
		}
		// G26: no bulk remove (F3), no undo (F4) — deletes the apiItemState entry outright, immediately.
		if (isPlaceholder && item.notFound) {
			menu.addItem((mi) =>
				mi.setTitle("Remove").setIcon("trash-2").onClick(() => this.plugin.viewsManager.removeApiItem(view.id, folderNode.id, item.id))
			);
		}
		menu.showAtMouseEvent(evt);
	}

	/** G9/G9b, Atlas-18 (G11): what a click or Enter on an API item row does. Runs the precedence chain in
	 * `runApiItemClick`: Item override, then the source's Click function (only when it has one, and only for
	 * a plain click or Enter: `allowFunction`), then the source click action, then open attachment (only
	 * ever the source's own Open attachment step). The first layer that decides stops the chain. */
	private async handleApiItemClick(view: View, staleFolderNode: ViewNode, staleItem: ApiItemState, allowFunction = true): Promise<void> {
		// T1: decide from the row as it is now (see `liveApiRow`), never from the draw-time objects.
		const live = liveApiRow(this.plugin.viewsManager, view, staleFolderNode, staleItem);
		if (!live) return;
		const { folderNode, item } = live;
		let functionLayer: ReturnType<typeof clickFunctionLayerFor>;
		if (allowFunction && sourceFieldsOf(folderNode).apiSource?.clickFunction?.trim()) {
			functionLayer = clickFunctionLayerFor(folderNode, clickRunnerFor(this, this.plugin.app));
		}
		await runApiItemClick(
			{
				item,
				// E16: an override runs only under a live API source, never on a Table/CSV row or a removed source.
				overrideApplies: !!sourceFieldsOf(folderNode).apiSource,
				sourceAction: resolveClickAction(sourceFieldsOf(folderNode).apiSource),
				// Only an API source has a Click function (never Table/CSV rows), and an Item override that
				// decided first never reaches it. A modifier-click or a click on a row control never runs it.
				functionLayer,
			},
			{
				// E9: debounced per row by the shared runner. The key joins the owning node and the item id, so
				// two sources that happen to share an item id never debounce each other.
				runOverride: (action) => this.runClickAction({ id: `${folderNode.id}:${item.id}` }, action),
				// PR-1 R1 (PR-4): the source's terminal command is debounced on the same per-row key, so a click
				// followed by Enter inside 1 s runs it once. When the Click function layer is present it has
				// already claimed the key for this very click (a fall-through reaches here), so claiming again
				// would wrongly swallow the run. Open attachment is idempotent and stays undebounced.
				runSourceCommand: () => {
					if (!functionLayer && !clickRunnerFor(this, this.plugin.app).tryStart(`${folderNode.id}:${item.id}`)) return;
					return this.runApiSourceCommand(folderNode, item);
				},
				openAttachment: () => this.openApiItemAttachment(item),
			}
		);
	}

	/** G9b: the source's own "Run terminal command" click action (unchanged by Atlas-18): `{field}` placeholders
	 * resolve from the cached row. */
	private async runApiSourceCommand(folderNode: ViewNode, item: ApiItemState): Promise<void> {
		// G13: Click-action commands are not available on mobile
		if (Platform.isMobile) return;
		const command = sourceFieldsOf(folderNode).apiSource?.command;
		if (!command || !command.trim()) return;

		const tokenResult = tokenizeCommand(command);
		if (!tokenResult.ok) {
			new Notice(`Atlas: command error — ${tokenResult.error}`);
			return;
		}

		// Read extra fields from the cached mapped row
		const cachedRow = sourceFieldsOf(folderNode).apiCache?.rows.find((r) => r.id === item.id);
		const extra = cachedRow?.extra;

		const resolved = resolveArgv(tokenResult.tokens, extra);
		if (!resolved.ok) {
			new Notice(`Atlas: ${resolved.error}`);
			return;
		}

		await executeApiCommand(resolved.argv);
	}

	/** Atlas-18 (G3): runs a Bucket row's Click action. Fire-and-forget: the runner never rejects, shows its
	 * own failure notices and changes no state. `node.id` is the debounce key (E9); an API item passes its own key. */
	private runClickAction(node: Pick<ViewNode, "id">, action: ClickAction): void {
		void clickRunnerFor(this, this.plugin.app).run(node.id, action);
	}

	/** G8: a throwaway pseudo-`ViewNode` so an API item can go through the same status-resolution
	 * machinery as a real node, without ever being inserted into `children[]` (G10 — API items are
	 * never draggable/nestable/reorderable/removable/renamable/duplicatable, which would otherwise
	 * need special-casing throughout the drag/drop and context-menu code if they lived there). */
	private pseudoNodeForApiItem(item: ApiItemState): ViewNode {
		return { id: item.id, type: "unit", explicitStatusId: item.explicitStatusId };
	}

	private renderApiItemRow(item: ApiItemState, container: HTMLElement, view: View, folderNode: ViewNode, depth: number, ancestors: StatusGovernance[]): void {
		const pseudo = this.pseudoNodeForApiItem(item);
		const row = container.createDiv({ cls: "atlas-row atlas-row-unit atlas-row-api-item" });
		row.style.paddingLeft = `${depth * 16}px`;
		// PR-6 (G9): a row of a data-source hierarchy never leaves it by drag (it has no `draggable` attribute and no
		// dragstart listener, so it is never draggable; the pinned markup stays as it was), and nothing is dropped onto it.
		const sourceHierarchy = readOnlyShownHierarchy(folderNode);
		if (sourceHierarchy) wireReadOnlyDropRefusal(row, sourceHierarchy, {
				isDragging: () => !!this.dragPayload,
				clearIndicators: () => {
					this.clearDropIndicator();
					this.clearSortedDropOutline();
				},
				endDrag: () => {
					this.dragPayload = null;
				},
		});
		row.toggleClass("atlas-not-found", !!item.notFound);
		// PR-1.F1 (G3): a Table/API/CSV placeholder row with a note/block/module attached (`noteRef`,
		// always a real vault ref — see `attachApiItem`, never an Outside-Vault path) highlights the
		// same way a bucket row does once that attachment is the open note. No `data-ref-key` at all
		// while unattached, same as before this PR.
		if (item.noteRef) row.dataset.refKey = unitRefKey(item.noteRef);
		row.createDiv({ cls: "atlas-chevron" }); // empty spacer — keeps icons aligned at this depth, same as any childless row
		const iconEl = row.createDiv({ cls: "atlas-icon" });
		// R5: routes the dot click to the API item's own status setter — `pseudo` has no real `ViewNode`
		// counterpart `setExplicitStatus` (the default) could resolve.
		this.renderRowIcon(iconEl, view, pseudo, ancestors, "plug", (statusId) =>
			this.plugin.viewsManager.setApiItemStatus(view.id, folderNode.id, item.id, statusId)
		);
		row.createSpan({ cls: "atlas-row-text", text: item.label });
		if (item.secondary) row.createSpan({ cls: "atlas-row-secondary", text: item.secondary });
		if (item.notFound) {
			// R4: previously rendered "not found" with no date — G6 requires the last-seen date too.
			// R13: format as ISO-date (2026-09-25), matching the spec's example, rather than
			// `toLocaleDateString`'s locale-dependent format (25/09/2026 in en-GB).
			// R19: format the *local* calendar date — `lastSeenAt` is a UTC ISO string, and slicing it
			// directly reports the UTC date, which can be a day behind the local one near midnight.
			const text = item.lastSeenAt ? `not found, last seen ${formatLocalDateFromIso(item.lastSeenAt)}` : "not found";
			row.createSpan({ cls: "atlas-row-secondary", text });
		}

		// G9/G9b: click opens attachment or runs terminal command per source clickAction config
		// Middle-click on an API item row does nothing, but must not start browser autoscroll.
		row.addEventListener("mousedown", suppressMiddleButtonAutoscroll);
		row.addEventListener("click", (evt) => {
			// T1: the override is read from the live row; the draw-time `item` may be a replaced object.
			const live = liveApiRow(this.plugin.viewsManager, view, folderNode, item);
			if (!live) return;
			// F5: once a row has an Item override, a modifier-click or a click on one of its controls never
			// runs anything. With no override the click behaves exactly as before (F8).
			const plain = !hasModifier(evt) && !evt.defaultPrevented && !clickHitsRowControl(evt, row, false);
			if (!plain && hasActiveItemOverride(live.item, !!sourceFieldsOf(live.folderNode).apiSource)) return;
			// The Click function is an action too (F5): a modifier-click or a control click skips it and
			// carries on with the source click action exactly as it did before the function existed.
			void this.handleApiItemClick(view, folderNode, item, plain);
		});
		// Atlas-18 (G16): a Bucket row like any other for the keyboard. Enter with no modifier runs the same chain
		// as a click; a held key does not repeat the run, and Space, Delete and F2 keep doing nothing here.
		row.tabIndex = 0;
		// PR-1 R2 (PR-4): lets a render keep keyboard focus on this row (see `apiRowFocusKeys`).
		apiRowFocusKeys.set(row, `${folderNode.id}:${item.id}`);
		row.addEventListener("keydown", (evt) => {
			if (evt.key !== "Enter" || hasModifier(evt)) return;
			evt.preventDefault();
			if (!evt.repeat) void this.handleApiItemClick(view, folderNode, item);
		});

		// G9/R7: "Add note / block / module" — status is set via the dot click instead (R5).
		row.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			this.showApiItemMenu(evt, view, folderNode, item);
		});
	}

	/** PR-5: the stand-in node a Disk row is judged by wherever the status code wants a `ViewNode`. It is never put in
	 * a view: the id is the row's path under a prefix no real node id can have, and the only state it carries is the
	 * row's own explicit status. */
	private pseudoNodeForDiskRow(path: string, explicitStatusId: string | undefined): ViewNode {
		return { id: `disk:${path}`, type: "unit", explicitStatusId };
	}

	/** PR-5 (G22/G19): the Disk hierarchy of a module, one level, drawn under its row. The rows are read live from the
	 * vault on every render through the same listing Module contents uses (`module-listing.ts`), so a created or
	 * deleted file appears or goes without a refresh button, and nothing is stored until a row holds a status, note
	 * or fold state. They are mirrors: no `ViewNode`, never counted as placed, no pill, not draggable. */
	private async renderDiskRows(node: ViewNode, container: HTMLElement, view: View, depth: number, ancestors: StatusGovernance[], parentPath?: string, scope: DiskScope = diskScopeOf(node)): Promise<void> {
		// PR-12: for a Folder hierarchy `node` is the sub-folder row whose children are listed (and `scope.host` the row
		// that stores the hierarchy); for Disk both are the module.
		const modulePath = node.ref?.path;
		if (!modulePath) return;
		// PR-7 (G7): `parentPath` is the folder whose direct children are listed. Absent, it is the module's own folder
		// (its Disk); a folder row that resolves to One level or All levels lists its own children through the same call.
		const listPath = parentPath ?? modulePath;
		const isTopLevel = listPath === modulePath;
		const sm = this.plugin.statusesManager;
		const filterActive = !!this.filterText.trim();
		const { listRules, showHidden } = diskListingFor(this.plugin, view, scope, modulePath);
		const listed = listDiskRows(this.plugin.app.vault, listPath, listRules, { showHidden }).rows;
		interface DiskResolved {
			entry: TAbstractFile;
			hidden: boolean;
			pseudo: ViewNode;
			status: StatusDefinition | null;
		}
		const rows: DiskResolved[] = [];
		for (const { entry, hidden } of listed) {
			// PR-7: a folder that does not match itself still shows while a row under it (as far as its depth lists) does.
			if (filterActive && !this.matchesFilter(entry.name) && !(entry instanceof TFolder && diskFolderHasFilterMatch(this.plugin, (name) => this.matchesFilter(name), view, scope, entry.path, listRules, showHidden))) continue;
			const pseudo = this.pseudoNodeForDiskRow(entry.path, this.plugin.viewsManager.getDiskRowState(view.id, scope.host.id, entry.path, scope.hierarchyId)?.explicitStatusId);
			const governor = sm.findGoverningAncestor(ancestors, pseudo);
			const status = governor ? sm.resolveNodeStatus(ancestors, pseudo) : null;
			// Hide beats everything but an active filter, same as for a placed row.
			if (!filterActive && status && governor && ((status.isCompleted && governor.hideCompleted) || (status.isCancelled && governor.hideCancelled))) continue;
			rows.push({ entry, hidden, pseudo, status });
		}

		const directGovernor = withShownSort(node);
		const sortGovernor = sm.findSortGovernor(ancestors);
		const active = activeSortFor(directGovernor, sortGovernor);
		if (active?.mode === "status" && sortGovernor?.statusSetId) {
			const setId = sortGovernor.statusSetId;
			const rankOf = (r: DiskResolved): number => (r.status ? (sm.rankOf(setId, r.status.id) ?? Number.POSITIVE_INFINITY) : Number.POSITIVE_INFINITY);
			const compareRank = (x: number, y: number): number => (x === y ? 0 : x - y);
			rows.sort((a, b) => (active.reverse ? compareRank(rankOf(b), rankOf(a)) : compareRank(rankOf(a), rankOf(b))));
		}
		const directMode = currentSortMode(directGovernor);
		if (directMode === "alphabetical" || directMode === "modified") {
			const keyOf = (r: DiskResolved): SortKey => ({
				name: directMode === "alphabetical" ? r.entry.name : "",
				// A file's own time; a folder has none of its own, so it uses its interface note's, as Modified does elsewhere.
				mtime: directMode === "modified" ? this.resolvedMtimeForSort(r.entry instanceof TFolder ? { kind: "folder", path: r.entry.path } : { kind: "file", path: r.entry.path }) : null,
				placedAt: null,
			});
			rows.sort((a, b) => compareSortKeys(directMode, !!directGovernor.sortReverse, keyOf(a), keyOf(b)));
		}

		// PR-8 (G17): the cut comes last, after the hide filter above and the sort just applied, so a different sort
		// shows a different first 500 and a hidden row never takes a slot or counts toward N. Each unfolded folder has
		// its own limit; the "N more" row closes this folder's rows, after the rows of any folder unfolded inside it.
		const reveals = revealStoreOf(this);
		const capScope = revealScopeOf(view, scope);
		const capKey = revealKey(capScope, listPath);
		const capped = capRows(rows, { limit: reveals.limitFor(capKey) });
		for (const { entry, pseudo, hidden } of capped.shown) {
			this.renderDiskRow(entry, pseudo, container, view, scope, depth, ancestors, hidden);
			// PR-7 (G7): the rows under a folder that lists its children, drawn straight after it in the same container.
			const state = diskFolderState(this.plugin, filterActive, entry, view, scope);
			if (state.listsChildren && !state.folded) await this.renderDiskRows(node, container, view, depth + 1, ancestors, entry.path, scope);
		}
		if (capped.more > 0) renderDiskMoreRow(container, depth, capped.more, () => {
			reveals.set(capKey, nextLimit(capped.limit));
			this.queueRender();
		});
		// PR-6 (G9): a Disk row is a mirror, never a drop target; a drop on the rows is refused with a Notice naming Disk.
		// Wired once per module's list: a nested folder's rows sit inside the same container, so they are covered.
		// PR-12: the rows of a Folder hierarchy share their container with the rows around them, so each one of them
		// is wired on its own (`renderDiskRow`) and the container is left alone.
		if (isTopLevel && scope.kind === "disk") wireReadOnlyDropRefusal(container, readOnlyShownHierarchy(node) ?? { type: "disk", name: DISK_HIERARCHY_NAME }, {
			isDragging: () => !!this.dragPayload,
			clearIndicators: () => {
				this.clearDropIndicator();
				this.clearSortedDropOutline();
			},
			endDrag: () => {
				this.dragPayload = null;
			},
		});
	}


	private renderDiskRow(entry: TAbstractFile, pseudo: ViewNode, container: HTMLElement, view: View, scope: DiskScope, depth: number, ancestors: StatusGovernance[], hidden = false): void {
		const isFolder = entry instanceof TFolder;
		const vm = this.plugin.viewsManager;
		const { depth: folderDepth, listsChildren, folded } = diskFolderState(this.plugin, !!this.filterText.trim(), entry, view, scope);
		const row = container.createDiv({ cls: "atlas-row atlas-row-unit atlas-row-disk-item" });
		row.style.paddingLeft = `${depth * 16}px`;
		row.dataset.diskPath = entry.path;
		// PR-6 (G9): a Disk row is a mirror of the folder, so it never leaves it by drag.
		row.setAttr("draggable", "false");
		// PR-12: a Folder hierarchy's row refuses a drop onto itself the way Disk's container does, naming the hierarchy.
		if (scope.kind === "folder") wireReadOnlyDropRefusal(row, { type: "folder", name: scope.name }, {
				isDragging: () => !!this.dragPayload,
				clearIndicators: () => {
					this.clearDropIndicator();
					this.clearSortedDropOutline();
				},
				endDrag: () => {
					this.dragPayload = null;
				},
			});
		// PR-6 (G21): shown only while Show hidden is on, and then dimmed. A modifier class, not a change to `.atlas-row-text`.
		row.toggleClass("atlas-row-disk-hidden", hidden);
		const chevron = row.createDiv({ cls: "atlas-chevron" }); // the slot keeps icons aligned; only a folder gets the hover chevron
		const iconEl = row.createDiv({ cls: "atlas-icon" });
		// Like an API row, the status dot goes to its own setter: the row has no `ViewNode` for `setExplicitStatus`.
		this.renderRowIcon(iconEl, view, pseudo, ancestors, isFolder ? "folder" : "file", (statusId) =>
			this.plugin.viewsManager.setDiskRowStatus(view.id, scope.host.id, entry.path, statusId, scope.hierarchyId)
		);
		row.createSpan({ cls: "atlas-row-text", text: entry.name });
		if (isFolder) {
			// PR-7 (G7): Off keeps the hover chevron, whose left-click is still "View module contents"; One level and All
			// levels draw the fold chevron instead, and its left-click folds. Either way the chevron's right-click opens
			// the popup with the one Disk entry, where the depth is set (the row's own menu gets nothing new, F1).
			wireHierarchyChevron({
				chevron,
				row,
				shows: listsChildren,
				isModule: true,
				openPopup: (anchor) => openDiskFolderPopup(this.plugin.viewsManager, scope, view, entry.path, anchor),
				openModuleContents: () => this.openModuleContentsModal(entry.path),
			});
			// What the row resolved to, for styling and for a test to read; never stored.
			row.dataset.diskDepth = folderDepth;
			row.toggleClass("atlas-row-disk-folded", folded);
			if (listsChildren) {
				setIcon(chevron, folded ? "chevron-right" : "chevron-down");
				chevron.addEventListener("click", (evt) => {
					evt.stopPropagation();
					// PR-8: a refold and re-unfold starts again from the first 500, here and for every folder under it.
					revealStoreOf(this).reset(revealScopeOf(view, scope), entry.path);
					vm.setDiskRowCollapsed(view.id, scope.host.id, entry.path, !folded, scope.hierarchyId);
				});
			}
		}
		row.addEventListener("mousedown", suppressMiddleButtonAutoscroll);
		row.addEventListener("click", (evt) => {
			if (clickHitsRowControl(evt, row, false)) return;
			if (entry instanceof TFile) void this.openRef({ kind: "file", path: entry.path });
			else if (isFolder) {
				const note = findInterfaceNote(this.plugin.app, entry, this.plugin.settings);
				if (note) void this.openRef({ kind: "file", path: note.path });
			}
		});
		row.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			const menu = new Menu();
			if (entry instanceof TFile) {
				menu.addItem((item) => item.setTitle("Open").setIcon("file-text").onClick(() => void this.openRef({ kind: "file", path: entry.path })));
			}
			if (isFolder) {
				menu.addItem((item) => item.setTitle("View module contents").setIcon("list-tree").onClick(() => this.openModuleContentsModal(entry.path)));
			}
			menu.addItem((item) => item.setTitle("Reveal in native explorer").setIcon("folder-open").onClick(() => this.revealInNativeExplorer(entry.path)));
			// PR-6 (G20): the one new entry. Hide on a visible row, Unhide on a dimmed one (never both), through the same
			// per-module hide list Module contents uses. Plugin data only; the hide list change repaints the tree. Hiding a
			// folder hides everything under it, and an unhide clears the item from every module's list.
			const modulePath = scope.kind === "disk" ? scope.owner.ref?.path : undefined;
			if (modulePath !== undefined) {
				menu.addItem((item) =>
					item
						.setTitle(hidden ? "Unhide" : "Hide")
						.setIcon(hidden ? "eye" : "eye-off")
						.onClick(() => {
							this.plugin.setModuleItemHidden(modulePath, entry.path, !hidden);
							this.queueRender();
						})
				);
			}
			menu.showAtMouseEvent(evt);
		});
	}

	/** R18: does this row's own API rows (not its real `children`) contain a filter match? Part of
	 * `matchesBeneath`: API rows are a Folder's rows too, just not `ViewNode`s (G10), so they need the
	 * same "never hide a match behind a stale fold" treatment. */
	private apiItemsMatchFilter(node: ViewNode): boolean {
		const shown = shownFieldsOf(node);
		if (!shown.apiItemOrder) return false;
		return shown.apiItemOrder.some((itemId) => {
			const item = shown.apiItemState?.[itemId];
			return item ? apiItemMatchesFilter(this.filterText, item.label, item.secondary) : false;
		});
	}

	// --- ref resolution (shared by bucket + inbox rendering) -------------------------------------

	/** PR-1 (G9): a file/block's own file mtime; a module's *interface note's* mtime, since a bare
	 * folder has no meaningful modified time of its own in Obsidian; `null` ("no time" — sorts
	 * last under `"modified"`, G9) for a folder with no interface note yet, or any ref that no
	 * longer resolves to a real vault file. Synchronous — `TFile.stat` is already in memory via
	 * the vault index; no disk read needed, unlike `resolveRef`'s free-block text lookups. */
	private modifiedTimeForRef(ref: UnitRef): number | null {
		if (ref.kind === "folder") {
			const folder = this.plugin.app.vault.getAbstractFileByPath(ref.path);
			if (!(folder instanceof TFolder)) return null;
			const note = findInterfaceNote(this.plugin.app, folder, this.plugin.settings);
			return note ? note.stat.mtime : null;
		}
		const file = this.plugin.app.vault.getAbstractFileByPath(ref.path);
		return file instanceof TFile ? file.stat.mtime : null;
	}

	/** PR-1 (R2): for a row an Outside-Vault Folder source manages, the source's id and its device-local
	 * root path, so Modified can stat the child through the folder-source layer (`outsideChildMtime`)
	 * instead of looking an Outside-relative name up in the vault, which never finds it. `undefined`
	 * for every other row. */
	private outsideSortSource(view: View, node: ViewNode): { ownerId: string; root: string } | undefined {
		if (!this.isOutsideManagedUnit(view, node) || !node.folderSourceOwnerId) return undefined;
		return { ownerId: node.folderSourceOwnerId, root: this.plugin.folderSourcePathStore.get(node.folderSourceOwnerId) };
	}

	/** PR-2 (G9): the Modified-sort-only wrapper around `modifiedTimeForRef` — serves the cached
	 * value from `modifiedMtimeCache` unless `sortRefreshAllowedForThisRender` says this render
	 * pass may recompute, or there's no cached value yet (a ref sorted by Modified for the first
	 * time always resolves its real mtime, trigger or not). */
	private resolvedMtimeForSort(ref: UnitRef, outside?: { ownerId: string; root: string }): number | null {
		// An Outside-Vault child's ref is a name relative to its source's root, so it could collide
		// with a real vault ref of the same path — keyed by its owning source as well.
		const key = outside ? `outside:${outside.ownerId}:${unitRefKey(ref)}` : unitRefKey(ref);
		if (this.sortRefreshAllowedForThisRender || !this.modifiedMtimeCache.has(key)) {
			const value = outside ? outsideChildMtime(outside.root, ref) : this.modifiedTimeForRef(ref);
			this.modifiedMtimeCache.set(key, value);
			return value;
		}
		return this.modifiedMtimeCache.get(key) ?? null;
	}

	private async resolveRef(ref: UnitRef): Promise<RowInfo> {
		const unit = this.unitsByRefKey.get(unitRefKey(ref));
		if (unit) {
			const resolved = await resolveUnit(this.plugin.app, this.plugin.settings, unit, this.plugin.freeBlockTextCache);
			if (resolved)
				return {
					text: resolved.text,
					secondary: resolved.secondary,
					icon: resolved.icon,
					promoted: resolved.promoted,
					added: resolved.added,
					missing: false,
				};
		}
		// Not a unit (or the unit could not be resolved). A placed file/folder whose target still exists
		// in the vault renders as a normal row: a note moved into a module folder with no backlink stops
		// being a unit but is still there. Judged live on every call (no cache) by the shared predicate;
		// no promoted/added flags, since nothing here is a unit. If the path becomes a unit later, the
		// lookup above takes over.
		const present = presentRefEntry(this.plugin.app.vault, ref);
		if (present) {
			return {
				text: presentEntryLabel(present),
				icon: ref.kind === "folder" ? "folder" : "file",
				promoted: false,
				added: false,
				missing: false,
			};
		}
		// F9: refs are never deleted automatically — render greyed as missing rather than crash.
		const fallbackText = ref.kind === "block" ? ref.subpath : (ref.path.split("/").pop() ?? ref.path);
		return {
			text: fallbackText,
			icon: ref.kind === "folder" ? "folder" : ref.kind === "block" ? "quote" : "file",
			promoted: false,
			added: false,
			missing: true,
		};
	}

	/** PR-5 (G8): an Outside-Vault-managed child's `ref.path` is an absolute filesystem path, never
	 * indexed by `UnitIndex` (which only ever knows about vault paths) — `resolveRef`'s normal
	 * `unitsByRefKey` lookup can never find it, and its generic missing-ref fallback would otherwise
	 * wrongly show a "(missing)" badge/remove button for a child whose source currently resolves fine.
	 * Bypasses `resolveRef` entirely for exactly these rows: basename-derived text/icon, never
	 * `missing` — `renderNodeList`'s `isOutsideManagedAndUnresolved` check is what actually keeps an
	 * Outside-Vault child out of view while its source doesn't resolve (R1/R2 fix: the node itself stays
	 * in the persisted tree throughout), so a rendered row here is always one its source currently
	 * vouches for. */
	private resolveOutsideManagedRowInfo(ref: UnitRef): RowInfo {
		const text = ref.kind === "block" ? ref.subpath : (ref.path.split("/").pop() ?? ref.path);
		return { text, icon: ref.kind === "folder" ? "folder" : "file", promoted: false, added: false, missing: false };
	}

	/** PR-5 (G8/F7): true only for a `type: "unit"` node that a specifically Outside-Vault Folder
	 * source manages — the one distinction `renderNode` needs to gate drag/nest/rename off for exactly
	 * these rows while leaving Inside-Vault-managed (and any hand-placed) rows completely unaffected. */
	private isOutsideManagedUnit(view: View, node: ViewNode): boolean {
		if (!node.folderSourceManaged || !node.folderSourceOwnerId) return false;
		const owner = this.plugin.viewsManager.getNode(view.id, node.folderSourceOwnerId);
		return (owner ? sourceFieldsOf(owner) : undefined)?.folderSource?.location === "outside";
	}

	/** PR-5 (R1/R2 fix): true for an Outside-Vault-managed child whose owning source does not
	 * currently resolve on this device. `buildFolderSourceChildren` (`folder-source.ts`) now leaves
	 * these rows exactly as they are in the persisted tree while unresolved — restoring the right
	 * explicit status/collapsed state/manually-nested children once the path resolves again, instead
	 * of deleting and recreating them (R1), and never writing a wiped tree to a synced `data.json`
	 * (R2) — so this is the one place that actually keeps them out of view while unresolved, per the
	 * spec's "render empty... reappear on recovery" (never a deletion). */
	private isOutsideManagedAndUnresolved(view: View, node: ViewNode): boolean {
		if (!node.folderSourceManaged || !node.folderSourceOwnerId) return false;
		const owner = this.plugin.viewsManager.getNode(view.id, node.folderSourceOwnerId);
		if (!owner || folderSourceOf(owner)?.location !== "outside") return false;
		// PR-5 (R10 fix): one stat per owner per render pass, not one per managed child row. Lazily
		// created here too — a caller that reaches this method without going through a real `render()`
		// (e.g. a test driving `renderNodeList` directly against a bare fake `this`) still gets a
		// working, if per-call, cache rather than a crash.
		if (!this.outsideResolvedCache) this.outsideResolvedCache = new Map();
		let resolved = this.outsideResolvedCache.get(owner.id);
		if (resolved === undefined) {
			resolved = resolveOutsidePath(this.plugin.folderSourcePathStore.get(owner.id));
			this.outsideResolvedCache.set(owner.id, resolved);
		}
		return !resolved;
	}

	// --- top-level render --------------------------------------------------------------------------

	/** PR-2.F2 R2: thin wrapper around `renderNow()` so every call site (direct `await`/`void`, and
	 * `queueRender`'s own deferred call) records its promise in `latestRenderPromise` before
	 * returning — synchronously, so no macrotask or microtask can slip in between a call starting
	 * and this being set. See `awaitRenderSettled()`.
	 *
	 * This is also the render entry for the press hold: while a press that began inside an Atlas pane
	 * is under way, `renderNow()` does not run (it would detach the pressed row, and its click would
	 * never fire). The request is held and the returned promise settles once the render that runs
	 * after the press has finished. */
	private render(): Promise<void> {
		if (this.pointerGestureActive && !this.closed && this.lastRenderedViewId !== null) return this.holdRender();
		// Render log: a render that follows a held press is logged with the kind of the request held first.
		const kind = this.heldRenderKind ?? renderCauseOr("other");
		this.heldRenderKind = null;
		// A pane that is not on screen has no size to build against: record the request and render
		// when it is shown. The first render and a closing view always run.
		if (!this.closed && this.lastRenderedViewId !== null && isPaneHidden(this.containerEl)) {
			this.deferHiddenRender(kind);
			const held = this.heldRender;
			if (held) {
				this.heldRender = null;
				this.renderAfterPointerGesture = false;
				held.settle();
			}
			return Promise.resolve();
		}
		const log = this.plugin?.renderLog;
		const startedAt = Date.now();
		const t0 = performance.now();
		let promise = this.renderNow();
		if (log) {
			// `renderNow` bumps `renderSeq` synchronously before its first await, so this is its own id.
			const renderId = this.renderSeq;
			promise = observeRender(log, promise, {
				kind,
				at: startedAt,
				t0,
				isCurrent: () => renderId === this.renderSeq,
				painted: () => this.lastRenderPainted,
			});
		}
		this.latestRenderPromise = promise;
		const held = this.heldRender;
		if (held) {
			// The render that follows a press settles the promise held requests were handed; either
			// outcome counts, a throw stays with the caller of this render.
			this.heldRender = null;
			this.renderAfterPointerGesture = false;
			void promise.then(held.settle, held.settle);
		}
		return promise;
	}

	/** PR-2.F2 R2: waits not just for "a" render to finish, but for whichever render turns out to be
	 * the most recently *started* one by the time the dust settles — including one that starts only
	 * after this call begins waiting (the overlapping-render race `render()`'s own `isCurrent()` guard
	 * describes: a render superseded mid-flight returns early without the newer render necessarily
	 * having finished building the DOM yet). Any caller that needs to inspect the rendered DOM right
	 * after triggering a mutation that may itself queue a render (e.g. via `ViewsManager.onChange`)
	 * should call this instead of trusting a single `await this.render()`. */
	private async awaitRenderSettled(): Promise<void> {
		let prev: Promise<void> | null = null;
		while (this.latestRenderPromise !== prev) {
			prev = this.latestRenderPromise;
			await prev;
		}
	}

	/** A render asked for while the pane is hidden is recorded, not built: the first request's kind is
	 * kept, an entry naming it goes in the render log, and a size watch on the pane waits for it to
	 * be shown. No timer is involved; the watch is Obsidian's own show/hide signal. */
	private deferHiddenRender(kind: RenderTriggerKind): void {
		this.hiddenRenderKind ??= kind;
		this.plugin?.renderLog?.record({ kind, at: Date.now(), durationMs: 0, changed: false });
		if (this.shownWatcher || typeof ResizeObserver === "undefined") return;
		const watcher = new ResizeObserver(() => {
			if (this.closed || isPaneHidden(this.containerEl)) return;
			this.stopShownWatch();
			if (this.hiddenRenderKind !== null) {
				const kind = this.hiddenRenderKind;
				withRenderCause(kind, () => void this.render());
			}
		});
		watcher.observe(this.containerEl);
		this.shownWatcher = watcher;
	}

	private stopShownWatch(): void {
		this.shownWatcher?.disconnect();
		this.shownWatcher = null;
	}

	/** The hidden, same-size sibling `renderNow()` builds the next pane in. It sits next to the live
	 * pane (never inside it) with the live pane's classes and measured box, so layout reads made
	 * while building (inbox window, sticky headers, scroll restore) see the real size. */
	private createStagingPane(live: HTMLElement): HTMLElement {
		const staging = document.createElement("div");
		staging.className = live.className;
		staging.classList.add("atlas-explorer", "atlas-explorer-staging");
		staging.setAttribute("aria-hidden", "true");
		staging.style.top = `${live.offsetTop}px`;
		staging.style.left = `${live.offsetLeft}px`;
		staging.style.width = `${live.offsetWidth}px`;
		staging.style.height = `${live.offsetHeight}px`;
		(live.parentElement ?? this.containerEl).insertBefore(staging, live.nextSibling);
		return staging;
	}

	/** Puts back the pane references the last committed pane owns, undoing what a staged build that
	 * is not going on screen wrote over them. */
	private restoreLivePaneRefs(): void {
		const pane = this.livePane;
		this.filterInputEl = pane?.filterInputEl ?? null;
		this.bucketListEl = pane?.bucketListEl ?? null;
		this.stickyEls = pane?.stickyEls ?? null;
		this.stagedInboxRedraw = null;
		this.stagedInboxDrawNow = null;
	}

	/** Builds the next pane in a hidden staging sibling, then either throws it away (its output equals
	 * what is on screen, so nothing is touched) or puts it on screen in place of the live pane. */
	private async renderNow(): Promise<void> {
		const live = this.containerEl.children[1] as HTMLElement;
		const renderId = ++this.renderSeq;
		const isCurrent = () => renderId === this.renderSeq;
		this.lastRenderPainted = null;
		this.stagedInboxSignature = null;
		this.hiddenRenderKind = null;
		this.stopShownWatch();
		// PR-2 (G9): captured here, before anything below clears `dragPayload`/`inboxDragRowEl`/
		// `bucketDragRowEl` (the commit step at the end) — a render that fires *while*
		// a drag is still live must still see that correctly, not the already-cleared state those
		// lines are about to leave behind. Consumed into `sortRefreshAllowedForThisRender` further
		// down, after the view-switch branch's own `markDirty()` call below so a trigger that fires
		// in *this* render pass (a genuine view switch) is already reflected in this same render.
		const dragInProgress = !!(this.dragPayload || this.inboxDragRowEl || this.bucketDragRowEl || this.nativeDragActive);
		// PR-1.S1: the bucket and inbox share one scroll body (`.atlas-explorer-scroll`) under a
		// fixed toolbar. Capturing its scrollTop here means a click-driven re-render (multi-select,
		// status change, drag drop) doesn't snap the panel back to the top; it's restored after the
		// body is rebuilt, and reset to 0 only on a genuine view switch (below). If another render is
		// still in flight, its target wins: the live body may not have been restored yet.
		const scrollTop = this.pendingScrollTop ?? live.querySelector<HTMLElement>(".atlas-explorer-scroll")?.scrollTop ?? 0;

		this.outsideResolvedCache.clear();
		this.outsideMatchListings.clear();

		const view = this.plugin.viewsManager.getActiveView();
		const allUnits = this.plugin.unitIndex.getUnits();
		this.unitsByRefKey = new Map(allUnits.map((u) => [unitRefKey(unitToRef(u)), u]));
		// G8/E7: a view switch resets the scroll to the top; every other re-render keeps it.
		const restoreScrollTop = view.id === this.lastRenderedViewId ? scrollTop : 0;
		this.pendingScrollTop = restoreScrollTop;
		// E8: the first render after load, a view switch and an emptied pane have no previous output
		// to compare with, so they always paint.
		const mustPaint = view.id !== this.lastRenderedViewId || live.childElementCount === 0;

		const staging = this.createStagingPane(live);
		let committed = false;

		// PR-1 R4: the try/finally starts here, right after `pendingScrollTop` is set above, not just
		// before `renderBucketSection` — a throw from `renderToolbar` or from the view-switch branch
		// just below (both run between the two) would otherwise leave `pendingScrollTop` stuck forever,
		// the same bug the R6 guard below was written to close, just one step too late to catch it.
		try {
			// PR 20: bucket node ids are only meaningful within the view that minted them — switching to
			// a different view and keeping the old selection around would (extremely unlikely id
			// collision aside) just be a stale, meaningless-looking highlight on whatever nodes happen to
			// render next. Inbox selection is unaffected — a ref key means the same thing across views.
			if (view.id !== this.lastRenderedViewId) {
				// R9: G5a is "opening or returning to an Atlas view", not just "Obsidian leaf activation" —
				// switching the *internal* Atlas view (the view switcher, `setActiveViewId`) is exactly that,
				// and previously fired no refresh at all since it never touches `active-leaf-change`. Guarded
				// on `lastRenderedViewId !== null` so this is a genuine switch, not the view's very first
				// render (which `onOpen`'s own `activate()` call already covers).
				if (this.lastRenderedViewId !== null) this.refreshApiSourcesOnViewLoad();
				this.sortRefreshGate.markDirty(); // PR-2 (G9): "view loads" — covers the very first render too.
				this.lastRenderedViewId = view.id;
				this.selectedBucketNodeIds.clear();
				if (this.selectionAnchorScope === "bucket") {
					this.selectionAnchor = null;
					this.selectionAnchorScope = null;
				}
			}
			// PR-2 (G9): consumed here, after the view-switch branch above has had its chance to
			// `markDirty()` for this same render pass — see `dragInProgress`'s own comment for why.
			// PR-1 (PR-2 R4): a superseded render that consumed the refresh hands it on (see
			// `sortRefreshUnfinished`). During a drag the refresh must keep waiting, so an allowance
			// the superseded render had already consumed (a drag that started after it) goes back
			// onto the gate: the gate is what survives until the first render after the drag ends.
			// The gate is consumed here, before the output is compared, so a render that ends up
			// skipped has still used up its refresh (F2): rows move at the next refresh, not at a save.
			if (dragInProgress && this.sortRefreshUnfinished) this.sortRefreshGate.markDirty();
			this.sortRefreshAllowedForThisRender = this.sortRefreshGate.consume(dragInProgress) || (this.sortRefreshUnfinished && !dragInProgress);
			this.sortRefreshUnfinished = this.sortRefreshAllowedForThisRender;

			this.renderToolbar(staging, view);

			const scrollBody = staging.createDiv({ cls: "atlas-explorer-scroll" });
			const bucketEl = scrollBody.createDiv({ cls: "atlas-section atlas-bucket" });
			await this.renderBucketSection(bucketEl, view);
			if (!isCurrent()) return;
			// PR-1.S1 R2: restored here too, straight after the bucket is built, not only inside
			// `renderVirtualizedInboxRows` below — if the inbox's `resolveRef` calls it awaits ever wait
			// on real I/O, a frame could otherwise paint at scrollTop 0 before the inbox section jumps
			// back (the window doesn't have its full scroll height yet at this point, so this can still
			// get clamped short; `renderVirtualizedInboxRows` sets it again once the inbox spacer gives
			// the body its true height).
			scrollBody.scrollTop = restoreScrollTop;

			const inboxUnits = this.plugin.viewsManager.getInboxUnits(allUnits, view.id, view.inboxMode, this.plugin.unitIndex);
			// PR-5 (G8): only resolved while the toggle is active — otherwise dismissed rows never enter
			// the merged/sorted list at all, matching G8's "renders inline in the existing list" via an
			// extra input set rather than a post-filter that would still momentarily touch every dismissed row.
			const dismissedUnits = this.showDismissed
				? this.plugin.viewsManager.getDismissedInboxUnits(allUnits, view.id, view.inboxMode, this.plugin.unitIndex)
				: [];
			// PR-4 (G1): null while the Tephra toggle is off (or on mobile): then the Inbox is the vault's units, flat,
			// drawn by exactly the code that drew it before sources existed, and Tephra is never called.
			const plan = this.tephraSectionsOn() ? await this.planInboxSections(inboxUnits, dismissedUnits, view, isCurrent) : null;
			if (!isCurrent()) return;
			// Atlas-28 (G2): one Inbox section, whatever the plan: the sources are rows inside it.
			const inboxEl = scrollBody.createDiv({ cls: "atlas-section atlas-inbox" });
			await this.renderInboxSection(inboxEl, view, plan, inboxUnits, dismissedUnits, scrollBody, restoreScrollTop, isCurrent);
			if (!isCurrent()) return;
			// The staged body has been restored by now (`renderVirtualizedInboxRows` runs inside the await above),
			// so later renders can read the live one from the DOM again.
			this.pendingScrollTop = null;
			// Every section always renders its header and wrap; a render without them has nothing to stack.
			const bucketHeader = bucketEl.querySelector<HTMLElement>(":scope > .atlas-section-header");
			const bucketWrap = bucketEl.querySelector<HTMLElement>(":scope > .atlas-meta-children");
			const inboxHeader = inboxEl.querySelector<HTMLElement>(":scope > .atlas-section-header");
			const inboxWrap = inboxEl.querySelector<HTMLElement>(":scope > .atlas-meta-children");
			this.stickyEls =
				bucketHeader && bucketWrap && inboxHeader && inboxWrap ? { body: scrollBody, bucketHeader, bucketWrap, inboxHeader, inboxWrap } : null;
			// The post-render touches that make a pane look the way it does on screen (sticky-header
			// variable, open-note highlight) are applied to the staged pane too, so the comparison below
			// sees the same output the live pane carries and never mistakes them for a change.
			this.updateStickyLayout();
			this.updateActiveHighlight(staging);

			// The inbox signature covers the rows outside the drawn window, which the markup does not (R4).
			if (!mustPaint && this.stagedInboxSignature !== null && this.stagedInboxSignature === this.liveInboxSignature && paneOutput(staging) === paneOutput(live)) {
				// Nothing visible changed: the live pane is left exactly as it is.
				this.lastRenderPainted = false;
				this.restoreLivePaneRefs();
				this.syncRefreshTimers(view);
				return;
			}

			// --- commit: replace the live pane with the staged one (scroll, filter caret and the
			// focused row are restored as before) -----------------------------------------------------
			// The filter input lives inside the live pane and is torn down by the swap below — every
			// keystroke re-renders the whole view (index/view-change events and typing both go through
			// this same `render()`). Capture focus/caret here and restore it on the new input after,
			// or every keystroke past the first would be silently lost as focus falls off the removed element.
			const activeEl = document.activeElement;
			const filterHadFocus = activeEl instanceof HTMLInputElement && activeEl.classList.contains("atlas-filter");
			const filterSelectionStart = filterHadFocus ? activeEl.selectionStart : null;
			const filterSelectionEnd = filterHadFocus ? activeEl.selectionEnd : null;
			// Dan-found: Escape/Delete (`handleRowKeydown`) never reached a real keyboard press, even
			// though the exact same keys worked fine dispatched synthetically straight at a queried row
			// element in this PR's own CDP testing. Root cause is the same class of gap as the drag-abort
			// bug earlier in this PR: a real click on a focusable (`tabIndex=0`) row focuses it natively
			// (a browser's own default `mousedown` handling, before our `click` listener even runs) — but
			// `handleSelectionClick` then calls `render()` in response to that same click, which
			// replaces the row right back out from under that just-assigned focus. The new
			// row rebuilt in its place is a different DOM node and was never itself focused, so a
			// following *real* keydown has nowhere relevant to land — while `dispatchEvent` in a test
			// fires straight at whichever element you queried, focus state or not, so this was invisible
			// to every synthetic test this PR ran. Same fix shape as the filter input's own focus restore
			// just above/below: capture before the swap, restore after.
			// An API item row has no selection key; `apiRowFocusKeys` carries one for this restore alone.
			const activeRowKey = activeEl instanceof HTMLElement && activeEl.dataset.selectKey ? activeEl.dataset.selectKey : null;
			const activeApiRowKey = activeEl instanceof HTMLElement ? (apiRowFocusKeys.get(activeEl) ?? null) : null;

			if (this.inboxDragRowEl || this.bucketDragRowEl) {
				// PR-1.S1 R4 hardening (PR-1 R3: now covers a bucket-node drag too, via `bucketDragRowEl`):
				// the swap below is about to detach the dragged row (an index refresh mid-drag,
				// say). Once it's detached, the window-level `dragend` backstop (registered in `onOpen`)
				// never fires on it, so the drag would otherwise leak as a live, orphaned payload — and,
				// for a bucket drag onto a module icon, a dwell timer that keeps running after its own row
				// is gone — that outlives the gesture. Clear both here too, same as that backstop does.
				// This runs only for a render that really replaces the pane: a skipped render leaves the
				// dragged row where it is, so the drag is left alone too.
				this.dragPayload = null;
				this.cancelActiveDwell?.();
			}
			this.inboxLayoutObserver?.disconnect();
			this.inboxLayoutObserver = null;
			this.inboxRedraw = this.stagedInboxRedraw;
			this.inboxDrawNow = this.stagedInboxDrawNow;
			this.stagedInboxRedraw = null;
			this.stagedInboxDrawNow = null;
			this.liveInboxSignature = this.stagedInboxSignature;
			this.inboxDragRowEl = null;
			this.bucketDragRowEl = null;

			// An input that fired while this render was building but whose render is held (a press in
			// progress) is not covered by a superseding render yet: the new input must carry what the
			// user has typed, or that character would be dropped by the swap.
			if (filterHadFocus && activeEl instanceof HTMLInputElement && this.filterInputEl && this.filterInputEl.value !== activeEl.value) {
				this.filterInputEl.value = activeEl.value;
			}
			// The one DOM operation that puts the new pane on screen: the live children are replaced
			// by the complete staged ones, so no frame ever shows an emptied or half-built pane.
			live.replaceChildren(...Array.from(staging.childNodes));
			if (!live.classList.contains("atlas-explorer")) live.addClass("atlas-explorer");
			// A body that was detached and re-attached starts at 0 again.
			scrollBody.scrollTop = restoreScrollTop;
			committed = true;
			// The browser clamps the restored scroll to the swapped-in body (a shrunken inbox): draw the
			// window for the position it really has now, in this same task, so the first frame holds the
			// right rows. A no-op when the window is the one already drawn while staged.
			this.inboxDrawNow?.();
			this.lastRenderPainted = true;
			this.livePane = { filterInputEl: this.filterInputEl, bucketListEl: this.bucketListEl, stickyEls: this.stickyEls };
			this.observeInboxLayout(live, scrollBody, bucketWrap ?? bucketEl);
			this.updateStickyLayout();

			if (filterHadFocus && this.filterInputEl) {
				this.filterInputEl.focus();
				this.filterInputEl.setSelectionRange(filterSelectionStart, filterSelectionEnd);
			}
			if (activeRowKey || activeApiRowKey) {
				const restored = activeRowKey
					? live.querySelector<HTMLElement>(`[data-select-key="${CSS.escape(activeRowKey)}"]`)
					: (Array.from(live.querySelectorAll<HTMLElement>(".atlas-row-api-item")).find((el) => apiRowFocusKeys.get(el) === activeApiRowKey) ?? null);
				// `preventScroll` — this row's own visible position (and the scroll position that shows
				// it) was already restored above/in `renderVirtualizedInboxRows`; a plain `.focus()` here
				// would otherwise fight that by scrolling to whatever the browser's own default
				// focus-into-view behavior decides, undoing the fix just above it.
				restored?.focus({ preventScroll: true });
			}

			this.syncRefreshTimers(view);
		} finally {
			staging.remove();
			// G16 (PR-9): rows swapped out above, or a staging pane thrown away, take their chevron holds (listeners and
			// any pending timer) with them. A newer render's staging pane is attached and hidden, so it is left alone.
			disposeDetachedChevronHolds();
			// PR-1.S1 R6 (PR-1 R4: try moved up to right after `pendingScrollTop` is set, so this also
			// covers a throw from `renderToolbar` or the view-switch branch, not just `renderBucketSection`/
			// `renderInboxSection`): if anything in the block above throws (a rejected `resolveRef`, say)
			// before clearing `pendingScrollTop`, it would otherwise stay set forever — every later render
			// restoring that one stale value instead of the user's live scroll position. Guarded on
			// `isCurrent()`: a superseded render's `finally` must not clear the field out from under
			// whichever later render is still relying on it as its own restore target (see the comment
			// where `pendingScrollTop` is read, at the top of this method).
			if (isCurrent()) {
				this.pendingScrollTop = null;
				this.sortRefreshUnfinished = false; // PR-1 (PR-2 R4): the refresh landed in the live DOM.
				// A staged pane that did not go on screen (skipped, or the build threw) must not leave
				// the live pane's references pointing into it.
				if (!committed) this.restoreLivePaneRefs();
			}
		}
	}

	/** PR-1.S1: a ResizeObserver on the fixed part of the panel, the scroll body and the bucket. Those
	 * are the things whose size or position moves the inbox without any scroll (bucket collapse
	 * animation, folder fold, filter row, toolbar wrap), so each one redraws the inbox window.
	 * PR-1.B1: `bucketWrap` stands in for the (now `display: contents`) bucket section itself — a
	 * `display: contents` element reports no box to a ResizeObserver. */
	private observeInboxLayout(container: HTMLElement, scrollBody: HTMLElement, bucketWrap: HTMLElement): void {
		// PR-1.B1: header heights and panel height move the sticky CSS var and short-panel guard too.
		const observer = new ResizeObserver(() => {
			this.inboxRedraw?.();
			this.updateStickyLayout();
		});
		observer.observe(scrollBody);
		observer.observe(bucketWrap);
		for (const child of Array.from(container.children)) {
			if (child !== scrollBody) observer.observe(child);
		}
		if (this.stickyEls) {
			observer.observe(this.stickyEls.bucketHeader);
			observer.observe(this.stickyEls.inboxHeader);
		}
		this.inboxLayoutObserver = observer;
	}

	/** PR-1.B1 (E2, E5): keeps `--atlas-bucket-label-h` current from the bucket header's real height,
	 * so the Inbox label's CSS `top` (styles.css) stacks directly under it, including after a
	 * font-size or zoom change. Also toggles the short-panel guard class that takes both labels out of
	 * `position: sticky` when the panel is too short to show both headers plus a row. The actual
	 * pinning itself is the compositor's job now (CSS `position: sticky`); this only feeds it the one
	 * value it can't express in pure CSS. Writes nothing when the variable and the class already hold
	 * the right values (see the comment in the body). */
	private updateStickyLayout(): void {
		const s = this.stickyEls;
		if (!s || !s.body.isConnected) return;
		const bucketHeaderHeight = s.bucketHeader.getBoundingClientRect().height;
		const inboxHeaderHeight = s.inboxHeader.getBoundingClientRect().height;
		// Both writes are made only when the value really changes: a no-op class or style write still
		// records an attribute mutation, and a render's swap must show the container's observers one
		// batch, not a second one for a value the staged pane already carries.
		const labelHeight = `${bucketHeaderHeight}px`;
		if (s.body.style.getPropertyValue("--atlas-bucket-label-h") !== labelHeight) {
			s.body.style.setProperty("--atlas-bucket-label-h", labelHeight);
		}
		const fits = s.body.clientHeight >= bucketHeaderHeight + inboxHeaderHeight + INBOX_ROW_HEIGHT;
		if (s.body.classList.contains("atlas-sticky-disabled") === fits) {
			s.body.toggleClass("atlas-sticky-disabled", !fits);
		}
	}

	/** PR-1.F1 (G5): where a section's header belongs once stuck: the bucket at the top, the inbox
	 * directly under the bucket header. Clamped to the scrollable range.
	 * PR-1.B1: measured from the section's wrap (`.atlas-meta-children`), not the section element
	 * itself — `.atlas-section` is `display: contents` and reports no box — then backed up by the
	 * header's own height, since the header sits immediately before the wrap in flow. */
	private sectionStuckTarget(key: SectionKey): number {
		const s = this.stickyEls;
		if (!s) return 0;
		const bodyTop = s.body.getBoundingClientRect().top;
		// Every header before this one in display order stays stacked above it once it is stuck.
		const entries = [
			{ key: "bucket" as SectionKey, header: s.bucketHeader, wrap: s.bucketWrap },
			{ key: "inbox" as SectionKey, header: s.inboxHeader, wrap: s.inboxWrap },
		];
		const index = entries.findIndex((entry) => entry.key === key);
		if (index === -1) return 0;
		const { header, wrap } = entries[index];
		const headerHeight = header.getBoundingClientRect().height;
		const headerTop = wrap.getBoundingClientRect().top - bodyTop + s.body.scrollTop - headerHeight;
		const stackOffset = entries.slice(0, index).reduce((sum, entry) => sum + entry.header.getBoundingClientRect().height, 0);
		return stuckScrollTarget(headerTop, stackOffset, s.body.scrollHeight - s.body.clientHeight);
	}

	/** Smooth by default, instant under reduced motion. Skips a scroll that wouldn't move. */
	private scrollSectionsTo(top: number, instant: boolean): void {
		const s = this.stickyEls;
		if (!s || Math.abs(s.body.scrollTop - top) < 1) return;
		s.body.scrollTo({ top, behavior: instant ? "auto" : "smooth" });
	}

	private isSectionCollapsed(key: SectionKey): boolean {
		if (key === "bucket") return this.bucketCollapsed;
		return this.inboxCollapsed;
	}

	/** Flips a section's state in place. The CSS transition on its wrapper does the animation. */
	private setSectionCollapsed(key: SectionKey, collapsed: boolean, parts: SectionParts): void {
		if (key === "bucket") this.bucketCollapsed = collapsed;
		else this.inboxCollapsed = collapsed;
		setIcon(parts.chevron, collapsed ? "chevron-right" : "chevron-down");
		parts.section.toggleClass("is-collapsed", collapsed);
		parts.wrap.toggleClass("is-collapsed", collapsed);
		parts.wrap.toggleClass("is-instant", prefersReducedMotion());
	}

	/** PR-1.F1 (G6, G7): only the chevron collapses or expands its section. Collapsing while the panel
	 * is scrolled past the section's stuck position settles it there, so no landing mid-inbox. Expanding
	 * doesn't scroll.
	 *
	 * PR-1.F1 R3: the settle is always instant, never smooth. The section's own CSS collapse transition
	 * (grid-template-rows, COLLAPSE_TRANSITION_MS) is shrinking the scrollable content under the browser's
	 * feet at the same time a `behavior: "smooth"` scroll would be easing toward the target. The browser
	 * clamps scrollTop to the shrinking max every frame of that transition regardless of what our smooth
	 * scroll wants, so the two fight and the panel can settle below the target (inbox header pinned at the
	 * bottom edge) instead of at it (stacked under the bucket header), with the clamp making the smooth
	 * scroll look like a snap anyway. Jumping straight there has no such race. */
	private onSectionChevronClick(key: SectionKey, parts: SectionParts): void {
		this.sectionClickSeq++;
		const collapsed = !this.isSectionCollapsed(key);
		this.setSectionCollapsed(key, collapsed, parts);
		if (!collapsed) return;
		// `min`: a section collapsed while the panel is above its stuck position stays where it is.
		const current = this.stickyEls?.body.scrollTop ?? 0;
		this.scrollSectionsTo(Math.min(current, this.sectionStuckTarget(key)), true);
	}

	/** PR-1.F1 (G5, E4, GP4-GP7): a title click scrolls its section to the stuck position. A collapsed
	 * section expands first and scrolls once the expansion has played. A newer click cancels the wait. */
	private onSectionTitleClick(key: SectionKey, parts: SectionParts): void {
		const seq = ++this.sectionClickSeq;
		const reduced = prefersReducedMotion();
		const scroll = () => {
			if (seq === this.sectionClickSeq) this.scrollSectionsTo(this.sectionStuckTarget(key), reduced);
		};
		if (!this.isSectionCollapsed(key)) {
			scroll();
			return;
		}
		this.setSectionCollapsed(key, false, parts);
		if (reduced) scroll();
		else window.setTimeout(scroll, COLLAPSE_TRANSITION_MS);
	}

	// --- toolbar -------------------------------------------------------------------------------

	/** PR 9: one dense row, three sections (view identity | create | view controls) — replaces the
	 * previous always-visible New/Rename/Delete-view icon trio (moved to the view-name button's
	 * right-click menu) and the always-visible filter input (now behind a reveal toggle), per Dan's
	 * live-testing feedback that the old toolbar was too cluttered to fit one line comfortably. */
	private renderToolbar(container: HTMLElement, view: View): void {
		const toolbar = container.createDiv({ cls: "atlas-toolbar" });

		// --- section 1: view identity ---------------------------------------------------------
		const viewName = toolbar.createDiv({ cls: "atlas-view-name" });
		viewName.setText(view.name);
		setTooltip(viewName, "Click to switch views, right-click for more");
		viewName.addEventListener("click", () => {
			new ViewSuggestModal(this.plugin.app, this.plugin.viewsManager.getViews(), (v) => {
				this.plugin.viewsManager.setActiveViewId(v.id);
			}).open();
		});
		viewName.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			const menu = new Menu();
			menu.addItem((item) =>
				item.setTitle("New view").setIcon("plus").onClick(() => {
					new TextPromptModal(this.plugin.app, "New view", "", (name) => {
						if (!name.trim()) return;
						const created = this.plugin.viewsManager.createView(name);
						if (!created) return new Notice(`Atlas: a view named "${name}" already exists.`);
						this.plugin.viewsManager.setActiveViewId(created.id);
					}).open();
				})
			);
			menu.addItem((item) =>
				item.setTitle("Rename view").setIcon("pencil").onClick(() => {
					new TextPromptModal(this.plugin.app, "Rename view", view.name, (name) => {
						if (!this.plugin.viewsManager.renameView(view.id, name)) {
							new Notice(`Atlas: a view named "${name}" already exists.`);
						}
					}).open();
				})
			);
			menu.addItem((item) =>
				item.setTitle("Delete view").setIcon("trash-2").onClick(() => {
					new ConfirmModal(
						this.plugin.app,
						`Delete the view "${view.name}"? Units placed only in this view move to the global inbox — nothing on disk changes.`,
						"Delete",
						() => this.plugin.viewsManager.deleteView(view.id)
					).open();
				})
			);
			// PR 17: root-level assignment — same "Statuses" modal as any other item, just governing
			// the view's own top-level items instead of one specific node's children. Same no-nothing-
			// to-apply-to gate as any other item (PR 15): an empty bucket has nothing underneath it.
			if (view.root.length > 0) {
				menu.addSeparator();
				menu.addItem((item) => item.setTitle("Statuses").setIcon("circle-dot").onClick(() => this.openStatusesModal(view, null)));
			}
			menu.showAtMouseEvent(evt);
		});

		toolbar.createDiv({ cls: "atlas-toolbar-sep" });

		// --- section 2: create ------------------------------------------------------------------
		this.toolbarButton(toolbar, "square-plus", "Add block", () => void addBlock(this.plugin));
		this.toolbarButton(toolbar, "file-plus", "Add file", () => void this.addFile());
		this.toolbarButton(toolbar, "folder-plus", "Add module", () => void this.addFolder());
		this.toolbarButton(toolbar, "layers", "Add folder", () => this.addMetaFolder(view, null));

		toolbar.createDiv({ cls: "atlas-toolbar-sep" });

		// --- section 3: view controls ------------------------------------------------------------
		this.toolbarButton(toolbar, this.sortMode === "manual" ? "arrow-up-down" : "arrow-down-az", "Sort: manual / A–Z", () => {
			this.sortMode = this.sortMode === "manual" ? "alphabetical" : "manual";
			void this.render();
		});
		this.toolbarButton(toolbar, "chevrons-down-up", "Collapse all", () => this.plugin.viewsManager.collapseAll(view.id));
		// PR 11: same fix as the bucket/inbox sections — toggling `filterRevealed` used to call
		// `render()` immediately, which tears down and rebuilds the whole toolbar (including the
		// filter row) already in its new state within the same tick, so the CSS transition never had
		// a persisting element to animate from/to. `filterRow` is declared further down (still fine —
		// this closure only reads it at click time, long after the `const` has run), and the actual
		// state change + re-render is delayed the same way.
		//
		// Review follow-up (A14): the first version of this fix read `!this.filterRevealed` directly
		// inside the click handler — but that field only actually updates once the delayed block
		// below runs, so a second click inside the 160ms window read the same stale value as the
		// first and re-applied the same direction instead of toggling back. Exactly the race
		// A11/A12 already fixed once for the meta-folder chevron; `localRevealed` here is that same
		// fix — seeded once, flipped from its own prior value on every click, never re-read from
		// `this.filterRevealed` until the eventual `render()` replaces this whole closure anyway.
		let localRevealed = this.filterRevealed;
		let filterRevealTimer: number | undefined;
		this.toolbarButton(toolbar, "search", "Filter", () => {
			localRevealed = !localRevealed;
			const nowRevealed = localRevealed;
			filterRow.toggleClass("is-collapsed", !nowRevealed);
			if (filterRevealTimer !== undefined) window.clearTimeout(filterRevealTimer);
			filterRevealTimer = window.setTimeout(() => {
				filterRevealTimer = undefined;
				this.filterRevealed = nowRevealed;
				if (nowRevealed) {
					this.focusFilterOnNextRender = true;
				} else if (this.filterText) {
					// Closing the reveal always returns to the unfiltered view — a hidden input still
					// silently filtering the list would be confusing, with no visible query to explain it.
					this.filterText = "";
					this.syncFilterFoldSession();
					this.restoreFoldStateAfterFilterClear();
				}
				withRenderCause("filter", () => void this.render());
			}, COLLAPSE_TRANSITION_MS);
		});

		// A separate block-level row below the toolbar's icon row, not an inline-growing box within
		// it — the icon row has `flex-wrap: wrap` for its own overflow handling, and a horizontally
		// growing filter box inline with those icons would (and did, per Dan's testing) eventually
		// force a line-wrap mid-animation: an instant, un-animatable reflow that jumped the
		// bucket/inbox sections below down abruptly instead of moving them smoothly. Revealing is a
		// height transition on its own row instead (`.atlas-meta-children`, same technique as
		// everywhere else in the plugin), which the icon row's wrapping can't interfere with.
		const filterRow = container.createDiv({ cls: "atlas-meta-children atlas-filter-row" });
		filterRow.toggleClass("is-collapsed", !this.filterRevealed);
		const filterRowInner = filterRow.createDiv({ cls: "atlas-meta-children-inner" });
		const filterInput = filterRowInner.createEl("input", { cls: "atlas-filter", attr: { type: "text", placeholder: "Filter…" } });
		filterInput.value = this.filterText;
		this.filterInputEl = filterInput;
		filterInput.addEventListener("input", () => {
			const wasActive = !!this.filterText.trim();
			this.filterText = filterInput.value;
			this.syncFilterFoldSession();
			if (wasActive && !this.filterText.trim()) this.restoreFoldStateAfterFilterClear();
			this.openModuleModal?.setFilterText(this.filterText);
			withRenderCause("filter", () => void this.render());
		});
		// Atlas-28 (E5): Escape in the filter box clears the filter, the same as emptying it by hand.
		filterInput.addEventListener("keydown", (evt) => {
			if (evt.key !== "Escape" || !this.filterText) return;
			evt.preventDefault();
			const wasActive = !!this.filterText.trim();
			this.filterText = "";
			filterInput.value = "";
			this.syncFilterFoldSession();
			if (wasActive) this.restoreFoldStateAfterFilterClear();
			this.openModuleModal?.setFilterText(this.filterText);
			withRenderCause("filter", () => void this.render());
		});
		if (this.focusFilterOnNextRender) {
			this.focusFilterOnNextRender = false;
			// Read at fire time: if this render's pane is thrown away as identical, the live input is
			// the one to focus.
			window.setTimeout(() => (this.filterInputEl ?? filterInput).focus(), 0);
		}
	}

	private toolbarButton(toolbar: HTMLElement, icon: string, tooltip: string, onClick: () => void): void {
		const btn = toolbar.createDiv({ cls: "atlas-toolbar-btn" });
		setIcon(btn, icon);
		setTooltip(btn, tooltip);
		btn.addEventListener("click", onClick);
	}

	private async addFile(): Promise<void> {
		const file = await this.plugin.app.vault.create(await this.uniquePath("Untitled", "md"), "");
		await this.plugin.app.workspace.getLeaf(false).openFile(file);
	}

	private async addFolder(): Promise<void> {
		await this.plugin.app.vault.createFolder(await this.uniquePath("New module", null));
	}

	private async uniquePath(base: string, ext: string | null, folder = ""): Promise<string> {
		const suffix = ext ? `.${ext}` : "";
		const prefix = folder ? `${folder}/` : "";
		let candidate = `${prefix}${base}${suffix}`;
		let i = 1;
		while (this.plugin.app.vault.getAbstractFileByPath(candidate)) {
			candidate = `${prefix}${base} ${++i}${suffix}`;
		}
		return candidate;
	}

	private addMetaFolder(view: View, parentId: string | null): void {
		new TextPromptModal(this.plugin.app, "New folder", "New folder", (label) => {
			if (label.trim()) this.plugin.viewsManager.addMetaFolder(view.id, parentId, label);
		}).open();
	}

	// --- bucket ----------------------------------------------------------------------------------

	private async renderBucketSection(container: HTMLElement, view: View): Promise<void> {
		const header = container.createDiv({ cls: "atlas-section-header" });
		const chevron = header.createDiv({ cls: "atlas-chevron" });
		setIcon(chevron, this.bucketCollapsed ? "chevron-right" : "chevron-down");
		const title = header.createSpan({ cls: "atlas-section-title", text: "View" });
		// PR-2 (G13): the Bucket header shows the icon when the view root itself is sorted.
		this.renderSortIndicator(header, view, this.plugin.statusesManager?.findSortGovernor([view]) ?? null);

		// PR 11: the whole section's content used to only render at all when expanded (`if
		// (this.bucketCollapsed) return`), so there was never a DOM node for the CSS transition to
		// animate. Content always renders into a dedicated wrapper, and the collapse is a CSS
		// transition on that wrapper. PR-1.F1: the click no longer re-renders the panel, since that
		// would rebuild the scroll body mid-animation.
		const sectionWrap = container.createDiv({ cls: "atlas-meta-children" });
		sectionWrap.toggleClass("is-collapsed", this.bucketCollapsed);
		const sectionInner = sectionWrap.createDiv({ cls: "atlas-meta-children-inner" });

		// The whole section (not just the list of existing rows) is the bucket-root drop target —
		// registering it on `listEl` alone left almost no reliable empty area to hit once a few
		// rows existed (the div's own height hugs its content in normal block flow, so dropping
		// just below the last row landed on `container`, which had no drop handler at all). Any
		// specific row still wins first via its own drop handler's `stopPropagation`. Safe to keep
		// registered while visually collapsed — the wrapper's `overflow: hidden` + zero-height grid
		// track means collapsed content has no interactable area regardless.
		this.makeDropZone(sectionInner, { kind: "bucket-root", viewId: view.id });

		// PR-1 (G7): right-clicking the Bucket header offers the same "Sort children…" submenu as
		// any row, writing through the view itself (nodeId: null) — the same root-governor
		// mechanism the top-level render call below resolves status against. PR-1 (R6): attached
		// before the `await renderNodeList` below, not after it, so a right-click during a slow
		// first render gets this menu rather than the native one.
		header.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			this.showBucketHeaderMenu(evt, view);
		});

		const listEl = sectionInner.createDiv({ cls: "atlas-node-list" });
		this.bucketListEl = listEl; // PR 20: queried live for shift-click range selection
		// PR 17: the view itself is the root governor — top-level items resolve their status against
		// it exactly the same way any other item resolves against its parent node, no special-casing.
		await this.renderNodeList(view.root, listEl, view, 0, [view]);

		const parts: SectionParts = { section: container, wrap: sectionWrap, chevron };
		chevron.addEventListener("click", () => this.onSectionChevronClick("bucket", parts));
		title.addEventListener("click", () => this.onSectionTitleClick("bucket", parts));
	}

	private showBucketHeaderMenu(evt: MouseEvent, view: View): void {
		const menu = new Menu();
		const statusGovernor = this.plugin.statusesManager?.findSortGovernor([view]) ?? null;
		addSortMenuItem(menu, evt, view, statusGovernor, (patch) => this.plugin.viewsManager.updateStatusGovernance(view.id, null, patch));
		menu.showAtMouseEvent(evt);
	}

	/** PR 19: wires PR 17's hide-completed/hide-cancelled/truncate-statuses settings (captured but
	 * inert until now) into actual rendering. A node's governor and resolved status are looked up
	 * once per node here — hidden/truncated status is a property of *this* rendering pass against
	 * *these* ancestors, not the node itself, so it can't be decided any earlier (e.g. in `moveNode`,
	 * PR 18's own finding) or cached across renders.
	 *
	 * Precedence, per TASKS.md's own edge case: hide wins outright — a hidden item is excluded from
	 * rendering *and* from a truncated group's count, never appearing even as a tally. Among what's
	 * left, a status truncation-enabled on its governor only actually collapses once at least two
	 * siblings share it (a "group" of one is just the item itself — matches the reference plugin's
	 * own `>= 2` threshold, ported directly rather than reinvented, since collapsing a lone item into
	 * a summary of itself has no purpose).
	 *
	 * Filter interaction (flagged in TASKS.md as "not yet grilled, resolve if obvious during build"):
	 * a node whose own shown name matches the active filter (a Folder's name included), or with a match
	 * beneath it (`matchesBeneath`), always renders individually — same "never let a filter match hide behind something else" principle
	 * `renderFoldableChildren` already applies to collapsed folders (PR 9 issue 6), extended to cover
	 * hide/truncate the same way. */
	private async renderNodeList(nodes: ViewNode[], container: HTMLElement, view: View, depth: number, ancestors: StatusGovernance[], apiOwner?: ViewNode): Promise<void> {
		const sm = this.plugin.statusesManager;
		const filterActive = !!this.filterText.trim();

		interface Resolved {
			node: ViewNode;
			status: StatusDefinition | null;
			governor: StatusGovernance | null;
			bypass: boolean;
			ancestors: StatusGovernance[];
			apiItem?: ApiItemState;
		}
		const resolved: Resolved[] = [];
		for (const row of this.visibleFolderSourceRows(nodes, view, ancestors)) {
			const { node, ancestors: rowAncestors } = row;
			const governor = sm.findGoverningAncestor(rowAncestors, node);
			const status = governor ? sm.resolveNodeStatus(rowAncestors, node) : null;
			const bypass = filterActive && ((await this.rowNameMatches(node, view)) || (await this.matchesBeneath(node, view)));
			resolved.push({ node, status, governor, bypass, ancestors: rowAncestors });
		}

		// G25: a Folder's own API item rows (`apiItemOrder`/`apiItemState`) are folded into this same
		// `resolved` list, right behind its real children in build order — so the one sort-by-status
		// pass and one hide/truncate/count pass below apply identically to both row kinds, instead of
		// `renderApiItems` walking `apiItemOrder` on its own with no sort/truncate logic at all (the
		// bug this closes). A stale/unmatched id in `apiItemOrder` (source renamed/removed from under
		// it) is simply skipped here, same graceful degrade `renderApiItems` already did. Filter
		// exclusion: an item has nothing beneath it, so a
		// non-matching item is skipped entirely, before it can ever be sorted, counted, or truncated —
		// a surviving match instead bypasses hide/truncate outright, same "a filter match is never
		// folded away" rule real nodes already get.
		if (apiOwner && shownFieldsOf(apiOwner).apiItemOrder) {
			// R3 fix: a Folder-source-demoted row (`item.folderSourceDeleted`, carrying the real index
			// its `ViewNode` occupied among `apiOwner`'s children at the moment it was deleted) is
			// spliced back in among those real children at (approximately) that same position, instead
			// of always landing after every one of them the way a genuine API/Table row still does —
			// "append-mode row retains all other row data (title, metadata, position)". Collected
			// separately and inserted after the real-children loop above so `realCount` reflects only
			// those real children, never any already-inserted positioned row.
			const realCount = resolved.length;
			const positioned: { entry: Resolved; position: number }[] = [];
			const trailing: Resolved[] = [];
			const ownerFields = shownFieldsOf(apiOwner);
			for (const itemId of ownerFields.apiItemOrder ?? []) {
				const item = ownerFields.apiItemState?.[itemId];
				if (!item) continue;
				if (filterActive && !apiItemMatchesFilter(this.filterText, item.label, item.secondary)) continue;
				const pseudo = this.pseudoNodeForApiItem(item);
				const governor = sm.findGoverningAncestor(ancestors, pseudo);
				const status = governor ? sm.resolveNodeStatus(ancestors, pseudo) : null;
				const entry: Resolved = { node: pseudo, status, governor, bypass: filterActive, ancestors, apiItem: item };
				if (item.folderSourceDeleted && typeof item.position === "number") {
					positioned.push({ entry, position: Math.min(Math.max(item.position, 0), realCount) });
				} else {
					trailing.push(entry);
				}
			}
			// `position` is an index into the ORIGINAL (pre-deletion) child list, so inserting
			// highest-first was backwards: a later (lower-position) insertion's splice target can
			// still be disturbed by an earlier (higher-position) one landing ahead of it. Sort
			// ascending instead, splicing into the array as it grows — `splice` naturally resolves
			// each subsequent target against the already-widened array. Two rows recorded at the
			// same position (e.g. deleted one after another, so each saw the other still in the
			// list) would still land in reverse order via plain ascending splice, since the second
			// splice at an unchanged index lands ahead of the first — track how many have already
			// landed at each position and offset by that count so ties come out in apiItemOrder.
			positioned.sort((a, b) => a.position - b.position);
			const insertedAtPosition = new Map<number, number>();
			for (const { entry, position } of positioned) {
				const already = insertedAtPosition.get(position) ?? 0;
				resolved.splice(position + already, 0, entry);
				insertedAtPosition.set(position, already + 1);
			}
			resolved.push(...trailing);
		}

		// PR 22: sort-by-status — the nearest governor that reaches this list (same ancestor-walk
		// precedent as every other governance field, just without the per-child `applyTo` gate,
		// since this is one shared decision for the whole list rather than a per-child one — see
		// `findSortGovernor`'s own doc comment) decides both the ranking status set and direction.
		// Array.prototype.sort is stable (guaranteed since ES2019), so equal-rank children simply
		// keep their existing relative order for free — no separate tie-break needed (grilled, Q5).
		// Sorting here, before the hide/truncate/render pass below, is also what makes a truncated
		// group's placeholder land at its status's rank position once sort-by-status is on — it
		// naturally becomes "whichever grouped member is now first in iteration order," with no
		// separate positioning logic required.
		// PR-2 (G19/E5 fix): `activeSortFor` is what actually decides whether this list's own
		// direct parent (`ancestors[0]`) is itself explicitly sorted, explicitly Manual, or absent
		// and following an inherited status sort — the old code here only checked whether the
		// *governor that happened to resolve* (`sortGovernor`) had `sortMode: "status"`, which
		// wrongly kept applying an inherited status sort even after this list's own direct parent
		// was switched to an explicit non-status mode (or explicit Manual), since neither of those
		// ever clears `sortGovernor` itself — only `activeSortFor`'s own-setting-wins rule does.
		// PR-3 of "Hierarchies per item": the parent's sort is the sort of the hierarchy it shows.
		const directGovernor = ancestors[0] ? withShownSort(ancestors[0]) : undefined;
		const sortGovernor = sm.findSortGovernor(ancestors);
		const activeStatusSort = activeSortFor(directGovernor ?? {}, sortGovernor);
		if (activeStatusSort?.mode === "status" && sortGovernor?.statusSetId) {
			const setId = sortGovernor.statusSetId;
			const rankOf = (r: Resolved): number => {
				if (!r.status) return Number.POSITIVE_INFINITY;
				return sm.rankOf(setId, r.status.id) ?? Number.POSITIVE_INFINITY;
			};
			// Two unranked rows both rank POSITIVE_INFINITY; subtracting them is NaN, so compare
			// explicitly instead of relying on `Infinity - Infinity` (stable in V8 by accident, but not
			// a real comparator contract).
			const compareRank = (x: number, y: number): number => (x === y ? 0 : x - y);
			resolved.sort((a, b) =>
				activeStatusSort.reverse ? compareRank(rankOf(b), rankOf(a)) : compareRank(rankOf(a), rankOf(b))
			);
		}

		// PR-1 (G6/F6): A-Z/Modified/Time added are read straight off *this list's own direct
		// parent* (ancestors[0] — the view root itself at the top level), never inherited past it
		// the way `"status"` above is — `findSortGovernor`'s ancestor walk is never consulted for
		// these three. `currentSortMode` here defaults an absent own setting to "manual", which is
		// exactly right for these three (they have no inherited fallback of their own, F6); the
		// status case above already handled "absent, but follows an inherited status sort" on its
		// own terms via `activeSortFor`. Running before hide/truncate, same as the status sort
		// above, is what makes a truncated group's placeholder land at its first member's sorted
		// position for these modes too, with no separate positioning logic.
		const directMode = currentSortMode(directGovernor ?? {});
		if (isDirectSortMode(directMode)) {
			const sortKeyFor = async (r: Resolved): Promise<SortKey> => {
				if (r.apiItem) return { name: r.apiItem.label, mtime: null, placedAt: null };
				const { node } = r;
				// PR-1 (R6): `placedAt` comes from a hand-editable `data.json`; a non-number would
				// make the comparator return NaN and the order unstable.
				const placedAt = validPlacedAt(node.placedAt);
				if (node.type === "meta" || !node.ref) return { name: displayNameFor(node, undefined), mtime: null, placedAt };
				if (directMode === "time-added") return { name: "", mtime: null, placedAt };
				const mtime = directMode === "modified" ? this.resolvedMtimeForSort(node.ref, this.outsideSortSource(view, node)) : null;
				const name = directMode === "alphabetical" ? displayNameFor(node, (await this.resolveRef(node.ref)).text) : "";
				return { name, mtime, placedAt };
			};
			const keyed = await Promise.all(resolved.map(async (r) => ({ r, key: await sortKeyFor(r) })));
			keyed.sort((a, b) => compareSortKeys(directMode, !!directGovernor?.sortReverse, a.key, b.key));
			resolved.length = 0;
			resolved.push(...keyed.map((k) => k.r));
		}

		const isHidden = (status: StatusDefinition, governor: StatusGovernance): boolean =>
			(!!status.isCompleted && !!governor.hideCompleted) || (!!status.isCancelled && !!governor.hideCancelled);
		const groupKeyOf = (governor: StatusGovernance, statusId: string): string =>
			(governor === view ? `view:${view.id}` : `node:${(governor as ViewNode).id}`) + `:${statusId}`;

		const counts = new Map<string, number>();
		for (const r of resolved) {
			if (r.bypass || !r.status || !r.governor) continue;
			if (isHidden(r.status, r.governor)) continue;
			if (!r.governor.truncatedStatuses?.[r.status.id]?.enabled) continue;
			const key = groupKeyOf(r.governor, r.status.id);
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}

		const groupRowShown = new Set<string>();
		for (const r of resolved) {
			const { node, status, governor, bypass, apiItem, ancestors: rowAncestors } = r;
			if (!bypass && status && governor && isHidden(status, governor)) continue; // hide wins outright

			if (!bypass && status && governor) {
				const config = governor.truncatedStatuses?.[status.id];
				if (config?.enabled && (counts.get(groupKeyOf(governor, status.id)) ?? 0) >= 2) {
					const key = groupKeyOf(governor, status.id);
					const expanded = this.expandedTruncationGroups.has(key);
					if (!groupRowShown.has(key)) {
						groupRowShown.add(key);
						this.renderTruncationGroupHeader(container, view, key, status, config, counts.get(key) ?? 0, depth, expanded);
					}
					if (!expanded) continue; // folded into the placeholder above, not rendered as its own row
				}
			}

			if (apiItem) {
				// G25: same row content/icon/click wiring as before the fix — only its position within
				// the now-shared ordering/truncation pass is new (`apiOwner` is only set when this list
				// has API rows to merge, so it's always defined here).
				this.renderApiItemRow(apiItem, container, view, apiOwner as ViewNode, depth, ancestors);
			} else {
				await this.renderNode(node, container, view, depth, rowAncestors);
			}
		}
	}

	/** PR-1.F2 (E6/E9, hidden-row rules): the rows of one list that render, each with the ancestors that
	 * govern it. A row hidden by its Folder source's YAML rules is dropped here, before the sort, hide and
	 * truncate pass, so it never fills a truncation group. It is also pruned from the selection. Its
	 * children lift one level into its place and stay governed by it too. A lifted child that is hidden
	 * as well is dropped, and nothing renders under it. "Filtered out" rows are not hidden and stay in the
	 * list, so filter-box search still finds them. */
	private visibleFolderSourceRows(nodes: ViewNode[], view: View, ancestors: StatusGovernance[]): { node: ViewNode; ancestors: StatusGovernance[] }[] {
		const isHiddenRow = (node: ViewNode): boolean => {
			if (this.plugin.viewsManager.managedRowFilterState(view.id, node) !== "hidden") return false;
			this.selectedBucketNodeIds.delete(node.id);
			return true;
		};
		const rows: { node: ViewNode; ancestors: StatusGovernance[] }[] = [];
		for (const node of nodes) {
			// R1/R2 fix: an Outside-Vault-managed child whose source doesn't currently resolve on this
			// device renders as if it doesn't exist — the persisted tree keeps it intact (see
			// `isOutsideManagedAndUnresolved`'s own doc comment) so it reappears exactly as it was the
			// moment the path resolves again, with no separate "missing" row or hole in this list.
			if (this.isOutsideManagedAndUnresolved(view, node)) continue;
			if (!isHiddenRow(node)) {
				rows.push({ node, ancestors });
				continue;
			}
			const liftedAncestors = [...ancestors, node];
			for (const child of childrenOf(node)) {
				if (this.isOutsideManagedAndUnresolved(view, child) || isHiddenRow(child)) continue;
				rows.push({ node: child, ancestors: liftedAncestors });
			}
		}
		return rows;
	}

	/** PR 19: the group placeholder ("3 Done") when collapsed, or a small "Collapse" affordance
	 * (placed once, right before the group's first member) when expanded — both toggle the same
	 * ephemeral `expandedTruncationGroups` entry and re-render. Deliberately a dedicated row rather
	 * than the reference plugin's own double-click-a-member's-dot gesture: Atlas already binds a
	 * single click on a status dot to opening the change-status popup (PR 16), so overloading a
	 * second, timing-based meaning onto the same target would collide with an already-shipped,
	 * reviewed interaction rather than cleanly extend it — an explicit, discoverable row avoids that
	 * collision entirely and costs nothing extra to build on top of the row primitives already here.
	 *
	 * PR 22 (Dan-found): this is a stand-in for real status items, not secondary content, so its dot
	 * should look exactly like a real one — dropped `atlas-row-internal` (a muted text color meant
	 * for the Module Contents modal's genuinely-secondary rows, not this) and added the glow toggle
	 * `renderRowIcon` already has. Deliberately *not* matching one thing: Retain Icons. A real dot
	 * retains one item's own type icon; a truncated group can mix types (a meta folder alongside
	 * file/block units) with no single truthful icon to retain, so the placeholder's dot always stays
	 * a plain color circle regardless of that setting (grilled directly, Q8 — Dan's own call). */
	private renderTruncationGroupHeader(
		container: HTMLElement,
		view: View,
		key: string,
		status: StatusDefinition,
		config: TruncatedStatusConfig,
		count: number,
		depth: number,
		expanded: boolean
	): void {
		const row = container.createDiv({ cls: "atlas-row atlas-truncation-row" });
		row.style.paddingLeft = `${depth * 16}px`;
		const chevron = row.createDiv({ cls: "atlas-chevron" });
		const iconEl = row.createDiv({ cls: "atlas-icon atlas-status-dot" });
		const circle = iconEl.createDiv({ cls: "atlas-status-dot-circle" });
		circle.toggleClass("atlas-status-glow", this.plugin.settings.glowEnabled);
		circle.style.backgroundColor = status.color;
		circle.style.color = status.color;
		if (expanded) {
			setIcon(chevron, "chevron-down");
			row.createSpan({ cls: "atlas-row-text", text: "Collapse" });
		} else {
			const label = config.label?.trim() || pluralizeStatusLabel(status.label);
			row.createSpan({ cls: "atlas-row-text", text: `${count} ${label}` });
		}
		row.addEventListener("mousedown", suppressMiddleButtonAutoscroll);
		row.addEventListener("click", () => {
			if (expanded) this.expandedTruncationGroups.delete(key);
			else this.expandedTruncationGroups.add(key);
			void this.render();
		});
	}

	private matchesFilter(text: string): boolean {
		if (!this.filterText.trim()) return true;
		return text.toLowerCase().includes(this.filterText.trim().toLowerCase());
	}

	/** Atlas-28 (G7, E5): ties the filter session's fold overrides to the query they were made under. Called wherever
	 * `filterText` is set and at the start of an Inbox render: once `filterText.trim()` differs from the query the
	 * overrides belong to (edited to another query, or cleared, whitespace-only included), they are dropped, so the
	 * next filter starts from fresh auto-expansion and an empty filter shows the persisted fold state again. */
	private syncFilterFoldSession(): void {
		const query = this.filterText.trim();
		if (query === this.filterFoldQuery) return;
		this.filterFoldOverrides.clear();
		this.filterFoldQuery = query;
	}

	/** Atlas-28 (G8): folding a source row hides its units, so none of them stays selected. Takes the keys of the
	 * source's drawn rows (the last render's `inboxSelectOrder` for the vault's row, `sourceSelectOrders` for any
	 * other) out of `selectedInboxRefKeys`, leaves every other source's selection alone, and clears the shift-click
	 * anchor when it pointed inside the folded source. */
	private dropFoldedSourceSelection(section: InboxSection): void {
		const order = section.kind === "vault" ? this.inboxSelectOrder : (this.sourceSelectOrders.get(section.key) ?? []);
		for (const key of order) this.selectedInboxRefKeys.delete(key);
		if (this.selectionAnchorScope === "inbox" && this.selectionAnchor !== null && order.includes(this.selectionAnchor)) {
			this.selectionAnchor = null;
			this.selectionAnchorScope = null;
		}
	}

	/** PR 20 — F8's own spec: "Multi-select with shift/cmd-click; drag moves the whole selection."
	 * Shared between bucket rows (keyed by node id) and inbox rows (keyed by ref key) — same
	 * mechanics either way, just a different `scope`/`order`/selection `Set`. `order` is the visible
	 * row order to range-select across for a shift-click; the caller computes it fresh each time
	 * (`bucketVisibleOrder`/`inboxSelectOrder`) rather than this method owning it, since what counts
	 * as "visible" is a different question per scope (DOM measurement vs. F11's virtualization —
	 * see those two callers' own doc comments).
	 *
	 * Returns whether the click was *consumed* as a selection action: `true` for a shift-range or a
	 * cmd/ctrl-toggle (caller should skip whatever the row's own plain-click action would have been,
	 * e.g. opening a file), `false` for a plain click (selection still resets to just this one row,
	 * but the caller's normal action still runs right after — multi-select is additive on top of the
	 * existing single-click-opens behavior, not a replacement for it). */
	private handleSelectionClick(evt: MouseEvent, key: string, scope: "bucket" | "inbox", order: string[]): boolean {
		const selection = scope === "bucket" ? this.selectedBucketNodeIds : this.selectedInboxRefKeys;
		const otherSelection = scope === "bucket" ? this.selectedInboxRefKeys : this.selectedBucketNodeIds;

		if (evt.shiftKey && this.selectionAnchor !== null && this.selectionAnchorScope === scope) {
			evt.preventDefault();
			otherSelection.clear();
			const from = order.indexOf(this.selectionAnchor);
			const to = order.indexOf(key);
			if (from !== -1 && to !== -1) {
				selection.clear();
				const [lo, hi] = from <= to ? [from, to] : [to, from];
				for (let i = lo; i <= hi; i++) selection.add(order[i]);
			} else if (scope === "inbox" && from === -1 && to !== -1) {
				// Atlas-28 (G8): the anchor is in another Inbox source's list. A range never crosses sources, so
				// the old selection goes and the clicked row starts a fresh single selection, anchored on it.
				const anchor = this.selectionAnchor;
				const anchoredElsewhere = [this.inboxSelectOrder, ...this.sourceSelectOrders.values()].some((list) => list !== order && list.includes(anchor));
				if (anchoredElsewhere) {
					selection.clear();
					selection.add(key);
					this.selectionAnchor = key;
				}
			}
			withRenderCause("click", () => void this.render());
			return true;
		}

		if (evt.metaKey || evt.ctrlKey) {
			evt.preventDefault();
			otherSelection.clear();
			if (selection.has(key)) selection.delete(key);
			else selection.add(key);
			this.selectionAnchor = key;
			this.selectionAnchorScope = scope;
			withRenderCause("click", () => void this.render());
			return true;
		}

		// Plain click: always collapses back to a fresh single-item selection (and a fresh anchor
		// for the next shift-click) — but never consumed, so the row's own default action still runs.
		// Always re-renders: an earlier version skipped this when there was no *prior* selection to
		// clear away, which missed the equally real case of the *new* one-row selection needing to
		// render its own highlight for the first time — found live-testing the reviewer's own A26
		// fix, not by inspection; the underlying `Set` was always correct, only the visible ring
		// lagged a click behind until some unrelated re-render happened to catch it up.
		otherSelection.clear();
		selection.clear();
		selection.add(key);
		this.selectionAnchor = key;
		this.selectionAnchorScope = scope;
		withRenderCause("click", () => void this.render());
		return false;
	}

	/** PR 20: the bucket's currently *visible* row order, for a shift-click range — queried live
	 * from the DOM (not tracked during render) so a collapsed folder's hidden contents and a
	 * filtered-out row are both naturally excluded without a second structure to keep in sync.
	 * `getBoundingClientRect().height > 0` is the actual "is this painted with real height right
	 * now" check — a row inside a collapsed `.atlas-meta-children` wrapper reports (near) zero here
	 * once its ancestor's `grid-template-rows` has settled to `0fr`, even though it's still present
	 * in the DOM (by design — see `renderFoldableChildren`'s own doc comment on why children always
	 * render regardless of collapsed state). */
	private bucketVisibleOrder(): string[] {
		if (!this.bucketListEl) return [];
		return Array.from(this.bucketListEl.querySelectorAll<HTMLElement>("[data-select-key]"))
			.filter((el) => el.getBoundingClientRect().height > 0)
			.map((el) => el.dataset.selectKey as string);
	}

	/** PR 20: builds this drag's payload for an existing bucket node, folding in the rest of the
	 * active selection if the dragged row is part of it. Dragging a row that *isn't* currently
	 * selected instead collapses the selection down to just that row first — same "you're now
	 * dragging what you clicked, not some other stale selection" behavior most file managers use,
	 * and keeps the drag payload always consistent with what's visibly highlighted at drag time.
	 *
	 * Dan-found (real mouse, not CDP): this used to call `render()` right here, same as every other
	 * selection change — but this one fires from a `dragstart` handler, mid-gesture, and a real
	 * native HTML5 drag cannot survive its own source row being torn out of the document by
	 * `container.empty()` a moment after `dragstart` fires — the whole drag silently aborts, so nothing
	 * ever reaches a drop target again. CDP's synthetic `dispatchEvent(new DragEvent(...))` doesn't
	 * go through the browser's real native drag state machine, so this never surfaced during this
	 * PR's own live-CDP testing — only caught once Dan tried it with an actual mouse. No render call
	 * here now; the selection `Set`s still update correctly (silently), and the visible highlight
	 * catches up on the very next render, which `handleDrop` already triggers right after the drop
	 * completes regardless. */
	private buildNodeDragPayload(nodeId: string, viewId: string): DragPayload {
		if (!this.selectedBucketNodeIds.has(nodeId) || this.selectedBucketNodeIds.size <= 1) {
			this.selectedInboxRefKeys.clear();
			this.selectedBucketNodeIds.clear();
			this.selectedBucketNodeIds.add(nodeId);
			this.selectionAnchor = nodeId;
			this.selectionAnchorScope = "bucket";
		}
		// R3 fix, widened by PR-6 (G9): a row a Folder source manages (Inside or Outside the vault) can still be part of
		// a shift/cmd-click multi-select (its own row never starts a drag, see `renderNode`'s `draggable`), but it
		// must never ride along in the payload an ordinary row's drag moves. Filtered out of the payload, not the
		// selection itself, so the highlight is unaffected and only the drop/move/nest behavior changes.
		const nodeIds = [...this.selectedBucketNodeIds].filter((id) => !isSourceManagedNodeId(this.plugin.viewsManager, viewId, id));
		return { kind: "node", nodeIds, viewId };
	}

	/** PR 20: same idea as `buildNodeDragPayload`, for an inbox row — see its own doc comment for why
	 * this deliberately never calls `render()` from inside a `dragstart` handler. PR-1.F2 R1: a
	 * missing added row's key never makes it into the payload, even when it's part of the current
	 * multi-selection — only `missingAddedInboxKeys` is consulted, not draggability, since this ref
	 * never started the drag itself. PR-4: the same goes for a remote row that is not downloaded
	 * (`undownloadedRemoteInboxKeys`, re-checked against the vault now, in case it was fetched since the
	 * render): it stays selected, but the other selected rows still place and it never reaches a View. */
	private buildInboxDragPayload(ref: UnitRef): DragPayload {
		const key = unitRefKey(ref);
		if (!this.selectedInboxRefKeys.has(key) || this.selectedInboxRefKeys.size <= 1) {
			this.selectedBucketNodeIds.clear();
			this.selectedInboxRefKeys.clear();
			this.selectedInboxRefKeys.add(key);
			this.selectionAnchor = key;
			this.selectionAnchorScope = "inbox";
		}
		const refs = [...this.selectedInboxRefKeys]
			.filter((k) => !this.missingAddedInboxKeys.has(k))
			.map((k) => this.inboxRefByKey.get(k))
			.filter((r): r is UnitRef => !!r)
			.filter((r) => !this.isUndownloadedRemoteRef(r));
		// The fallback never re-admits the dragged ref itself when it is a remote row that is not downloaded.
		return { kind: "inbox", refs: refs.length > 0 ? refs : this.isUndownloadedRemoteRef(ref) ? [] : [ref] };
	}

	/** PR-4: a remote Inbox row (as of the last render) whose target is still not in the vault. */
	private isUndownloadedRemoteRef(ref: UnitRef): boolean {
		return this.undownloadedRemoteInboxKeys.has(unitRefKey(ref)) && this.plugin.app.vault.getAbstractFileByPath(ref.path) === null;
	}

	/** Whether a drawn row's own shown name matches the active filter: a Folder's label, or the text a unit row
	 * draws (an Outside-Vault row draws its file name, never a same-named vault note's display text). */
	private async rowNameMatches(node: ViewNode, view: View): Promise<boolean> {
		if (node.type === "meta") return this.matchesFilter(node.label ?? "");
		if (!node.ref) return false;
		const info = this.isOutsideManagedUnit(view, node) ? this.resolveOutsideManagedRowInfo(node.ref) : await this.resolveRef(node.ref);
		return this.matchesFilter(info.text);
	}

	/** The one definition of "a match beneath" a row: anything the Explorer would draw under it matches the active
	 * filter, at any depth. That is its API/Table/CSV rows, its shown hierarchy's placed rows and Folders, for a
	 * module showing Disk its Disk rows, and for a Folder source's sub-folder the rows it lists live (inside or outside
	 * the vault). It keeps a row whose own name does not match, unfolds it, and lets it past Hide completed/cancelled
	 * and Truncate. */
	private async matchesBeneath(node: ViewNode, view: View): Promise<boolean> {
		if (this.apiItemsMatchFilter(node)) return true;
		if (childrenOf(node).length > 0 && (await this.subtreeHasMatch(childrenOf(node), view))) return true;
		const listing = folderRowListing(this.plugin.viewsManager, view, node);
		if (listing?.lists) {
			const scope = folderDiskScope(listing.found, node);
			if (this.isOutsideManagedUnit(view, node)) return this.outsideFolderHasMatch(view, scope, listing.found.source, listing.key);
			const folderPath = node.ref!.path;
			const { listRules, showHidden } = diskListingFor(this.plugin, view, scope, folderPath);
			return diskListingHasMatch(this.plugin, (name) => this.matchesFilter(name), view, scope, folderPath, listRules, showHidden);
		}
		const modulePath = node.ref?.path;
		if (!modulePath || !isDiskShown(node) || !this.plugin.viewsManager.showsDisk(view.id, node)) return false;
		const scope = diskScopeOf(node);
		const { listRules, showHidden } = diskListingFor(this.plugin, view, scope, modulePath);
		return diskListingHasMatch(this.plugin, (name) => this.matchesFilter(name), view, scope, modulePath, listRules, showHidden);
	}

	/** Whether the rows an Outside-Vault Folder hierarchy lists under `folderKey` hold a name match, looking only as
	 * deep as each sub-folder's own depth lists. A missing or unreadable folder lists nothing. The listing does not
	 * follow symlinks, so the walk ends. */
	private outsideFolderHasMatch(view: View, scope: DiskScope, source: FolderSourceConfig, folderKey: string): boolean {
		const rootPath = this.plugin.folderSourcePathStore.get(scope.host.id);
		if (!rootPath || scopeDepthOf(this.plugin.viewsManager, view, scope, folderKey).depth === "off") return false;
		const cacheKey = JSON.stringify([rootPath, folderKey, source.showFiles, source.showFolders]);
		let refs = this.outsideMatchListings.get(cacheKey);
		if (!refs) {
			refs = listOutsideFolder(rootPath, folderKey, source);
			this.outsideMatchListings.set(cacheKey, refs);
		}
		return refs.some((ref) => this.matchesFilter(ref.path) || (ref.kind === "folder" && this.outsideFolderHasMatch(view, scope, source, folderChildKey(folderKey, ref.path))));
	}

	/** PR 9 (issue 6): does any row drawn from this list, or anything beneath one, match the active filter?
	 *
	 * PR-1.F2 R1: the rows are `visibleFolderSourceRows`, the ones actually drawn. A row hidden by its Folder
	 * source's YAML rules never counts by its own name or API rows, while the children lifted into its place do;
	 * an unresolved Outside-Vault row and everything under it never counts. */
	private async subtreeHasMatch(nodes: ViewNode[], view: View): Promise<boolean> {
		for (const { node } of this.visibleFolderSourceRows(nodes, view, [])) {
			// A unit with no ref is never drawn (`renderNode`), so neither is anything under it.
			if (node.type === "unit" && !node.ref) continue;
			if ((await this.rowNameMatches(node, view)) || (await this.matchesBeneath(node, view))) return true;
		}
		return false;
	}

	/** PR 9 (issue 6): restores every folder's fold state to what it was immediately before the
	 * current filter run started force-revealing matches, then forgets that snapshot. Safe to call
	 * even with nothing to restore (`preFilterCollapsedState` is null until a filter actually
	 * force-reveals something). */
	private restoreFoldStateAfterFilterClear(): void {
		if (!this.preFilterCollapsedState) return;
		const view = this.plugin.viewsManager.getActiveView();
		for (const [nodeId, collapsed] of this.preFilterCollapsedState) {
			this.plugin.viewsManager.setNodeCollapsed(view.id, nodeId, !!collapsed);
		}
		this.preFilterCollapsedState = null;
	}

	/** PR 12: shared fold/unfold wiring for any node with children — meta folders (always) and now
	 * unit nodes that have gained meta-nested children (only once they have at least one, per the
	 * grilling decision that a chevron shouldn't appear pre-emptively). Handles the filter-driven
	 * auto-reveal (PR 9 issue 6), the chevron icon, the animated children wrapper, and the same
	 * optimistic-local-state-then-delayed-persist click pattern used everywhere else fold/unfold
	 * happens in this plugin — extracted here instead of duplicated per node type so the two can't
	 * drift out of sync with each other the way duplicated logic has caused bugs before in this build. */
	/** Extracted out of `renderFoldableChildren` in PR-3 so `renderNode` can also read this value
	 * before `renderFoldableChildren` runs — needed to decide whether this row's own bottom-edge
	 * drop zone exists at all (G1/Q7, see `resolveDropZone`'s doc comment in `drop-zones.ts`).
	 * Both call sites now get (and persist the pre-filter snapshot for) the exact same value,
	 * instead of two independent copies of this filter-reveal logic drifting apart.
	 *
	 * PR 9 (issue 6): a match beneath (`matchesBeneath`) force-reveals this node regardless of its own
	 * collapsed state, so a match is never hidden behind a stale fold. The state from just before
	 * the filter started touching it is remembered (once) so clearing the filter can put it back
	 * exactly, rather than leaving every node the filter happened to open expanded. */
	private async computeEffectiveCollapsed(node: ViewNode, view: View): Promise<boolean> {
		const filterActive = !!this.filterText.trim();
		let effectiveCollapsed = !!node.collapsed;
		if (filterActive) {
			if (!this.preFilterCollapsedState) this.preFilterCollapsedState = new Map();
			if (!this.preFilterCollapsedState.has(node.id)) this.preFilterCollapsedState.set(node.id, node.collapsed);
			if (await this.matchesBeneath(node, view)) effectiveCollapsed = false;
		}
		return effectiveCollapsed;
	}

	private async renderFoldableChildren(
		node: ViewNode,
		chevron: HTMLElement,
		container: HTMLElement,
		view: View,
		depth: number,
		ancestors: StatusGovernance[],
		effectiveCollapsed: boolean
	): Promise<void> {
		setIcon(chevron, effectiveCollapsed ? "chevron-right" : "chevron-down");

		// Children always render (regardless of collapsed state) inside a dedicated wrapper, so
		// collapsing/expanding can be a CSS transition on that wrapper (grid-template-rows 1fr↔0fr,
		// the standard height:auto-safe collapse technique) instead of the row disappearing from
		// the DOM outright. The state-persisting call (which triggers a full re-render via
		// `onChange`) is deliberately delayed to let the transition actually play first — firing
		// it immediately would rebuild the DOM from scratch on the next tick and cut the animation
		// short with a hard snap instead of a slide.
		const childrenWrap = container.createDiv({ cls: "atlas-meta-children" });
		childrenWrap.toggleClass("is-collapsed", effectiveCollapsed);
		const childrenInner = childrenWrap.createDiv({ cls: "atlas-meta-children-inner" });
		// PR 17: `node` becomes the nearest ancestor for its own children — prepended, not replacing
		// the chain, so a grandparent's `inheritToSubfolders` can still reach past `node` if `node`
		// itself isn't a governor (or is, but doesn't itself reach — same walk either way).
		// T2/G25: `node`'s own API item rows (gated on the rows existing, not on `apiSource` surviving
		// — see `nodeHasApiRows`'s own doc comment) are passed in as `apiOwner` so they're merged into
		// this same list's sort/truncate pass, right behind the real children, instead of a second
		// `renderApiItems` pass with no sort/truncate logic of its own.
		const apiOwner = nodeHasApiRows(node) ? node : undefined;
		await this.renderNodeList(childrenOf(node), childrenInner, view, depth + 1, [node, ...ancestors], apiOwner);
		// PR-5: a module showing Disk has no stored children to draw (`childrenOf` is empty); its rows come live from the folder.
		if (this.plugin.viewsManager.showsDisk(view.id, node)) await this.renderDiskRows(node, childrenInner, view, depth + 1, [node, ...ancestors]);

		// Local optimistic state, not `node.collapsed` — real bug caught in review: `node.collapsed`
		// only updates once the delayed `setNodeCollapsed` below actually runs, so a second click
		// inside that window previously read the same stale value as the first and re-applied the
		// same direction instead of toggling back. Also cancels/reschedules the pending persist
		// call per click, so only the last click in a rapid burst ever gets persisted.
		let localCollapsed = effectiveCollapsed;
		let pendingPersist: number | undefined;
		chevron.addEventListener("click", (evt) => {
			evt.stopPropagation();
			// PR-8: folding or unfolding a row drops the "Show 500 more" reveals of its Disk (a module's own list).
			revealStoreOf(this).resetScope(`${view.id}|${node.id}`);
			localCollapsed = !localCollapsed;
			setIcon(chevron, localCollapsed ? "chevron-right" : "chevron-down");
			childrenWrap.toggleClass("is-collapsed", localCollapsed);
			if (pendingPersist !== undefined) window.clearTimeout(pendingPersist);
			pendingPersist = window.setTimeout(() => {
				pendingPersist = undefined;
				this.plugin.viewsManager.setNodeCollapsed(view.id, node.id, localCollapsed);
			}, COLLAPSE_TRANSITION_MS);
		});
	}

	/** PR 15/17: renders a row's icon slot — either its normal type icon (`fallbackIconName`) or, if
	 * some ancestor governs this row (directly, or via `inheritToSubfolders` reaching past a closer
	 * non-reaching one — see `resolveNodeStatus`'s own doc comment for the full precedence rule), a
	 * colored status dot instead. Status assignment is descendant-governing, not self-governing
	 * (Dan's own spec: "the statuses apply to the first direct children under that item") — a
	 * governor's own `statusEnabled`/`statusSetId` fields describe what's *underneath* it, never its
	 * own displayed status, so this resolves against `ancestors`, never `node` itself. `ancestors[0]`
	 * is the nearest (direct parent, or the view root for a top-level item) — the chain always has
	 * at least the view in it, so root-level assignment (PR 17) falls out of the same walk with no
	 * special-casing for "nothing above this node."
	 *
	 * Dan-found sizing fix: the dot itself is a small (10px) circle centered inside the row's normal
	 * icon-slot footprint, not the whole slot — matching the reference plugin's own `.ffsi-dot`
	 * dimensions exactly (checked its live container build) rather than the icon-slot's full size,
	 * which read as oversized. Color and glow (`currentColor`-based layered box-shadow, same
	 * technique the reference plugin uses) are set on this inner circle, not the outer slot, so the
	 * glow radius is proportioned to the small dot instead of a large box.
	 *
	 * "Retain icons" (Status → Design) keeps the normal icon visible, shrunk down inside the circle,
	 * colored via "Retained icon color" (also Status → Design) — either the theme's normal text
	 * color or its background color, Dan's choice, not a fixed black/white contrast heuristic.
	 * Shared by meta and unit rows so the two can't drift out of sync with each other, the same
	 * reasoning `renderFoldableChildren`'s own extraction already used. */
	/** R5: `onSetStatus`, when given, replaces the default "resolve `node` as a real `ViewNode` via
	 * `setExplicitStatus`" behavior — a pseudo-`ViewNode` built for an API item (see
	 * `pseudoNodeForApiItem`) has no real counterpart `setExplicitStatus` could ever find by id, so
	 * without this the dot click was either a silent no-op or, worse, could collide with and corrupt
	 * an unrelated real node that happened to share the pseudo node's id. */
	private renderRowIcon(
		iconEl: HTMLElement,
		view: View,
		node: ViewNode,
		ancestors: StatusGovernance[],
		fallbackIconName: string,
		onSetStatus?: (statusId: string) => void
	): void {
		const status = this.plugin.statusesManager.resolveNodeStatus(ancestors, node);
		if (!status) {
			setIcon(iconEl, fallbackIconName);
			return;
		}
		iconEl.addClass("atlas-status-dot");
		const circle = iconEl.createDiv({ cls: "atlas-status-dot-circle" });
		circle.toggleClass("atlas-status-glow", this.plugin.settings.glowEnabled);
		circle.style.backgroundColor = status.color;
		circle.style.color = status.color; // currentColor source for the glow box-shadow layers
		if (this.plugin.settings.retainIcons) {
			const innerIcon = circle.createSpan({ cls: "atlas-status-dot-icon" });
			innerIcon.style.color = this.plugin.settings.retainIconMatchBackground ? "var(--background-primary)" : "var(--text-normal)";
			setIcon(innerIcon, fallbackIconName);
		}
		// PR 16: a plain left-click directly on the dot opens the status-picker popup — a dedicated
		// click target separate from the row's own click (open file) and right-click (full context
		// menu), which stay bound to the row itself and are unaffected. `stopPropagation` keeps this
		// click from also triggering the row's "open file" handler underneath it. Real drag gestures
		// never fire a `click` event at all (mousedown+move suppresses it), so this can never race
		// with the row/icon's own drag-based mechanics (meta-nest, module dwell/drop) — confirmed
		// during grilling, not just assumed.
		circle.addEventListener("click", (evt) => {
			evt.stopPropagation();
			// PR 17: re-finds the winning governor rather than reusing `ancestors[0]` — with
			// inheritance, the governor actually in effect for this row might be several levels up.
			const governor = this.plugin.statusesManager.findGoverningAncestor(ancestors, node);
			if (!governor?.statusSetId) return;
			const set = this.plugin.statusesManager.getStatusSet(governor.statusSetId);
			if (!set) return;
			openStatusPickerPopup({
				anchor: circle,
				statusSet: set,
				currentStatusId: status.id,
				onSelect: (picked) => (onSetStatus ? onSetStatus(picked.id) : this.plugin.viewsManager.setExplicitStatus(view.id, node.id, picked.id)),
			});
		});
	}

	/** PR-2 (G13): a small icon + tooltip on a Folder or unit row (or the Bucket header, via
	 * `renderBucketSection`) whose own children are actually sorted by something other than
	 * Manual. Built on `activeSortFor` — the same helper the render pass's own status-sort
	 * activation and the "Sort children…" menu's Status tick use — so this can never show an
	 * icon for a sort the render pass wouldn't actually apply, or vice versa. */
	private renderSortIndicator(
		container: HTMLElement,
		ownGovernance: Pick<StatusGovernance, "sortMode" | "sortReverse">,
		statusGovernor: StatusGovernance | null
	): void {
		const active = activeSortFor(ownGovernance, statusGovernor);
		if (!active) return;
		const icon = container.createDiv({ cls: "atlas-sort-indicator" });
		setIcon(icon, SORT_MODE_ICONS[active.mode]);
		setTooltip(icon, `Sorted: ${sortModeLabel(active.mode, active.reverse)}`);
	}

	/** PR-1 R4: the API/CSV/markdown-table and Outside-path connection dots, shared by a meta folder's
	 * row and a unit's row — a unit can hold the exact same kinds of data source (after Create or
	 * Swap), and needs the same ok/grey/red/amber signal, not just a meta folder's `renderNode` branch. */
	private renderConnectionDots(row: HTMLElement, node: ViewNode): void {
		if (sourceFieldsOf(node).apiSource || sourceFieldsOf(node).csvSource || sourceFieldsOf(node).markdownTableSource) {
			// G11/PR-7/PR-8: connection dot — green ok / grey never-refreshed / red last-refresh-failed
			// / amber (PR-3) waiting on an unanswered automatic delete confirmation. CSV and Markdown
			// Table both share this exact dot: their controllers write the same `apiCache`/
			// `apiAwaitingConfirmation` fields an API source does.
			const dot = row.createSpan({
				cls: `atlas-api-connection-dot atlas-api-dot-${dotStateFor(sourceFieldsOf(node).apiCache, sourceFieldsOf(node).apiAwaitingConfirmation)}`,
			});
			// The pane carries the time-free tooltip (`data-atlas-tip`, which `paneOutput` compares). The
			// "N m ago" form changes with the clock alone, so it is written only while the dot is hovered
			// and read fresh from the node then, never baked into output that is compared for changes.
			const stable = dotTooltip(sourceFieldsOf(node).apiCache, null, sourceFieldsOf(node).apiAwaitingConfirmation);
			dot.dataset.atlasTip = stable;
			setTooltip(dot, stable);
			let shown = stable;
			dot.addEventListener("mouseover", () => {
				const current = this.plugin.viewsManager.getNode(this.plugin.viewsManager.getActiveView().id, node.id) ?? node;
				const text = dotTooltip(sourceFieldsOf(current).apiCache, Date.now(), sourceFieldsOf(current).apiAwaitingConfirmation);
				if (text === shown) return;
				shown = text;
				setTooltip(dot, text);
			});
		}
		if (folderSourceOf(node)?.location === "outside") {
			// PR-5 (G6/G11): recomputed fresh on every render (same "no cached connection state
			// anywhere" design as the modal's own dot) — load and focus-regain both already trigger a
			// render via `queueRender`, so this alone satisfies the recheck-on-load/focus-regain
			// requirement with no separate timer/poll (F10).
			const resolved = resolveOutsidePath(this.plugin.folderSourcePathStore.get(node.id));
			const dot = row.createSpan({ cls: `atlas-api-connection-dot atlas-api-dot-${resolved ? "green" : "red"}` });
			setTooltip(dot, resolved ? "Path resolves on this device" : "Path does not resolve on this device");
		}
	}

	private async renderNode(node: ViewNode, container: HTMLElement, view: View, depth: number, ancestors: StatusGovernance[]): Promise<void> {
		if (node.type === "meta") {
			const row = container.createDiv({ cls: "atlas-row atlas-row-meta" });
			row.dataset.selectKey = node.id;
			row.toggleClass("is-selected", this.selectedBucketNodeIds.has(node.id));
			row.style.paddingLeft = `${depth * 16}px`;
			row.setAttr("draggable", node.folderSourceManaged ? "false" : "true");
			const chevron = row.createDiv({ cls: "atlas-chevron" });
			const iconEl = row.createDiv({ cls: "atlas-icon" });
			this.renderRowIcon(iconEl, view, node, ancestors, "layers");
			row.createSpan({ cls: "atlas-row-text", text: node.label ?? "" });
			this.renderConnectionDots(row, node);
			// PR-2 (G13): shows only when this Folder's own children are actually sorted
			// (`findSortGovernor` with `node` prepended — same convention `renderNodeList` itself
			// uses when it recurses into `node.children` below).
			this.renderSortIndicator(row, withShownSort(node), this.plugin.statusesManager?.findSortGovernor([node, ...ancestors]) ?? null);

			// PR 20: a meta row's plain click has no open target — safe to bind unconditionally, since
			// with no Click action (Atlas-18) the behavior ("nothing happens") is preserved exactly for a
			// plain click; only shift/cmd-click gain new meaning.
			row.addEventListener("click", (evt) => {
				const consumed = this.handleSelectionClick(evt, node.id, "bucket", this.bucketVisibleOrder());
				// Atlas-18 (G3/F5/F12): a Folder's plain click runs its Click action and does nothing else:
				// it never folds (the chevron and Space do). Read live so a just-saved action applies.
				const action = rowClickAction(node, () => false);
				if (action && !consumed && !evt.defaultPrevented && !hasModifier(evt) && !clickHitsRowControl(evt, row, false)) this.runClickAction(node, action);
			});
			// Middle-click on a Folder row opens nothing, but it still must not start browser autoscroll.
			row.addEventListener("mousedown", suppressMiddleButtonAutoscroll);
			row.addEventListener("dragstart", () => {
				this.dragPayload = this.buildNodeDragPayload(node.id, view.id);
				this.bucketDragRowEl = row;
			});
			// PR-3 (G1/Q7): a meta row's own bottom-edge drop zone collapses into its nest zone while
			// it's expanded and already showing real children/API rows immediately underneath it —
			// `effectiveCollapsed` is computed once here (not inside `renderFoldableChildren`, which
			// now just takes it as a parameter) so both the drop zone and the fold state below agree.
			const effectiveCollapsed = await this.computeEffectiveCollapsed(node, view);
			const metaHasBottomZone = !((childrenOf(node).length > 0 || nodeHasApiRows(node)) && !effectiveCollapsed);
			this.makeDropZone(row, { kind: "node", nodeId: node.id, viewId: view.id }, metaHasBottomZone);
			row.addEventListener("keydown", (evt) => this.handleRowKeydown(evt, node, view));
			row.tabIndex = 0;
			row.addEventListener("contextmenu", (evt) => {
				evt.preventDefault();
				this.showMetaFolderMenu(evt, node, view, ancestors);
			});

			// PR-2: an Atlas Folder always has its fold chevron; right-click on it opens the hierarchy popup.
			wireHierarchyChevron({
				chevron,
				row,
				shows: true,
				isModule: false,
				openPopup: (anchor) => this.openHierarchyPopupFor(node, view, anchor),
				openModuleContents: () => {},
			});
			await this.renderFoldableChildren(node, chevron, container, view, depth, ancestors, effectiveCollapsed);
			return;
		}

		const ref = node.ref;
		if (!ref) return;
		// PR-1.F2: a hidden row is never rendered here. `renderNodeList` already drops it and lifts its
		// children, so this only guards any other caller.
		const filterState = this.plugin.viewsManager.managedRowFilterState(view.id, node);
		if (filterState === "hidden") return;
		const filteredOut = filterState === "filteredOut";
		const outsideManaged = this.isOutsideManagedUnit(view, node);
		const info = outsideManaged ? this.resolveOutsideManagedRowInfo(ref) : await this.resolveRef(ref);
		// While filtering, a unit whose own name does not match stays only for a match beneath it.
		if (!this.matchesFilter(info.text) && !(await this.matchesBeneath(node, view))) return;

		const row = container.createDiv({ cls: "atlas-row atlas-row-unit" });
		if (info.missing) row.addClass("atlas-missing");
		row.toggleClass("atlas-filtered-out", filteredOut);
		// PR-5 (R11 fix): an Outside-Vault-managed child's `ref.path` is root-relative, not a vault
		// path, so its `unitRefKey` can collide with a same-named vault-root unit's. Leaving the
		// attribute unset here means `updateActiveHighlight`'s `[data-ref-key=...]` query can never
		// match this row for an unrelated vault file going active.
		if (!outsideManaged) row.dataset.refKey = unitRefKey(ref);
		row.dataset.selectKey = node.id;
		// PR-1.F1 (F6): `data-ref-key` above is still this ref's own key regardless — the rest of the
		// explorer (drag, "Place here", the drop zone...) keys off it unconditionally — but an
		// Outside-Vault-managed row's `ref.path` is root-relative to that external source, never a
		// vault path, so `updateActiveHighlight` must never treat it as a candidate match even when
		// it happens to read the same as a real vault note's path.
		if (outsideManaged) row.dataset.outsideManaged = "true";
		row.toggleClass("is-selected", this.selectedBucketNodeIds.has(node.id));
		row.style.paddingLeft = `${depth * 16}px`;
		// G8/F7: an Outside-Vault-managed child never drags (there is no real move/rename for it to
		// perform — Obsidian's rename/move APIs only operate on vault paths). PR-6 (G9): nor does an Inside-Vault one:
		// a row of a sourced hierarchy stays in it. It can still be dropped onto, to hold its own Meta hierarchy.
		const sourceManaged = node.folderSourceManaged === true;
		row.setAttr("draggable", outsideManaged || sourceManaged ? "false" : "true");

		// PR 12: every row now gets a chevron slot, matching meta rows and the Module Contents modal
		// (PR 10) — real content only if this unit has meta-nested children (a chevron appears only
		// once a node actually gets its first child, never pre-emptively), otherwise left empty
		// purely to keep icons aligned at the same depth regardless of type. Replaces the old fixed
		// `UNIT_ROW_CHEVRON_OFFSET` padding hack, which just simulated a chevron's width in CSS —
		// an actual (possibly empty) element is what PR 10 already found to be the reliable fix for
		// this exact alignment problem, so reusing it here instead of a second magic-number offset.
		const chevron = row.createDiv({ cls: "atlas-chevron" });
		const iconEl = row.createDiv({ cls: "atlas-icon" });
		this.renderRowIcon(iconEl, view, node, ancestors, info.icon);
		row.createSpan({ cls: "atlas-row-text", text: info.text });
		// PR-1 R4: a unit (not just a meta folder) can hold a data source after Create or Swap, and
		// needs the same ok/failed/awaiting-confirmation signal.
		this.renderConnectionDots(row, node);
		// PR-2 R7 (G13): a unit row (a module, or any unit holding children) gets the same "Sort
		// children…" menu as a Folder (G6), so it shows the same icon + tooltip when its own children
		// are sorted. Same `[node, ...ancestors]` convention `renderNodeList` uses to recurse.
		// A row with no children has nothing to sort, so the status sort it would only inherit from
		// a governor above is not shown (that would put an icon on every leaf in a sorted list); an
		// explicitly set own mode still shows.
		if (childrenOf(node).length > 0 || sortFieldsOf(node).sortMode !== undefined) {
			this.renderSortIndicator(row, withShownSort(node), this.plugin.statusesManager?.findSortGovernor([node, ...ancestors]) ?? null);
		}
		if (info.secondary) row.createSpan({ cls: "atlas-row-secondary", text: info.secondary });
		if (info.missing) row.createSpan({ cls: "atlas-row-secondary", text: "(missing)" });
		// PR-1.F2 (G5/G7): "filtered out" takes the place of "last seen". Remove works the same way as on a
		// missing row, and it never blocks a later re-match.
		if (filteredOut) row.createSpan({ cls: "atlas-row-secondary", text: "filtered out" });
		if (info.missing || filteredOut) {
			const removeBtn = row.createDiv({ cls: "atlas-row-action" });
			setIcon(removeBtn, "x");
			setTooltip(removeBtn, "Remove from view");
			removeBtn.addEventListener("click", (evt) => {
				evt.stopPropagation();
				this.removeUnitsFromView(view.id, [node]);
			});
		}
		// PR 9 (issue 2): modules never expand inline anymore, in the bucket or the inbox — the icon
		// opens the Module Contents modal instead. `ref.kind === "folder"` covers both folder-unit and
		// promoted-folder (both are real folders on disk, per `unitToRef`). G8/F7: never wired for an
		// Outside-Vault-managed child — its icon drop target would otherwise call `renameFile` with an
		// absolute external path, which is exactly the "rename affordance" the spec requires absent.
		if (!info.missing && !outsideManaged && ref.kind === "folder") this.wireModuleRow(row, iconEl, ref.path);

		// PR-5 (R11 fix): `getPlacements` keys by `unitRefKey`, which is meaningless for an
		// Outside-Vault-managed row's root-relative `ref.path` — it would otherwise list the
		// placements of a same-named vault-root unit instead. Cosmetic only; nothing persists.
		if (!outsideManaged) this.setPlacementTooltip(row, ref);
		row.addEventListener("click", (evt) => {
			const consumed = this.handleSelectionClick(evt, node.id, "bucket", this.bucketVisibleOrder());
			// Atlas-18 (G3/E18/F5): a module with a Click action runs it in place of opening its note, but
			// only for a clean click on the row body: a modifier-click keeps its selection meaning (or, for
			// alt-click, opens the note: PR-1 R1), and a control (chevron, status dot, the module icon, ...)
			// keeps its own job and never opens the note.
			const action = rowClickAction(node, () => outsideManaged);
			if (action) {
				if (consumed || evt.defaultPrevented || clickHitsRowControl(evt, row, true)) return;
				// PR-1 R1 (PR-3): an alt-click (selection does not take it) never runs the action, and keeps
				// what it did before the action existed: it opens the note. Any other modifier-click is a
				// selection gesture and does nothing more.
				if (evt.altKey && !evt.shiftKey && !evt.metaKey && !evt.ctrlKey) void this.openRef(ref);
				else if (!hasModifier(evt)) this.runClickAction(node, action);
				return;
			}
			// R9(c): `ref.path` here is a bare name relative to the Outside source's root, never a vault
			// path — calling `openRef` would open (or create) a same-named vault-root file/module
			// instead of doing nothing, which is what clicking an Outside row is supposed to do.
			if (!consumed && !outsideManaged) void this.openRef(ref);
		});
		wireMiddleClickOpen(row, { ref, missing: info.missing, outsideManaged }, () => refTargetExists(this.plugin.app, this.plugin.settings, ref), (r, newTab) => void this.openRef(r, newTab));
		// PR-1 (G11c): a unit holding a data source draws its rows even with an empty `children` array.
		const hasContent = childrenOf(node).length > 0 || nodeHasApiRows(node);
		// PR-2: a row that shows a hierarchy (a module showing Disk, a Meta hierarchy made on purpose) has the
		// normal fold chevron even with nothing under it; a row that shows none gets the hover-only slot.
		const hasFoldableChildren = hasContent || showsHierarchy(node);
		// PR-12 (G8): a sub-folder row a user-made Folder hierarchy lists reaches that hierarchy's depth through its
		// chevron. At One level (the default) the sub-folder is Off: a leaf with the hover chevron and "View module
		// contents". One level or All levels on it draws the fold chevron and lists its own children below it, unless
		// the row shows a hierarchy of its own (then that hierarchy is what its chevron folds).
		const listing = info.missing ? undefined : folderRowListing(this.plugin.viewsManager, view, node);
		const folderScope = listing?.found;
		const folderKey = listing?.key;
		const folderDepthNow = listing?.depth;
		const listsFolderRows = listing?.lists ?? false;
		const folderFolded = Boolean(
			listsFolderRows && folderScope && folderKey !== undefined && !this.filterText.trim() && this.plugin.viewsManager.getDiskRowState(view.id, folderScope.host.id, folderKey, folderScope.hierarchyId)?.collapsed === true
		);
		if (folderDepthNow) row.dataset.folderDepth = folderDepthNow;
		if (!info.missing && !outsideManaged) {
			const modulePath = ref.kind === "folder" ? ref.path : null;
			wireHierarchyChevron({
				chevron,
				row,
				shows: hasFoldableChildren || listsFolderRows,
				isModule: modulePath !== null,
				openPopup: (anchor) => this.openHierarchyPopupFor(node, view, anchor),
				openModuleContents: () => {
					if (modulePath !== null) this.openModuleContentsModal(modulePath);
				},
			});
		} else if (!info.missing && outsideManaged && folderScope && folderKey !== undefined) {
			// An Outside-Vault sub-folder is not a module (no Module Contents, no Disk): its chevron only opens the popup
			// with the hierarchy's entry, where the depth is set.
			wireHierarchyChevron({
				chevron,
				row,
				shows: listsFolderRows,
				isModule: false,
				openPopup: (anchor) => openDiskFolderPopup(this.plugin.viewsManager, folderDiskScope(folderScope, node), view, folderKey, anchor),
				openModuleContents: () => {},
			});
		}
		if (listsFolderRows && folderScope && folderKey !== undefined) {
			setIcon(chevron, folderFolded ? "chevron-right" : "chevron-down");
			row.toggleClass("atlas-row-disk-folded", folderFolded);
			chevron.addEventListener("click", (evt) => {
				evt.stopPropagation();
				revealStoreOf(this).resetScope(revealScopeOf(view, folderDiskScope(folderScope, node)));
				this.plugin.viewsManager.setDiskRowCollapsed(view.id, folderScope.host.id, folderKey, !folderFolded, folderScope.hierarchyId);
			});
		}
		// PR-3 (G1/Q7): only bothers computing the real fold state (an async filter-reveal check)
		// when this row actually has something foldable — a childless/non-sourced unit row never
		// shows anything below it either way, so its bottom-edge zone is always the plain 25/50/25
		// split (`hasBottomZone` stays `true`) with no extra work.
		const unitEffectiveCollapsed = hasFoldableChildren ? await this.computeEffectiveCollapsed(node, view) : true;
		// PR-6: an open module showing Disk has rows right under it too, so its bottom edge is part of its nest zone (which
		// refuses), not a "place after this row" line drawn above those rows.
		const unitHasBottomZone = !((hasContent || isDiskShown(node)) && !unitEffectiveCollapsed);
		if (!outsideManaged) {
			if (!sourceManaged) {
				row.addEventListener("dragstart", () => {
					this.dragPayload = this.buildNodeDragPayload(node.id, view.id);
					this.bucketDragRowEl = row;
				});
			}
			this.makeDropZone(row, { kind: "node", nodeId: node.id, viewId: view.id }, unitHasBottomZone);
		}
		row.tabIndex = 0;
		row.addEventListener("keydown", (evt) => this.handleRowKeydown(evt, node, view));
		row.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			this.showUnitMenu(evt, ref, view, node, info.text, ancestors, outsideManaged);
		});

		if (hasFoldableChildren) await this.renderFoldableChildren(node, chevron, container, view, depth, ancestors, unitEffectiveCollapsed);
		// PR-12 (G8): the rows under a sub-folder row that resolves to One level or All levels, drawn straight after it in
		// the same container (read live from the folder, nothing stored but a status, note or fold the user sets).
		if (listsFolderRows && !folderFolded && folderScope && folderKey !== undefined) {
			const scope = folderDiskScope(folderScope, node);
			if (outsideManaged) await this.renderOutsideFolderRows(node, container, view, depth + 1, [node, ...ancestors], scope, folderScope.source, folderKey);
			else await this.renderDiskRows(node, container, view, depth + 1, [node, ...ancestors], ref.path, scope);
		}
	}

	/** PR-12 (G8): the rows an Outside-Vault Folder hierarchy lists under one of its sub-folder rows, by the depth rule.
	 * They come live from the device's own folder (the root stays in the device-local path store and is read here only to
	 * list), are keyed `outside:/<path relative to the root>`, and are never draggable, openable or placed anywhere: an
	 * outside row has no vault file to move or open (G8/F7). The cut and its "Show 500 more" row are the Disk list's. */
	private async renderOutsideFolderRows(owner: ViewNode, container: HTMLElement, view: View, depth: number, ancestors: StatusGovernance[], scope: DiskScope, source: FolderSourceConfig, fromKey: string): Promise<void> {
		const vm = this.plugin.viewsManager;
		const rootPath = this.plugin.folderSourcePathStore.get(scope.host.id);
		if (!rootPath) return;
		const sm = this.plugin.statusesManager;
		const filterActive = !!this.filterText.trim();
		const reveals = revealStoreOf(this);
		const capScope = revealScopeOf(view, scope);
		interface OutsideEntry extends FolderTreeEntry {
			ref: UnitRef;
		}
		const items = listFolderTree<OutsideEntry>({
			rootKey: scope.rootKey,
			fromKey,
			map: depthMapOf(scope.host, scope.hierarchyId),
			level: 0,
			list: (folderKey) => {
				const refs = listOutsideFolder(rootPath, folderKey, source);
				const entries = refs.map((ref): OutsideEntry => ({ key: folderChildKey(folderKey, ref.path), name: ref.path, isFolder: ref.kind === "folder", ref }));
				entries.sort((a, b) => (a.isFolder === b.isFolder ? a.name.localeCompare(b.name) : a.isFolder ? -1 : 1));
				// While filtering, a folder that does not match itself stays while a row under it (as far as its depth lists) does.
				return filterActive ? entries.filter((e) => this.matchesFilter(e.name) || (e.isFolder && this.outsideFolderHasMatch(view, scope, source, e.key))) : entries;
			},
			limitFor: (folderKey) => reveals.limitFor(revealKey(capScope, folderKey)),
			isFolded: (folderKey) => !filterActive && vm.getDiskRowState(view.id, scope.host.id, folderKey, scope.hierarchyId)?.collapsed === true,
		});
		for (const item of items) {
			if (item.kind === "more") {
				renderDiskMoreRow(container, depth + item.level, item.more, () => {
					reveals.set(revealKey(capScope, item.folderKey), nextLimit(item.limit));
					this.queueRender();
				});
				continue;
			}
			const { entry } = item;
			const pseudo = this.pseudoNodeForDiskRow(entry.key, vm.getDiskRowState(view.id, scope.host.id, entry.key, scope.hierarchyId)?.explicitStatusId);
			const governor = sm.findGoverningAncestor(ancestors, pseudo);
			const status = governor ? sm.resolveNodeStatus(ancestors, pseudo) : null;
			if (!filterActive && status && governor && ((status.isCompleted && governor.hideCompleted) || (status.isCancelled && governor.hideCancelled))) continue;
			const row = container.createDiv({ cls: "atlas-row atlas-row-unit atlas-row-disk-item" });
			row.style.paddingLeft = `${(depth + item.level) * 16}px`;
			row.dataset.outsidePath = entry.key;
			row.setAttr("draggable", "false");
			wireReadOnlyDropRefusal(row, { type: "folder", name: scope.name }, {
				isDragging: () => !!this.dragPayload,
				clearIndicators: () => {
					this.clearDropIndicator();
					this.clearSortedDropOutline();
				},
				endDrag: () => {
					this.dragPayload = null;
				},
			});
			const chevron = row.createDiv({ cls: "atlas-chevron" });
			const iconEl = row.createDiv({ cls: "atlas-icon" });
			this.renderRowIcon(iconEl, view, pseudo, ancestors, entry.isFolder ? "folder" : "file", (statusId) => vm.setDiskRowStatus(view.id, scope.host.id, entry.key, statusId, scope.hierarchyId));
			row.createSpan({ cls: "atlas-row-text", text: entry.name });
			if (!entry.isFolder) continue;
			const lists = item.depth !== "off";
			const folded = lists && !filterActive && vm.getDiskRowState(view.id, scope.host.id, entry.key, scope.hierarchyId)?.collapsed === true;
			row.dataset.diskDepth = item.depth;
			row.toggleClass("atlas-row-disk-folded", folded);
			wireHierarchyChevron({
				chevron,
				row,
				shows: lists,
				isModule: false,
				openPopup: (anchor) => openDiskFolderPopup(vm, scope, view, entry.key, anchor),
				openModuleContents: () => {},
			});
			if (lists) {
				setIcon(chevron, folded ? "chevron-right" : "chevron-down");
				chevron.addEventListener("click", (evt) => {
					evt.stopPropagation();
					reveals.reset(capScope, entry.key);
					vm.setDiskRowCollapsed(view.id, scope.host.id, entry.key, !folded, scope.hierarchyId);
				});
			}
		}
	}

	// --- inbox -----------------------------------------------------------------------------------

	/** One Inbox section for the pane: the `Inbox` header (This view/Global toggle, count badge, "+") over a single
	 * virtualised list. With Tephra off (`plans` null) the list is the vault's units, flat, drawn exactly as before
	 * Tephra sources existed. With Tephra on it is one root row per source, the vault included, sorted A–Z; an
	 * unfolded source (`isInboxSourceExpanded`, persisted in `expandedInboxSources`) has its top-level units listed
	 * one level under it. Only an unfolded source's units are resolved (E7): a folded one costs its `units.length`.
	 * With a filter on (G7) every source's units are resolved instead: a source whose name matches shows all its
	 * items, any other shows its matching ones, one with none is left out, and all of them start unfolded, with the
	 * filter session's click-to-fold overrides (`filterFoldOverrides`) in place of the persisted fold state.
	 * A superseded render (`isCurrent()` false) returns before it touches the selection orders, the paint signature
	 * or the DOM. */
	private async renderInboxSection(
		container: HTMLElement,
		view: View,
		plans: InboxSectionPlan[] | null,
		inboxUnits: Unit[],
		dismissedUnits: Unit[],
		scrollBody: HTMLElement,
		restoreScrollTop: number,
		isCurrent: () => boolean = () => true
	): Promise<void> {
		const collapsed = this.inboxCollapsed;
		const header = container.createDiv({ cls: "atlas-section-header" });
		const chevron = header.createDiv({ cls: "atlas-chevron" });
		setIcon(chevron, collapsed ? "chevron-right" : "chevron-down");
		const title = header.createSpan({ cls: "atlas-section-title", text: "Inbox" });
		// The count badge agrees with the list this render builds, filtered or not, so its text is set after the row
		// loop below: the undismissed item rows of a flat inbox, or (Atlas-28 G2, Tephra on) the root source rows.
		// A dismissed row revealed by "Show Dismissed" is a temporary peek and never counts as an item, though a
		// source listed because of one is still a listed source.
		const countBadge = header.createSpan({ cls: "atlas-badge atlas-count-badge" });
		// PR-5 (G7): additive — the header's existing collapse `click` listener below is untouched.
		header.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			this.showInboxHeaderMenu(evt);
		});

		const modeToggle = header.createDiv({ cls: "atlas-inbox-mode" });
		for (const mode of ["view", "global"] as const) {
			const btn = modeToggle.createSpan({ cls: "atlas-inbox-mode-btn", text: mode === "view" ? "This view" : "Global" });
			if (view.inboxMode === mode) btn.addClass("is-active");
			btn.addEventListener("click", (evt) => {
				evt.stopPropagation();
				this.plugin.viewsManager.setInboxMode(view.id, mode);
			});
		}

		// PR-3 (G1): a sibling of `modeToggle`, not nested inside it — `.atlas-inbox-mode` already
		// carries its own `margin-left: auto` to push the toggle to the row's right edge, so this only
		// needs `.atlas-section-header`'s existing flex `gap` to sit beside it without a second
		// competing auto margin.
		const addBtn = header.createDiv({ cls: "atlas-inbox-add-btn" });
		setIcon(addBtn, "plus");
		setTooltip(addBtn, plans === null ? "Add file to inbox" : "Add source");
		addBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			if (plans !== null) this.showInboxAddMenu(evt); // Atlas-28 (G2): with Tephra on, "+" offers the ways to add a source
			else this.openAddFileModal(); // toggle off: straight to the modal, exactly as before (G16)
		});

		// PR 11: same fix as the bucket section and the meta-folder chevron — content always renders
		// into a dedicated wrapper so the collapse is a CSS transition, not a hard snap between
		// "rendered" and "not rendered", and the state-persisting re-render is delayed to let the
		// transition play first.
		container.toggleClass("is-collapsed", collapsed);
		const sectionWrap = container.createDiv({ cls: "atlas-meta-children" });
		sectionWrap.toggleClass("is-collapsed", collapsed);
		const sectionInner = sectionWrap.createDiv({ cls: "atlas-meta-children-inner" });

		const listEl = sectionInner.createDiv({ cls: "atlas-node-list" });
		this.makeDropZone(listEl, { kind: "inbox-area", viewId: view.id });

		// Tephra off: one group with no source row. On: one group per root source row, in the order `groupInboxSections` gave.
		const groups = plans ?? [{ section: null, units: inboxUnits, dismissed: dismissedUnits }];
		const groupExpanded = (section: InboxSection | null): boolean => section === null || this.plugin.isInboxSourceExpanded(section.foldKey);
		// Atlas-28 (G7, E5): fold overrides made under an earlier query don't carry over to this one.
		this.syncFilterFoldSession();
		const filtering = !!this.filterText.trim();
		// PR-5 (G8): dismissed rows are merged into the exact same input list the rest of this
		// function already sorts/selects/virtualizes — never a second container or render path.
		// With a filter on every source's units are resolved, folded or not: a source shows when one of them matches
		// (E7's skip is for the unfiltered render).
		const resolvedGroups = await Promise.all(
			groups.map(async ({ section, units, dismissed }) => {
				if (!filtering && !groupExpanded(section)) return [];
				const combined = [...units.map((unit) => ({ unit, hidden: false })), ...dismissed.map((unit) => ({ unit, hidden: true }))];
				return Promise.all(combined.map(async ({ unit, hidden }) => ({ unit, ref: unitToRef(unit), hidden, info: withRemoteRow(this.plugin, await this.resolveRef(unitToRef(unit)), unitToRef(unit)) })));
			})
		);
		// A superseded render must not draw its window or register its redraw against the newer DOM.
		if (!isCurrent()) return;
		// PR-1.F2 (G3): every module (folder-kind unit) sorts by name in newest-first mode, not ctime 0.
		const alphabetical = this.sortMode === "alphabetical";
		const lookup = (path: string) => this.plugin.app.vault.getAbstractFileByPath(path);

		// PR 20: captured here (not queried from the DOM like the bucket's) — F11's virtualization
		// below means most of these rows never actually exist in the DOM at once, so a shift-click on
		// a row currently scrolled into view still needs this to know the full order, not just
		// whatever's presently painted.
		const rows: InboxListRow[] = [];
		this.inboxSelectOrder = [];
		this.inboxRefByKey = new Map();
		this.missingAddedInboxKeys = new Set();
		this.undownloadedRemoteInboxKeys = new Set();
		this.sourceSelectOrders.clear();
		const roots = plans === null ? [] : sourceRootsOf(this.plugin); // where each source sits: which are promoted folders
		groups.forEach(({ section, units }, i) => {
			const resolved = resolvedGroups[i];
			let shown: typeof resolved;
			let expanded: boolean;
			let count: number;
			if (section !== null && filtering) {
				// G7: a source whose display name matches shows every item; any other shows only its matching ones, and
				// one with none is not listed. A dismissed row (revealed by Show Dismissed) counts as a match for the
				// source to show, but never for its badge. Every source that shows starts unfolded; a click on its
				// row changed that only for this filter session (`filterFoldOverrides`).
				const nameMatches = this.matchesFilter(section.displayName);
				shown = nameMatches ? resolved : resolved.filter((r) => this.matchesFilter(r.info.text));
				if (!nameMatches && shown.length === 0) return;
				expanded = this.filterFoldOverrides.get(section.foldKey) ?? true;
				count = shown.filter((r) => !r.hidden).length;
			} else {
				expanded = groupExpanded(section);
				shown = expanded ? resolved.filter((r) => this.matchesFilter(r.info.text)) : [];
				// G6: the source's undismissed items: all of them, or, with the rows resolved (an unfolded source), the ones
				// shown. A revealed dismissed row never counts.
				count = expanded ? shown.filter((r) => !r.hidden).length : units.length;
			}
			const sorted = expanded ? [...shown].sort((a, b) => compareInboxRows({ unit: a.unit, text: a.info.text }, { unit: b.unit, text: b.info.text }, alphabetical, lookup)) : [];
			if (section !== null) rows.push({ kind: "source", section, expanded, count, icon: this.sourceRowIcon(section, roots) });
			if (!expanded) return;
			// The vault's units keep the Inbox's own shift-click order; a source's range is its own, never across sources.
			const sectionKey = section === null || section.kind === "vault" ? null : section.key;
			const keys = sorted.map((r) => unitRefKey(r.ref));
			if (sectionKey === null) this.inboxSelectOrder = keys;
			else this.sourceSelectOrders.set(sectionKey, keys);
			for (const r of sorted) {
				const key = unitRefKey(r.ref);
				this.inboxRefByKey.set(key, r.ref);
				if (r.info.missing && this.plugin.unitIndex.isAdded(r.ref)) this.missingAddedInboxKeys.add(key);
				if (r.info.remote && lookup(r.ref.path) === null) this.undownloadedRemoteInboxKeys.add(key);
				rows.push({ kind: "unit", ref: r.ref, info: r.info, unit: r.unit, hidden: r.hidden, sectionKey, child: section !== null });
			}
		});
		countBadge.setText(String(rows.filter((row) => (plans === null ? row.kind === "unit" && !row.hidden : row.kind === "source")).length));

		// F11: the inbox can be thousands of rows (5,000 files + 2,000 free blocks scale target).
		// The non-virtualized fallback this used to need for expanded folder-unit internals is gone —
		// PR 9 (issue 2) replaced inline inbox expansion with the Module Contents modal, so every
		// inbox row is now fixed-height and the virtualized path always applies. Atlas-28 (G8): the source rows
		// and an unfolded source's rows are that same one list, so one signature covers every row of it, folded or not.
		const remote = remoteOf(this.plugin);
		this.stagedInboxSignature = JSON.stringify(
			rows.map((row) =>
				inboxRowSignature(
					row,
					(section) => remote.headerKey(section),
					(info) => (info.remote ? remote.rowKey(info.remote) : null),
					(ref) => this.plugin.unitIndex.isAdded(ref)
				)
			)
		);
		this.renderVirtualizedInboxRows(listEl, rows, view, scrollBody, restoreScrollTop);

		const parts: SectionParts = { section: container, wrap: sectionWrap, chevron };
		chevron.addEventListener("click", () => this.onSectionChevronClick("inbox", parts));
		title.addEventListener("click", () => this.onSectionTitleClick("inbox", parts));
	}

	/** PR-4 (G1): the Inbox's root source rows for this render (the vault is one, A–Z with the Tephra sources), or
	 * null when the Tephra toggle is off (the caller then draws the vault's units flat the way it always was). PR-9:
	 * until the connection has had its first answer (`snapshot.checked`) "offline" is a guess, so the plan is the
	 * vault's row alone, honouring its fold state (Atlas-28 E3: the vault is already a root row, not a flat list that
	 * turns into one); the answer's change event queues the render that adds the other sources. Online, it calls `unit.list` once per listed source for
	 * this render; the units go into this render's `unitsByRefKey` and the plan. A source Tephra reports gone
	 * (`source.list` status `missing`, or a `unit.list` answer that says `offline`) gets its header and no rows (E5).
	 *
	 * PR-9 (G13/E1): while Tephra isn't answering there is no call at all. Every non-vault section is `offline`
	 * ("(Tephra offline)") and holds the last unit list the connection kept in memory for it (none yet when Atlas
	 * started with Tephra down: header only). Which sections: the last source list Tephra gave this session, else
	 * the names Atlas already linked under `Sources/` (`settings.tephraLinks`). A `unit.list` that fails while the
	 * state still says online also falls back to the last list, and the failed call is what flips the state. Nothing
	 * of this is written to `data.json` (F1). Caller checks `isCurrent()`. */
	private async planInboxSections(inboxUnits: Unit[], dismissedUnits: Unit[], view: View, isCurrent: () => boolean): Promise<InboxSectionPlan[] | null> {
		const { settings, viewsManager, unitIndex } = this.plugin;
		if (!skipsSourcesFolder(settings, Platform.isMobile)) return null;
		const connection = this.plugin.tephraConnection;
		const snapshot = connection?.getSnapshot();
		const online = connection !== null && connection !== undefined && snapshot?.state === "online";
		// Before the first `source.list` answers, offline would be a guess (the status bar says "checking…" for the
		// same reason): the vault's Inbox draws alone, and the source sections, with or without a label, follow when
		// the answer arrives (the connection's change event queues that render).
		const vaultDisplayName = this.plugin.app.vault.getName();
		if (!online && snapshot !== undefined && snapshot.checked === false) {
			return this.pairSectionPlans(
				groupInboxSections({ enabled: true, offline: false, sources: [], vaultDisplayName, units: inboxUnits }),
				groupInboxSections({ enabled: true, offline: false, sources: [], vaultDisplayName, units: dismissedUnits })
			);
		}
		let sources: TephraSource[] = online ? snapshot.sources : this.offlineSourceList(connection ?? null);
		const goneNames = new Set<string>();
		const listedUnits: Unit[] = [];

		if (online) {
			const listable = sources.filter((source) => source.name.toLowerCase() !== TEPHRA_VAULT_SOURCE_NAME && isUsableSourceName(source.name) && source.status !== "missing");
			const answers = await Promise.all(listable.map((source) => this.listSourceEntries(connection, source.name, source.remote !== undefined)));
			if (!isCurrent()) return null;
			answers.forEach((parsed, i) => {
				const name = listable[i].name;
				if (!parsed) {
					listedUnits.push(...(connection.getRememberedUnits?.(name) ?? []));
					return;
				}
				// PR-13: a remote source whose remote can't be reached answers `offline: true` from its index; nothing is
				// gone, so its rows stay. Only a local source's `offline` means its folder is missing.
				if (listable[i].remote) {
					this.remote.record(name, parsed.remoteEntries ?? []);
				} else if (parsed.offline) {
					goneNames.add(name);
					connection.rememberUnits?.(name, []);
					return;
				}
				const units = sourceUnitsFromEntries(name, parsed.entries);
				connection.rememberUnits?.(name, units);
				listedUnits.push(...units);
			});
			if (goneNames.size > 0) sources = sources.map((source) => (goneNames.has(source.name) ? { ...source, status: "missing" } : source));
		} else if (connection) {
			for (const source of sources) {
				if (source.name.toLowerCase() !== TEPHRA_VAULT_SOURCE_NAME && isUsableSourceName(source.name)) listedUnits.push(...(connection.getRememberedUnits?.(source.name) ?? []));
			}
		}
		// This render's resolver knows the listed units; the next render builds its own map again.
		for (const unit of listedUnits) {
			const key = unitRefKey(unitToRef(unit));
			if (!this.unitsByRefKey.has(key)) this.unitsByRefKey.set(key, unit);
		}

		// The same placed, suppressed and dismissed rules a vault unit gets.
		const visible = viewsManager.getInboxUnits(listedUnits, view.id, view.inboxMode, unitIndex);
		const dismissed = this.showDismissed ? viewsManager.getDismissedInboxUnits(listedUnits, view.id, view.inboxMode, unitIndex) : [];
		return this.pairSectionPlans(
			groupInboxSections({ enabled: true, offline: !online, sources, vaultDisplayName, units: [...visible, ...inboxUnits] }),
			groupInboxSections({ enabled: true, offline: !online, sources, vaultDisplayName, units: [...dismissed, ...dismissedUnits] })
		);
	}

	/** The visible and the dismissed grouping of one render, joined by section key into one plan per root row. */
	private pairSectionPlans(sections: InboxSection[], dismissedSections: InboxSection[]): InboxSectionPlan[] {
		const dismissedByKey = new Map(dismissedSections.map((section) => [section.key, section.units]));
		return sections.map((section) => ({ section, units: section.units, dismissed: dismissedByKey.get(section.key) ?? [] }));
	}

	/** PR-9: the source sections to draw while Tephra isn't answering: the list its last good check returned, else
	 * the names of the `Sources/<name>` links Atlas made earlier (`settings.tephraLinks`, already on disk in
	 * `data.json`) plus the promoted sources last known (`settings.tephraPromotedRoots`, seeded into memory at load). Either way they only name sections; their status is never read. */
	private offlineSourceList(connection: TephraConnection | null): TephraSource[] {
		const last = connection?.getLastSources?.();
		if (last) return last;
		// A promoted source has no `Sources/<name>` link: its name comes from the last known promoted roots (R5).
		const names = [...new Set([...Object.keys((this.plugin.settings as Partial<AtlasSettings>).tephraLinks ?? {}), ...getPromotedRoots().map((root) => root.name)])];
		return names.map((name): TephraSource => ({ name, path: "", status: "offline" }));
	}

	/** The Tephra toggle is on and this is desktop (G16). Read live; a pane built with no settings object counts as off. */
	private tephraSectionsOn(): boolean {
		return remoteSectionsOn(this.plugin);
	}

	/** One `unit.list` call for a source's top level; null when Tephra didn't answer properly. */
	private async listSourceEntries(connection: TephraConnection, name: string, remote = false): Promise<ReturnType<typeof parseUnitList>> {
		try {
			const result = await connection.call("unit.list", { source: name });
			return result.ok ? parseUnitList(result.result, remote ? name : undefined) : null;
		} catch {
			return null;
		}
	}

	/** PR-3 (G2, G3): opens the "+" modal over every vault file minus whatever's already a unit or
	 * placed somewhere, and on selection marks it "added" (terminal state — see `markAdded`) and
	 * persists immediately, matching the click-driven-action convention `promoteAndPlace` uses. */
	private openAddFileModal(sourceName: string | null = null): void {
		const { app, settings, unitIndex, viewsManager } = this.plugin;
		// PR-4 (G1): with the Tephra toggle on the vault's "+" never offers anything under `Sources/`, and a
		// source's "+" offers only what lives under its own `Sources/<name>/` (not what Tephra already lists as
		// a top-level row, and not an ignored path).
		const skipsSources = skipsSourcesFolder(settings, Platform.isMobile);
		const sourceRoot = sourceName === null ? null : vaultRootOfSource(sourceName);
		const excludeMatchers = sourceName === null ? [] : (settings.tephraExcludes?.[sourceName] ?? []).map(excludeEntryMatcher).filter((m): m is (path: string) => boolean => m !== null);
		const inScope = (path: string): boolean => {
			if (sourceRoot !== null) {
				if (!path.startsWith(`${sourceRoot}/`)) return false;
				if (!path.slice(sourceRoot.length + 1).includes("/")) return false; // a top-level entry is already a row
				return !excludeMatchers.some((matches) => matches(path));
			}
			return !(skipsSources && isInSourcesFolder(path));
		};
		// A unit `isSuppressedFromInbox` keeps out of the inbox (a link-only promotion while auto-promotion
		// is off, or one the user hid) is not on screen as an inbox row, so it must stay pickable here:
		// choosing it marks it "added", which is terminal and brings it into the inbox. Placed units are
		// still left out below via `isPlacedAnywhere`/`placed`. A suppressed unit the user dismissed for
		// the active inbox scope (global, or this view) stays out too: `getInboxUnits` still filters a
		// dismissed unit after `markAdded`, so offering it would do nothing visible. Un-dismiss it first.
		const view = viewsManager.getActiveView();
		const dismissedHere = (unit: Unit): boolean =>
			view.inboxMode === "global"
				? unitIndex.isDismissed(unitToRef(unit), "global")
				: unitIndex.isDismissed(unitToRef(unit), "view", view.id);
		const units = unitIndex.getUnits().filter((unit) => !unitIndex.isSuppressedFromInbox(unit) || dismissedHere(unit));
		// PR-1.F1: one placed-set per open, shared by the file and folder candidate lists.
		const placed = viewsManager.placedRefKeys();
		const isPlacedAnywhere = (ref: UnitRef): boolean => placed.has(unitRefKey(ref));
		const interfaceNotePathFor = (folderPath: string): string | null => {
			const folder = app.vault.getAbstractFileByPath(folderPath);
			if (!(folder instanceof TFolder)) return null;
			return findInterfaceNote(app, folder, settings)?.path ?? null;
		};
		const candidates: (TFile | TFolder)[] = [
			...candidateFilesForAdd(
				app.vault.getFiles().filter((file) => inScope(file.path)),
				units,
				isPlacedAnywhere,
				(ref) => unitIndex.isDismissed(ref, "global"),
				interfaceNotePathFor
			),
			...candidateFoldersForAdd(app.vault.getAllLoadedFiles().filter((entry) => inScope(entry.path)), units, placed, settings),
		];
		new AddFileSuggestModal(app, candidates, (item) => {
			const ref: UnitRef = item instanceof TFolder ? { kind: "folder", path: item.path } : { kind: "file", path: item.path };
			unitIndex.markAdded(ref);
			void this.plugin.flushSave();
			void this.render();
		}).open();
	}

	private renderInboxRow(container: HTMLElement, ref: UnitRef, info: RowInfo, view: View, hidden = false, sectionKey: string | null = null): HTMLElement {
		// PR-1.F2 (G10): only an "added" item that has gone missing gets the greyed row. A missing row that
		// is not "added" (promoted, link-derived) keeps today's inbox behaviour.
		const missingAdded = info.missing && this.plugin.unitIndex.isAdded(ref);
		const row = container.createDiv({ cls: "atlas-row atlas-row-unit" });
		const key = unitRefKey(ref);
		if (missingAdded) row.addClass("atlas-missing");
		row.dataset.refKey = key;
		row.dataset.selectKey = key;
		row.toggleClass("is-selected", this.selectedInboxRefKeys.has(key));
		// PR-13: a remote row that isn't in the vault (not downloaded) has nothing to drag into a view, file or folder
		// alike (PR-4: a folder is promoted from its right-click menu, never by a drag).
		const remote = info.remote ?? null;
		const undragged = missingAdded || (remote !== null && this.plugin.app.vault.getAbstractFileByPath(ref.path) === null);
		row.setAttr("draggable", undragged ? "false" : "true");
		const iconEl = row.createDiv({ cls: "atlas-icon" });
		setIcon(iconEl, info.icon);
		row.createSpan({ cls: "atlas-row-text", text: info.text });
		if (remote !== null) this.remote.drawRowLabels(row, remote);
		if (info.promoted) row.createSpan({ cls: "atlas-badge", text: "promoted" });
		if (info.added) row.createSpan({ cls: "atlas-badge", text: "added" });
		// PR-5 (G8): independent of the promoted/added spans above — a unit can carry both at once
		// without either clobbering the other, since each is just its own sibling span.
		if (hidden) row.createSpan({ cls: "atlas-badge", text: "hidden" });
		if (info.secondary) row.createSpan({ cls: "atlas-row-secondary", text: info.secondary });
		if (missingAdded) {
			// PR-1.F2 (G10): same greyed "(missing)" row and Remove button as the bucket; never auto-removed.
			row.createSpan({ cls: "atlas-row-secondary", text: "(missing)" });
			const removeBtn = row.createDiv({ cls: "atlas-row-action" });
			setIcon(removeBtn, "x");
			setTooltip(removeBtn, "Remove from inbox");
			removeBtn.addEventListener("click", (evt) => {
				evt.stopPropagation();
				this.removeMissingAddedRow(ref);
			});
		}
		// PR 9 (issue 2): modules never expand inline anymore, in the inbox or the bucket — the icon
		// opens the Module Contents modal instead (see `wireModuleRow`). A missing added row is never wired.
		if (ref.kind === "folder" && !missingAdded) this.wireModuleRow(row, iconEl, ref.path);

		this.setPlacementTooltip(row, ref);
		row.addEventListener("click", (evt) => {
			// Looked up at click time: the rows are drawn from a window and outlive nothing but their section.
			const order = sectionKey === null ? this.inboxSelectOrder : (this.sourceSelectOrders.get(sectionKey) ?? []);
			const consumed = this.handleSelectionClick(evt, key, "inbox", order);
			if (!consumed && !missingAdded) void this.openRef(ref);
		});
		// Middle-click is stricter than plain click: any missing inbox row does nothing, not just a missing added one.
		wireMiddleClickOpen(row, { ref, missing: info.missing, outsideManaged: false }, () => remote !== null || refTargetExists(this.plugin.app, this.plugin.settings, ref), (r, newTab) => void this.openRef(r, newTab));
		row.addEventListener("dragstart", () => {
			this.dragPayload = this.buildInboxDragPayload(ref);
			this.inboxDragRowEl = row;
		});
		row.tabIndex = 0;
		row.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			// PR-1.F2 (G10): a missing added row offers only Remove, never Open/Create note/Place (its target is gone).
			if (missingAdded) return;
			this.showInboxUnitMenu(evt, ref, view);
		});
		return row;
	}

	/** PR-1.F2 (G10): Remove on an inbox "(missing)" row. Takes the item out of `addedItems`, drops it from
	 * the selection so no ghost row is left behind, saves immediately, and re-renders. Nothing else changes. */
	private removeMissingAddedRow(ref: UnitRef): void {
		this.plugin.unitIndex.removeAdded(ref);
		this.selectedInboxRefKeys.delete(unitRefKey(ref));
		void this.plugin.flushSave();
		void this.render();
	}

	/** F11: renders only the rows within the visible part of a fixed-height, absolutely-positioned
	 * window, with a full-height spacer so the scroll body's length reflects the true list length.
	 * PR-1.S1: the inbox no longer has its own scroll viewport; it virtualises against the one scroll
	 * body the bucket and inbox share. Redraws are rAF-throttled and only rebuild the rows when the
	 * window's `[start, end)` actually changes, so scrolling doesn't re-render the whole view.
	 * Atlas-28 (G8): `rows` is the whole Inbox list, source rows and an unfolded source's unit rows alike, each
	 * `INBOX_ROW_HEIGHT` tall, so one window maths covers all of it. */
	private renderVirtualizedInboxRows(listEl: HTMLElement, rows: InboxListRow[], view: View, scrollBody: HTMLElement, restoreScrollTop: number): void {
		const spacer = listEl.createDiv({ cls: "atlas-inbox-spacer" });
		spacer.style.height = `${rows.length * INBOX_ROW_HEIGHT}px`;
		// Has to be set before the first `drawWindow()` below: the window is decided from the body's
		// scrollTop, so restoring it later would draw the wrong rows first. The spacer above already
		// gives the body its full scroll length, so the value isn't clamped here.
		scrollBody.scrollTop = restoreScrollTop;

		let frameQueued = false;
		let drawnStart = -1;
		let drawnEnd = -1;
		const scheduleDraw = () => {
			if (frameQueued) return;
			frameQueued = true;
			window.requestAnimationFrame(drawWindow);
		};
		const drawWindow = () => {
			frameQueued = false;
			// Stale callbacks from an earlier render (or after close) must not touch the current DOM.
			if (!spacer.isConnected || (this.inboxRedraw !== scheduleDraw && this.stagedInboxRedraw !== scheduleDraw)) return;
			const listOffset = spacer.getBoundingClientRect().top - scrollBody.getBoundingClientRect().top + scrollBody.scrollTop;
			const { start, end } = computeInboxWindow(scrollBody.scrollTop, listOffset, scrollBody.clientHeight, INBOX_ROW_HEIGHT, INBOX_OVERSCAN, rows.length);
			if (start === drawnStart && end === drawnEnd) return;
			drawnStart = start;
			drawnEnd = end;

			// The row being dragged is kept in the DOM even when it scrolls out of the window (hidden),
			// so the browser's drag source survives. Everything else is rebuilt for the new window.
			// A window drawn into a staged pane (not yet on screen) never touches the live dragged row.
			const dragged = this.inboxRedraw === scheduleDraw ? this.inboxDragRowEl : null;
			// A row's module-icon dwell timer dies with its element, and `dragleave` never fires for a
			// removed node, so cancel any pending dwell before the rows it belongs to are swapped out.
			// PR-1.S1 R3: only when the dwell actually belongs to a row in this spacer (and isn't the
			// kept-alive dragged row) — a dwell on a bucket module icon stays valid, since the bucket
			// isn't touched here, and cancelling it anyway during an inbox-row drag with edge
			// auto-scroll could drop a dwell the user is legitimately still hovering.
			if (this.activeDwellRow && this.activeDwellRow !== dragged && spacer.contains(this.activeDwellRow)) {
				this.cancelActiveDwell?.();
			}
			for (const child of Array.from(spacer.children)) {
				if (child !== dragged) child.remove();
			}
			let draggedInWindow = false;
			for (let i = start; i < end; i++) {
				const entry = rows[i];
				if (entry.kind === "source") {
					const sourceRow = this.renderInboxSourceRow(spacer, entry);
					sourceRow.addClass("atlas-row-virtual");
					sourceRow.style.top = `${i * INBOX_ROW_HEIGHT}px`;
					continue;
				}
				const { ref, info, hidden } = entry;
				if (dragged && dragged.dataset.refKey === unitRefKey(ref)) {
					draggedInWindow = true;
					dragged.style.top = `${i * INBOX_ROW_HEIGHT}px`;
					dragged.setCssStyles({ display: "" });
					continue;
				}
				const row = this.renderInboxRow(spacer, ref, info, view, hidden, entry.sectionKey);
				row.addClass("atlas-row-virtual");
				if (entry.child) row.addClass("atlas-row-inbox-child");
				row.style.top = `${i * INBOX_ROW_HEIGHT}px`;
			}
			if (dragged && !draggedInWindow) dragged.setCssStyles({ display: "none" });
			// PR-1.F2 (G2/E6): a row this window just drew carries the open-note highlight from its
			// first paint, no separate unhighlighted frame — `updateActiveHighlight` itself reads the
			// setting and the open file fresh each call, so this also clears/applies correctly if the
			// setting changed since the last full render, with no extra render pass needed.
			this.updateActiveHighlight(spacer.closest<HTMLElement>(".atlas-explorer") ?? undefined);
		};

		// Lives in `stagedInboxRedraw` until the pane it draws into goes on screen (`renderNow` moves it).
		this.stagedInboxRedraw = scheduleDraw;
		this.stagedInboxDrawNow = drawWindow;
		drawWindow();
		scrollBody.addEventListener("scroll", scheduleDraw);
	}

	/** Atlas-28 (G6, E6): the Lucide icon of a source's root row: `vault` for the Obsidian vault, `github` / `cloud`
	 * for a GitHub / Google Drive source, `folder-symlink` for a promoted folder, `folder` for any other source. A
	 * remote source is known by what `source.list` last said (kept while Tephra is offline), so it keeps its icon then. */
	private sourceRowIcon(section: InboxSection, roots: readonly SourceRootInfo[]): string {
		if (section.kind === "vault" || section.name === null) return "vault";
		const remote = section.remote ?? this.remote.remoteInfo(section.name);
		if (remote) return remote.kind === "github" ? "github" : "cloud";
		return canReturnToParent(section.name, roots) ? "folder-symlink" : "folder";
	}

	/** Atlas-28 (G6, E1, E2): whether "Add file from <source>…" (the row's hover "+" and its menu item) can be used, and
	 * the reason it can't. The vault always can. A `(missing)` source has no folder to add from. Any other source needs
	 * Tephra answering, since its scope is what Tephra lists: offline it is disabled, never queued. */
	private sourceAddFileState(section: InboxSection): { disabled: false } | { disabled: true; tooltip: string } {
		if (section.kind === "vault") return { disabled: false };
		if (section.missing) return { disabled: true, tooltip: SOURCE_MISSING_TOOLTIP };
		if (section.offline || !tephraOnlineOf(this.plugin)) return { disabled: true, tooltip: TEPHRA_OFFLINE_TOOLTIP };
		return { disabled: false };
	}

	/** Atlas-28 (G4, G6, G8): a root source row of the Inbox: chevron, icon, name, count, the missing / offline /
	 * remote markers the source's header used to carry, and a hover "+". A click, or Enter or Space on it, folds or
	 * unfolds one layer of its units; the state is the persisted `expandedInboxSources`, read again at each toggle so a
	 * quick run of clicks alternates deterministically. While a filter is on the click flips the filter session's
	 * override instead and nothing is persisted (G7). Folding drops the source's units from the selection (G8).
	 * It is never draggable (F3). Its right-click menu is
	 * `showInboxSourceMenu`. On a narrow row the name is what gives way (`.atlas-row-inbox-source` in styles.css): the
	 * count, markers and "+" stay in view. */
	private renderInboxSourceRow(container: HTMLElement, entry: Extract<InboxListRow, { kind: "source" }>): HTMLElement {
		const { section, expanded, count, icon } = entry;
		const row = container.createDiv({ cls: "atlas-row atlas-row-inbox-source" });
		row.dataset.sourceKey = section.key;
		row.setAttr("draggable", "false");
		row.setAttr("aria-expanded", expanded ? "true" : "false");
		row.tabIndex = 0;
		const chevron = row.createDiv({ cls: "atlas-chevron" });
		setIcon(chevron, expanded ? "chevron-down" : "chevron-right");
		const iconEl = row.createDiv({ cls: "atlas-source-icon" });
		iconEl.dataset.icon = icon; // Obsidian's `setIcon` leaves no readable name on the element; this does
		setIcon(iconEl, icon);
		row.createSpan({ cls: "atlas-row-text", text: section.displayName });
		row.createSpan({ cls: "atlas-badge atlas-count-badge", text: String(count) });
		if (section.missing) {
			// E5: Tephra reports the source's folder gone. Told apart from Tephra being unreachable (`offline`, below).
			row.addClass("is-missing");
			row.createSpan({ cls: "atlas-section-missing", text: "(missing)" });
		} else if (section.offline) {
			// PR-9 (G13/E1): Tephra isn't answering. The rows below are the last list; going offline is not a delete.
			row.addClass("is-tephra-offline");
			row.createSpan({ cls: "atlas-section-offline", text: "(Tephra offline)" });
		}
		// PR-13 (G14): a GitHub or Drive source's counts and status, from the last `source.list`; none while offline.
		remoteOf(this.plugin).drawHeader(row, section);

		// The hover "+": Add file from this source. A click on it, enabled or not, is its own: it never folds the row.
		const addState = this.sourceAddFileState(section);
		const addBtn = row.createDiv({ cls: "atlas-source-add-btn" });
		setIcon(addBtn, "plus");
		addBtn.setAttr("role", "button");
		addBtn.tabIndex = 0;
		addBtn.setAttr("aria-disabled", addState.disabled ? "true" : "false");
		addBtn.toggleClass("is-disabled", addState.disabled);
		attachElementTooltip(addBtn, addState.disabled ? addState.tooltip : `Add file from ${section.displayName}…`);
		const addFile = (): void => {
			if (!addState.disabled) this.openAddFileModal(section.name);
		};
		addBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			addFile();
		});
		addBtn.addEventListener("keydown", (evt) => {
			if (evt.key !== "Enter" && evt.key !== " ") return;
			evt.preventDefault();
			evt.stopPropagation(); // not the row's own fold key handler
			addFile();
		});

		const toggle = () => {
			// G7 (E5): with a filter on, a click only flips this source's override for the filter session (every source
			// that shows starts unfolded); the persisted fold state is neither read nor written then.
			this.syncFilterFoldSession();
			const filtering = !!this.filterText.trim();
			const wasExpanded = filtering ? (this.filterFoldOverrides.get(section.foldKey) ?? true) : this.plugin.isInboxSourceExpanded(section.foldKey);
			// G8: folding hides the source's units, so they leave the selection (and the shift-click anchor) with it.
			if (wasExpanded) this.dropFoldedSourceSelection(section);
			if (filtering) this.filterFoldOverrides.set(section.foldKey, !wasExpanded);
			else this.plugin.setInboxSourceExpanded(section.foldKey, !wasExpanded);
			withRenderCause("click", () => void this.render());
		};
		row.addEventListener("click", toggle);
		row.addEventListener("keydown", (evt) => {
			if (evt.key !== "Enter" && evt.key !== " ") return;
			evt.preventDefault();
			toggle();
		});
		row.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			this.showInboxSourceMenu(evt, section);
		});
		return row;
	}

	/** F3: promotes and places a module's internal file/folder — called from the Module Contents
	 * modal's "Promote and place in view…" context menu item (`promoteAndPlaceFlow`). Used to also be
	 * reachable by dragging an internal out of an inline-expanded tree; PR 9 (issue 2) replaced that
	 * inline expansion with the modal, and a modal backdrop makes dragging out into the now-hidden
	 * bucket impractical, so this is click-driven only now. */
	private promoteAndPlace(path: string, isFolder: boolean, view: View, parentId: string | null): void {
		const ref: UnitRef = isFolder ? { kind: "folder", path } : { kind: "file", path };
		this.plugin.unitIndex.addManualPromotion(ref);
		void this.plugin.saveManualPromotions();
		this.plugin.viewsManager.placeUnit(view.id, ref, parentId);
	}

	// --- drag and drop -----------------------------------------------------------------------------

	/** PR-3 (G1): row drop zones additionally split into an edge ("before"/"after", a sibling
	 * insert among the target's own siblings) on top of the pre-existing "nest" (append as the
	 * target's own last child) — `hasBottomZone` is false for a row that's expanded and already
	 * showing its own children immediately underneath it (Q7, see `resolveDropZone`'s own doc
	 * comment in `drop-zones.ts`). The bucket root and the inbox area never pass a third argument
	 * and never get edge zones — dropping on empty space there is still a plain append, unchanged
	 * from before this PR. */
	private makeDropZone(el: HTMLElement, target: DropTarget, hasBottomZone = true): void {
		if (target.kind !== "node") {
			// Bucket root / inbox area: unchanged pre-PR-3 behaviour, no edge zones.
			el.addEventListener("dragover", (evt) => {
				if (dragCarriesNothing(this.dragPayload)) return;
				evt.preventDefault();
				el.addClass("atlas-drop-target");
			});
			el.addEventListener("dragleave", () => el.removeClass("atlas-drop-target"));
			el.addEventListener("drop", (evt) => {
				evt.preventDefault();
				evt.stopPropagation();
				el.removeClass("atlas-drop-target");
				this.handleDrop(target, "nest");
			});
			return;
		}

		let zone: DropZone = "nest";
		el.addEventListener("dragover", (evt) => {
			if (dragCarriesNothing(this.dragPayload)) return;
			evt.preventDefault();
			// E2: a target inside the dragged node's own subtree can never accept an edge drop (its
			// own parent is itself inside that subtree, so `moveNode`'s cycle guard would refuse it
			// anyway) — fall back to the plain, pre-PR-3 nest highlight rather than show a line that
			// promises a move the drop will silently refuse. A target that is itself in the batch is
			// not covered here (PR-3 R2): it takes the normal edge/nest path below.
			if (this.isCycleDrop(target.viewId, target.nodeId)) {
				zone = "nest";
				this.clearDropIndicator();
				this.clearSortedDropOutline();
				// PR-6: a read-only hierarchy shows no highlight even here; the drop is refused with its Notice.
				el.toggleClass("atlas-drop-target", !(target.kind === "node" && readOnlyDropTarget(this.plugin.viewsManager, target.viewId, target.nodeId, zone)));
				return;
			}
			const rect = el.getBoundingClientRect();
			zone = resolveDropZone(evt.clientY - rect.top, rect.height, hasBottomZone);
			// PR-6 (G9): a nest or edge drop into Disk or a sourced hierarchy is refused when it lands (`handleDrop`).
			// `dragover` stays cancelled so the drop event arrives, but nothing is highlighted, no line is drawn.
			if (target.kind === "node" && readOnlyDropTarget(this.plugin.viewsManager, target.viewId, target.nodeId, zone)) {
				this.clearDropIndicator();
				el.removeClass("atlas-drop-target");
				this.clearSortedDropOutline();
				return;
			}
			// PR-4 (G4/G5/G22): a plain edge-vs-nest zone no longer decides line-vs-nest on its own —
			// `assessDrop` additionally weighs the target list's own effective sort and whether the
			// drag is one of that list's own existing children (G4, refuse) or from elsewhere (G5,
			// sorted-insert outline instead of a line).
			const assessment = this.assessDrop(target, zone, this.dragPayload);
			const decision: DropDecision = assessment?.decision ?? (zone === "nest" ? "nest" : "reorder");
			this.clearDropIndicator();
			el.removeClass("atlas-drop-target");
			this.clearSortedDropOutline();
			if (decision === "nest") {
				el.addClass("atlas-drop-target");
			} else if (decision === "reorder") {
				this.showDropIndicator(el, zone as "before" | "after");
			} else if (decision === "sorted-insert") {
				this.showSortedDropOutline(el);
			}
			// "refuse": no line, no outline, no nest highlight — `handleDrop` shows the Notice.
		});
		el.addEventListener("dragleave", () => {
			el.removeClass("atlas-drop-target");
			this.clearDropIndicator();
			this.clearSortedDropOutline();
		});
		el.addEventListener("drop", (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			el.removeClass("atlas-drop-target");
			this.clearDropIndicator();
			this.clearSortedDropOutline();
			this.handleDrop(target, zone);
		});
	}

	/** PR-3 (G1): shows (creating once, then only ever repositioning) the single shared
	 * drop-indicator line as `row`'s previous or next sibling, matching `row`'s own left
	 * indentation so it lines up with the row's own text rather than the container's edge. */
	private showDropIndicator(row: HTMLElement, zone: "before" | "after"): void {
		const parent = row.parentElement;
		if (!parent) return;
		if (!this.dropIndicatorEl) {
			this.dropIndicatorEl = document.createElement("div");
			this.dropIndicatorEl.className = "atlas-drop-indicator";
		}
		this.dropIndicatorEl.style.marginLeft = row.style.paddingLeft || "";
		if (zone === "before") parent.insertBefore(this.dropIndicatorEl, row);
		else parent.insertBefore(this.dropIndicatorEl, row.nextSibling);
	}

	private clearDropIndicator(): void {
		this.dropIndicatorEl?.remove();
		this.dropIndicatorEl = null;
	}

	/** PR-3 (E2): true when `nodeId` sits strictly inside the subtree of a node in the currently-dragged
	 * payload — i.e. dropping on `nodeId` (or any edge of it) would require reparenting a node into its
	 * own descendant, which `moveNode`'s own cycle guard already refuses unconditionally. Used only to
	 * decide the *visual* feedback during `dragover`; the actual refusal happens in `moveNode`
	 * regardless of whether this check runs at all.
	 *
	 * PR-3 R2: a target that is itself one of the dragged nodes is *not* a cycle for edge purposes.
	 * It is part of the batch: an edge drop lands the whole batch together at the slot beside it, in
	 * drag order, and the target's own move is the usual no-op (E1) or a harmless reorder. Only the
	 * nest zone onto the dragged row itself is refused, by `moveNode`'s cycle guard. */
	private isCycleDrop(viewId: string, nodeId: string): boolean {
		const payload = this.dragPayload;
		if (!payload || payload.kind !== "node" || payload.viewId !== viewId) return false;
		const view = this.plugin.viewsManager.getView(viewId);
		if (!view) return false;
		return payload.nodeIds.some((draggedId) => {
			if (draggedId === nodeId) return false;
			const dragged = this.findNodeAnywhere(view.root, draggedId);
			return !!dragged && this.nodeContainsDescendant(dragged.node, nodeId);
		});
	}

	/** PR 12: dropping onto a row's own "nest" zone means "nest as a child of this row"
	 * (meta-nesting, organizational only) — every node type can be a parent now, not just meta
	 * folders (Q3/Q11, grilled with Dan directly). The one exception, the real disk-move "add to
	 * module" gesture, no longer lives here at all — it moved to the module icon's own drop zone in
	 * `wireModuleRow`, which handles it and calls `stopPropagation()` before a drop event would
	 * ever reach this row-level handler.
	 *
	 * PR-3 (G1/G2): a row's edge zones ("before"/"after") instead insert the drag as a *sibling* of
	 * the target, at the target's own position (or one past it) among the target's own parent's
	 * children — reordering no longer needs un-nesting to the bucket root or a meta folder first,
	 * the limitation PR 12's own doc comment used to call out here. The bucket root and inbox area
	 * never carry an edge zone (`zone` is always `"nest"` there, from `makeDropZone`'s non-node
	 * branch), so they still always append, unchanged.
	 *
	 * Also fixes a real, pre-existing bug found while rewriting this for PR 12: for a `payload.kind
	 * === "node"` drag (an *existing* tree node being reparented, not a fresh ref from the inbox),
	 * this used to route through `placeUnit` — which only makes sense for a unit ref and, worse,
	 * builds a *brand-new* node object with `children: []`, discarding whatever the dragged node's
	 * real children/collapsed state was. Harmless before PR 12 (units never had children to lose,
	 * and `placeUnit`'s `findUnitNode` lookup never matched a dragged *meta* folder's ref at all, so
	 * meta drags silently no-op'd instead of actually moving). PR 12 makes both halves of this live:
	 * units can now genuinely have children to lose, and meta-nesting makes "drag one row onto
	 * another" universal. `moveNode` is the correct operation for an existing node changing parent
	 * either way — it reparents the real node object in place instead of replacing it. */
	private handleDrop(target: DropTarget, zone: DropZone = "nest"): void {
		// Render log: the whole drop runs under the `drop` cause, mutations included. Every
		// `moveNode`/`placeUnit`/`unplaceNode` saves and notifies listeners inline, which queues the
		// render, so naming the cause only around the trailing `queueRender()` would be too late.
		withRenderCause("drop", () => {
			const dragged = this.dragPayload;
			this.dragPayload = null;
			if (!dragged) return;

			// PR-6 (G9/E9): nothing is dropped into a shown Disk or sourced hierarchy: not onto the row that shows one
			// (nest), not beside a row inside one (an edge drop). Whatever was dragged (a unit, a multi-select, a Folder,
			// a node of another view, an inbox row or a Module contents item) stays where it was; the Notice names the
			// hierarchy. No save, no render, no vault call.
			const readOnly = target.kind === "node" ? readOnlyDropTarget(this.plugin.viewsManager, target.viewId, target.nodeId, zone) : null;
			if (readOnly) {
				refuseReadOnlyDrop(readOnly);
				return;
			}

			// PR-2 (G2): an item dragged out of Module Contents. On the Inbox it becomes an "added" unit (the
			// same terminal state as the "+" button); anywhere in the view it is promoted and placed exactly
			// like "Promote and place in view…", so it takes the inbox-payload placement path below.
			const moduleRef = dragged.kind === "module-item" ? dragged.ref : null;
			if (moduleRef && target.kind === "inbox-area") {
				this.addModuleItemToInbox(moduleRef);
				void this.plugin.flushSave();
				this.moduleDragCommitted = true;
				this.queueRender();
				return;
			}
			const payload: Exclude<DragPayload, { kind: "module-item" }> =
				dragged.kind === "module-item" ? { kind: "inbox", refs: [dragged.ref] } : dragged;

			if (target.kind === "inbox-area") {
				// Only a unit has a disk/ref identity to "return to the inbox" — a meta folder dropped
				// here is simply not a meaningful gesture, so it's a no-op rather than acting on a
				// fabricated ref for that one, not the whole drag.
				if (payload.kind === "node") {
					const draggedView = this.plugin.viewsManager.getView(payload.viewId);
					if (draggedView) {
						// PR 13: each dragged instance is removed by its own id, not every duplicate of the same unit.
						// PR-1 (G15b): a sourced unit in the drag asks once, through the shared removal path.
						const units = payload.nodeIds
							.map((nodeId) => this.findNodeAnywhere(draggedView.root, nodeId)?.node)
							.filter((node): node is ViewNode => node?.type === "unit");
						// A sourced unit asks first, so the removal can run later from the confirm modal,
						// outside this call's cause: hand the cause down.
						this.removeUnitsFromView(
							payload.viewId,
							units,
							() => {
								this.selectedBucketNodeIds.clear();
								this.queueRender();
							},
							"drop"
						);
						return;
					}
				}
				this.selectedBucketNodeIds.clear();
				this.queueRender();
				return;
			}

			const viewId = target.viewId;
			let parentId: string | null = null;
			let position: number | undefined; // undefined => append (nest, bucket-root, inbox-area)

			if (target.kind === "node") {
				const view = this.plugin.viewsManager.getView(viewId);
				if (view && zone !== "nest") {
					// G1/G2: an edge drop never nests into the target — it lands as a sibling in the
					// target's own parent (the bucket root, if the target is top-level), at the slot the
					// indicator line showed: right before the target ("before") or right after it ("after").
					//
					// PR-4 (G4/E13): but only once the target's own parent list's effective sort agrees —
					// `assessDrop` re-derives the same decision `makeDropZone`'s dragover handler showed,
					// from the live `payload` (not the batch-representative visual shortcut) so a sorted
					// list's own child is refused outright here too, whole-batch, with the Notice.
					const assessment = this.assessDrop(target, zone, payload);
					if (!assessment) return; // target vanished mid-drag — nothing left to drop onto.
					if (assessment.decision === "refuse") {
						if (assessment.effectiveSort) void this.showSortedDropRefusedNotice(view, assessment.parentId, assessment.effectiveSort);
						return;
					}
					parentId = assessment.parentId;
					position = zone === "after" ? assessment.index + 1 : assessment.index;
				} else {
					const found = view && this.findNodeAnywhere(view.root, target.nodeId);
					if (found) parentId = found.node.id;
				}
			}

			if (payload.kind === "node") {
				const view = this.plugin.viewsManager.getView(viewId);
				if (!view) return;
				// PR 20: a node already nested under *another* node in this same drag batch travels along
				// with that ancestor's own move automatically — moving it again separately right after
				// would yank it back out into a sibling of its own ancestor, flattening a relationship the
				// user very likely meant to keep by dragging them together in the first place.
				const toMove = payload.nodeIds.filter((id) => {
					const found = this.findNodeAnywhere(view.root, id);
					if (!found) return false;
					// PR-6 (G9): a row of a sourced hierarchy never leaves it, whatever built this payload.
					if (isSourceManagedNodeId(this.plugin.viewsManager, payload.viewId, id)) return false;
					return !payload.nodeIds.some((otherId) => {
						if (otherId === id) return false;
						const other = this.findNodeAnywhere(view.root, otherId);
						return !!other && this.nodeContainsDescendant(other.node, id);
					});
				});
				// An existing tree node (meta or unit) is being reparented/reordered — `moveNode` operates
				// on it directly by id, in place, so its own children/collapsed state travels with it.
				// PR-3 (G3): for an edge drop, `index` starts at the computed sibling position instead of
				// always the end, so the whole selection lands together at the destination in the same
				// relative order it was dragged in.
				//
				// R1 fix: the next slot is derived from where the *previous* row actually landed, not
				// from a flat `index++`. `moveNode`'s `index` param is read against the pre-removal array
				// (see its own doc comment) and adjusted for a same-parent downward move — so once any
				// moved row came from above the drop point in the same parent, a naive running counter
				// drifts one slot too high for every row after it (and mis-handles E1 no-ops the same
				// way). Re-reading each node's real post-move position with `findNodeParent` and chaining
				// the next index off *that* keeps the batch landing correctly regardless of which parent
				// each row started in, or whether a given move turned out to be a no-op.
				let index = position ?? (parentId ? (this.findNodeAnywhere(view.root, parentId)?.node ? childrenOf(this.findNodeAnywhere(view.root, parentId)!.node).length : 0) : view.root.length);
				for (const nodeId of toMove) {
					if (this.plugin.viewsManager.moveNode(viewId, nodeId, parentId, index)) {
						const landed = this.findNodeParent(view.root, nodeId, null);
						index = landed ? landed.index + 1 : index + 1;
					}
				}
				this.selectedBucketNodeIds.clear();
				this.queueRender();
				return;
			}

			// payload.kind === "inbox": fresh unit refs, not yet placed anywhere in this view.
			if (moduleRef) {
				// A refused edge drop returned above, so reaching here means the item really is placed.
				this.plugin.unitIndex.addManualPromotion(moduleRef);
				void this.plugin.saveManualPromotions();
				this.moduleDragCommitted = true;
			}
			// PR-3 (G1): an edge drop places the batch starting at `position`, in drag order; a nest/
			// append drop (`position` undefined) keeps the pre-PR-3 behaviour of always appending.
			if (position === undefined) {
				for (const ref of payload.refs) this.plugin.viewsManager.placeUnit(viewId, ref, parentId);
			} else {
				let pos = position;
				for (const ref of payload.refs) {
					this.plugin.viewsManager.placeUnit(viewId, ref, parentId, pos);
					pos++;
				}
			}
			this.selectedInboxRefKeys.clear();
			this.queueRender();
		});
	}

	private nodeContainsDescendant(node: ViewNode, targetId: string): boolean {
		for (const child of childrenOf(node)) {
			if (child.id === targetId || this.nodeContainsDescendant(child, targetId)) return true;
		}
		return false;
	}

	/** PR-3 (G1/G2): like `findNodeAnywhere`, but returns the target's own parent id and its
	 * current index among that parent's children, instead of the node itself — what an edge drop
	 * needs to compute a sibling-insert position. `null` only when `targetId` isn't found at all
	 * (e.g. the target vanished mid-drag). */
	private findNodeParent(nodes: ViewNode[], targetId: string, parentId: string | null): { parentId: string | null; index: number } | null {
		const index = nodes.findIndex((n) => n.id === targetId);
		if (index !== -1) return { parentId, index };
		for (const node of nodes) {
			const found = this.findNodeParent(childrenOf(node), targetId, node.id);
			if (found) return found;
		}
		return null;
	}

	/** PR-4 (G4/G5/G20/G22): builds the same `ancestors` array shape `renderNodeList`'s own
	 * recursion builds for `targetId`'s children list — `[targetId's node, ...its own ancestors,
	 * ..., view]`, nearest first — by walking the *real* `ViewNode` tree (never DOM nesting), so a
	 * folder-source-hoisted row (rendered in its grandparent's list, G20) still resolves to its
	 * real parent here regardless of where its row sits on screen. `null` only when `targetId`
	 * isn't found at all (the target vanished mid-drag). */
	private ancestorChainFor(nodes: ViewNode[], targetId: string, aboveChain: StatusGovernance[]): StatusGovernance[] | null {
		for (const node of nodes) {
			if (node.id === targetId) return [node, ...aboveChain];
			const found = this.ancestorChainFor(childrenOf(node), targetId, [node, ...aboveChain]);
			if (found) return found;
		}
		return null;
	}

	/** PR-4 (G4/G5): the one effective sort a `parentId` list (or the Bucket root, for `null`)
	 * actually renders by right now — same `activeSortFor`/`findSortGovernor` combination the
	 * render pass's own status-sort activation and G13 sort indicator use (`renderNodeList`,
	 * `renderSortIndicator`), so "is this list sorted" can never disagree between what's displayed
	 * and what a drop onto it does. `null` means effectively Manual. */
	private effectiveSortForParent(view: View, parentId: string | null): EffectiveSort | null {
		const ancestors = parentId === null ? [view] : (this.ancestorChainFor(view.root, parentId, [view]) ?? [view]);
		const sm = this.plugin.statusesManager;
		const sortGovernor = sm ? sm.findSortGovernor(ancestors) : null;
		return activeSortFor(ancestors[0] ? withShownSort(ancestors[0]) : {}, sortGovernor);
	}

	/** PR-4 (G22): the drop's effective target list is an Outside-Vault source Folder's own
	 * children — its rows never carry an edge zone in the first place (G20), so this guards the
	 * (currently unreachable in practice, but spec-mandated) case of a manually-added child row
	 * still living in that list: the sort-gating added by this PR never applies there, keeping the
	 * drop "exactly as it does today" regardless of any `sortMode` configured on the folder. */
	private isOutsideSourceFolder(view: View, parentId: string | null): boolean {
		if (parentId === null) return false;
		const found = this.findNodeAnywhere(view.root, parentId);
		return !!found && folderSourceOf(found.node)?.location === "outside";
	}

	/** PR-4 (G22): true when any node in `payload` (a live drag) is currently a child of
	 * `targetParentId`'s list — a batch needs only one such row to refuse the whole drop (E13); an
	 * inbox payload (never a bucket node) is always false. */
	private batchHasInFolderRow(view: View, payload: DragPayload, targetParentId: string | null): boolean {
		if (payload.kind !== "node" || payload.viewId !== view.id) return false;
		return payload.nodeIds.some((id) => (this.findNodeParent(view.root, id, null)?.parentId ?? null) === targetParentId);
	}

	/** PR-4 (G4/G5/G20/G22): the single source of truth both `makeDropZone`'s dragover visual and
	 * `handleDrop`'s authoritative decision call — computing it in exactly one place guarantees the
	 * line/outline/highlight a drag shows always matches what dropping there actually does. `null`
	 * only when `target.nodeId` itself has vanished mid-drag (`payload` may be null, since
	 * `makeDropZone`'s dragover guards `!this.dragPayload` before ever reaching this). */
	private assessDrop(
		target: DropTarget,
		zone: DropZone,
		payload: DragPayload | null
	): { decision: DropDecision; parentId: string | null; index: number; effectiveSort: EffectiveSort | null } | null {
		if (target.kind !== "node") return null;
		const view = this.plugin.viewsManager.getView(target.viewId);
		if (!view) return null;
		const parentInfo = this.findNodeParent(view.root, target.nodeId, null);
		if (!parentInfo) return null;
		const effectiveSort = this.isOutsideSourceFolder(view, parentInfo.parentId) ? null : this.effectiveSortForParent(view, parentInfo.parentId);
		const anyInFolder = !!payload && this.batchHasInFolderRow(view, payload, parentInfo.parentId);
		const decision = resolveDropDecision(zone, anyInFolder ? parentInfo.parentId : undefined, parentInfo.parentId, effectiveSort);
		return { decision, parentId: parentInfo.parentId, index: parentInfo.index, effectiveSort };
	}

	/** PR-4 (G4): the target list's own display text for the refusal Notice — "View" for the
	 * view root, a Folder's label, or a unit's resolved display text (title/first-line/file name),
	 * same text the row itself shows. */
	private async sortedParentLabel(view: View, parentId: string | null): Promise<string> {
		if (parentId === null) return "View";
		const found = this.findNodeAnywhere(view.root, parentId);
		if (!found) return "Folder";
		const node = found.node;
		if (node.type === "meta") return node.label ?? "Folder";
		if (!node.ref) return "Folder";
		const info = await this.resolveRef(node.ref);
		return info.text;
	}

	/** PR-4 (G4/E13/E14): shows the exact "<Folder> is sorted <mode>. Set it to Manual to
	 * reorder." Notice a refused in-folder edge drop asks for. */
	private async showSortedDropRefusedNotice(view: View, parentId: string | null, effectiveSort: EffectiveSort): Promise<void> {
		const label = await this.sortedParentLabel(view, parentId);
		new Notice(sortedFolderNoticeText(label, effectiveSort.mode, effectiveSort.reverse));
	}

	/** PR-4 (G5): outlines the hovered row's own containing list — never the row itself — since
	 * the dragged item will land in that list's sorted place, not at the hovered row's position (no
	 * line is ever drawn alongside this). `el.parentElement` is always that list: `renderNode`/
	 * `renderApiItemRow`/`renderTruncationGroupHeader` all create a row as a direct child of
	 * whichever list element `renderNodeList` was handed (`listEl` at the bucket root,
	 * `childrenInner` for a nested Folder/unit) — never any other wrapper layer at the row's own
	 * depth. Same one-at-a-time convention as `showDropIndicator`/`dropIndicatorEl`.
	 *
	 * Known limitation (PR-4 R6): for a folder-source *hoisted* row (G20) that list is the
	 * grandparent's rendered list, while the drop decision and landing use the row's real hidden
	 * parent and that parent's sort. The outline can therefore highlight a list the item won't land
	 * in. The decision and the landing are right; only the highlight is approximate. */
	private showSortedDropOutline(el: HTMLElement): void {
		const list = el.parentElement;
		if (!list) return;
		if (this.sortedDropOutlineEl && this.sortedDropOutlineEl !== list) this.sortedDropOutlineEl.removeClass("atlas-sorted-drop-outline");
		list.addClass("atlas-sorted-drop-outline");
		this.sortedDropOutlineEl = list;
	}

	private clearSortedDropOutline(): void {
		this.sortedDropOutlineEl?.removeClass("atlas-sorted-drop-outline");
		this.sortedDropOutlineEl = null;
	}

	/** Files/blocks are opaque internals to a folder-unit until something links to them — dropping
	 * one directly onto the module is the one deliberate way this explorer lets you physically file
	 * something into it, since Atlas otherwise never rearranges a module's internal organization.
	 * Gated by a confirm dialog (toggleable in settings) precisely because it's the one exception.
	 * Whether the moved file shows up as a *new* addressable unit afterward is decided entirely by
	 * the existing link-graph promotion recompute (does it have a real backlink from outside the
	 * module?) — this never force-promotes it; a file with no backlinks simply becomes ordinary,
	 * invisible internals, matching the rest of the model. A file that is already placed in a view
	 * stays placed in every view, as a normal row at its new path, whether or not it is still a unit.
	 * A placed *block* is still un-placed in every view once the link graph resolves and it is no
	 * longer a unit. */
	private async handleAddToModule(ref: UnitRef, folderPath: string, skipConfirm = false): Promise<void> {
		const file = this.plugin.app.vault.getAbstractFileByPath(ref.path);
		const folder = this.plugin.app.vault.getAbstractFileByPath(folderPath);
		if (!(file instanceof TFile) || !(folder instanceof TFolder)) return;
		// PR-13 (F3): this is a real move, so a file may not leave a remote source's cache nor land in one.
		if (inRemoteCache(this.plugin, ref.path) || inRemoteCache(this.plugin, folderPath)) {
			new Notice("Atlas doesn't move files into or out of a remote source's downloads.");
			return;
		}

		const perform = async (): Promise<void> => {
			const dotIndex = file.name.lastIndexOf(".");
			const base = dotIndex > 0 ? file.name.slice(0, dotIndex) : file.name;
			const ext = dotIndex > 0 ? file.name.slice(dotIndex + 1) : null;
			const newPath = await this.uniquePath(base, ext, folderPath);
			await this.plugin.app.fileManager.renameFile(file, newPath);

			const newRef: UnitRef = ref.kind === "block" ? { kind: "block", path: newPath, subpath: ref.subpath } : { kind: "file", path: newPath };
			// A file that is already placed stays placed where it was, in every view, even if the move
			// leaves it with no backlinks and so no longer a unit (Atlas #13 reverses the earlier
			// un-place clean-up): `onVaultRename` has already rewritten each node's ref to `newPath`,
			// and a present non-unit file renders as a normal row. Nothing waits on "resolved" here.
			if (ref.kind !== "block") return;
			// A block cannot render without being a unit, so blocks keep the clean-up. Promotion
			// status only settles once Obsidian's own link graph re-resolves after the move
			// (rewritten backlink text elsewhere needs a metadataCache pass) — wait for exactly
			// that event once, then un-place the block if it turned out to have no real backlinks
			// and isn't a unit anymore, rather than leave a "missing" ghost. Cleaned up in
			// *every* view that held it (review, A11), not just the one the drag originated in — the
			// file moved on disk for the whole vault, not "within" whichever view was on screen, so
			// losing unit status is a vault-wide fact the same way `onVaultRename`'s own ref-rewriting
			// already treats path changes as cross-view, not scoped to one view's context.
			const offRef = this.plugin.app.metadataCache.on("resolved", () => {
				this.plugin.app.metadataCache.offref(offRef);
				const stillAUnit = this.plugin.unitIndex.getUnits().some((u) => unitRefKey(unitToRef(u)) === unitRefKey(newRef));
				if (!stillAUnit) {
					// The removal rule can drop whole subtrees with the block's row, so clear the device-local
					// source state (headers, Outside-Vault path) of every sourced row that really left a view.
					for (const v of this.plugin.viewsManager.getViews()) {
						for (const id of this.plugin.viewsManager.unplaceUnit(v.id, newRef)) this.plugin.forgetDeviceLocalSourceState(id);
					}
				}
			});
		};

		// PR 9 (issue 2, point 5): dropping into a specific nested location via the Module Contents
		// modal (opened by holding a drag over the module rather than releasing it) skips the confirm
		// dialog outright, regardless of the setting — the deliberate hold-to-open gesture and picking
		// an exact destination inside the modal already *is* the confirmation. The setting only ever
		// gated the plain direct-drop path.
		if (skipConfirm) {
			await perform();
		} else if (this.plugin.settings.confirmAddToModule) {
			new ConfirmModal(
				this.plugin.app,
				`Add "${file.basename}" to "${folder.name}"? This moves the file on disk into that folder — Atlas doesn't otherwise touch a module's internal organization.`,
				"Add",
				() => void perform()
			).open();
		} else {
			await perform();
		}
	}

	private refOfNode(viewId: string, nodeId: string): UnitRef {
		const view = this.plugin.viewsManager.getView(viewId);
		const found = view && this.findNodeAnywhere(view.root, nodeId);
		return found?.node.ref ?? { kind: "file", path: "" };
	}

	/** PR 20: the module-icon drop zone (`wireModuleRow`, below) is a real disk move — deliberately
	 * restricted to a single-item drag. Dragging a multi-select onto a module icon to bulk-file
	 * several things into it at once is a materially riskier gesture (several renames at once instead
	 * of one named, confirmable one) than anything asked for here, so it's a no-op rather than an
	 * unreviewed bulk-move feature — the row-level drop zone underneath still handles a multi-item
	 * drag the normal way (organizational meta-nesting, never a disk move) once this returns `null`. */
	private singleDragRef(payload: DragPayload): UnitRef | null {
		if (payload.kind === "module-item") return null; // PR-2: never a disk move
		if (payload.kind === "inbox") return payload.refs.length === 1 ? payload.refs[0] : null;
		return payload.nodeIds.length === 1 ? this.refOfNode(payload.viewId, payload.nodeIds[0]) : null;
	}

	private findNodeAnywhere(nodes: ViewNode[], nodeId: string): { node: ViewNode } | null {
		for (const node of nodes) {
			if (node.id === nodeId) return { node };
			const found = this.findNodeAnywhere(childrenOf(node), nodeId);
			if (found) return found;
		}
		return null;
	}

	// --- context menus -----------------------------------------------------------------------------

	private showUnitMenu(evt: MouseEvent, ref: UnitRef, view: View, node: ViewNode, displayName: string, ancestors: StatusGovernance[] = [], outsideManaged = false): void {
		const menu = new Menu();
		// PR-5 (R6 fix): `openRef`/`revealInNativeExplorer` only ever look up vault paths, so for an
		// Outside-Vault-managed row (whose `ref.path` is root-relative to its external source, not a
		// vault path) both silently do nothing. Hidden here rather than left to no-op.
		if (!outsideManaged) {
			menu.addItem((item) => item.setTitle("Open").setIcon("file").onClick(() => void this.openRef(ref)));
			menu.addItem((item) => item.setTitle("Open in new tab").setIcon("file-plus").onClick(() => void this.openRef(ref, true)));
		}
		// Atlas-18 (G15): a module (a folder ref) next to Open. Not on an Outside-Vault-managed row, whose
		// plain click opens nothing, so "Default (open the interface note)" would not be true of it.
		if (!outsideManaged && ref.kind === "folder") {
			menu.addItem((item) => item.setTitle("Click action…").setIcon("mouse-pointer-click").onClick(() => this.openClickActionModal(view, node)));
		}
		if (!outsideManaged && (ref.kind === "file" || ref.kind === "folder")) {
			menu.addItem((item) => item.setTitle("Reveal in native explorer").setIcon("folder-open").onClick(() => this.revealInNativeExplorer(ref.path)));
		}
		// PR 16 (grilled): always offered for modules, not just governed ones — a governed module's
		// icon click now means "change status" (see `wireModuleRow`), so viewing contents needs a
		// path that doesn't depend on whether this module currently has a status assigned.
		if (ref.kind === "folder") {
			menu.addItem((item) => item.setTitle("View module contents").setIcon("list-tree").onClick(() => this.openModuleContentsModal(ref.path)));
		}
		menu.addItem((item) => item.setTitle("Copy link").setIcon("link").onClick(() => void this.copyLink(ref)));
		menu.addSeparator();
		// PR 15 fix (Dan-found): status assignment governs this item's own *children*, not the item
		// itself — an item with no children has nothing for the option to apply to, so it's hidden
		// entirely rather than offered and doing nothing when toggled.
		// PR-1 (G11e): the same Statuses item as an Atlas folder (PR-11: no data-source entries on a row any more).
		// PR-1 (G6): "Sort children…" on every bucket row that can hold children — a unit row too,
		// not just a Folder, since any row can be nested under (F6).
		const unitStatusGovernor = this.plugin.statusesManager?.findSortGovernor([node, ...ancestors]) ?? null;
		addSortMenuItem(menu, evt, withShownSort(node), unitStatusGovernor, (patch) => this.plugin.viewsManager.updateStatusGovernance(view.id, node.id, patch));
		addSourceAndStatusItems(menu, this, view, node);
		menu.addSeparator();
		// PR-2.F1 (G6/G7): "Add under…" sits directly above "Duplicate (Meta)". Eligibility is judged
		// fresh here from the live node, never from render-time state — `missing`/`filteredOut` may
		// have changed since the row was last drawn (e.g. a data source was just added).
		if (
			canAddUnder({ getNode: (viewId, nodeId) => this.plugin.viewsManager.getNode(viewId, nodeId) ?? null }, view.id, node, {
				// Missing = neither a unit (covers block units) nor a target still present in the vault.
				missing: !unitForRef(this.plugin.unitIndex.getUnits(), ref) && !isRefPresent(this.plugin.app.vault, ref),
				filteredOut: this.plugin.viewsManager.managedRowFilterState(view.id, node) === "filteredOut",
			})
		) {
			addAddUnderItem(menu, evt, (kind) => this.startAddUnder(kind, view, node));
		}
		// PR 13: clones this row (and its whole meta-nested subtree, if it has one) as a new sibling
		// right after it — same underlying unit, no disk duplicate, no naming scheme (two rows with
		// the same label is expected — see duplicateNode's own doc comment for why).
		menu.addItem((item) => item.setTitle("Duplicate (Meta)").setIcon("copy-plus").onClick(() => this.duplicateFolder(view, node)));
		// PR-2 (G3): directly above "Remove from view".
		addSwapItems(menu, this, view, node, displayName);
		menu.addItem((item) =>
			item
				.setTitle("Remove from view")
				.setIcon("x")
				// PR 13: removes this exact row, not every duplicate of the same unit that might also be
				// placed elsewhere in this view. PR-1 (G15a): a sourced unit confirms first.
				.onClick(() => this.removeUnitsFromView(view.id, [node]))
		);
		// PR-5 (R6 fix): `placeInViewFlow` would put this row's absolute-path ref into another
		// view, where no `UnitIndex` lookup can ever resolve it — it shows there as permanently
		// missing. Hidden for Outside-Vault-managed rows rather than left to produce that.
		if (!outsideManaged) {
			menu.addItem((item) => item.setTitle("Place in view…").setIcon("arrow-right-left").onClick(() => this.placeInViewFlow(ref)));
		}
		// Create Module: only on a placed row for a root-level .md file (not inbox rows, not free
		// blocks, nested or promoted files, interface notes, or non-notes).
		addCreateModuleItem(menu, this.plugin.app.vault, unitForRef(this.plugin.unitIndex.getUnits(), ref), (file) => this.startCreateModule(file));
		menu.showAtMouseEvent(evt);
	}

	private startCreateModule(file: TFile): void {
		const { plugin } = this;
		void startCreateModule(
			{
				app: plugin.app,
				convert: (filePath, folderPath) => void plugin.viewsManager.convertFileNodesToModule(filePath, folderPath, plugin.unitIndex),
				save: () => plugin.flushSave(),
				afterMove: () => void noticeIfLinksNotUpdated(plugin.app, undefined, () => plugin.tephraActive()),
				getPoolFolder: () => plugin.settings.poolFolder,
				getExcludedFolders: () => plugin.settings.excludedFolders,
			},
			file
		);
	}

	/** PR-2.F1: the seam every "Add under" choice calls. PR-2.F2: Folder gets its real create-and-nest
	 * flow here. PR-3.F1: Block does too. PR-3.F2: File does too. PR-3.F3: Module does too — every
	 * kind now has a real flow, so the no-op in `add-under.ts` is unreachable from here (kept only
	 * as the shared type/menu-building module). */
	private startAddUnder(kind: AddUnderKind, view: View, node: ViewNode): void {
		if (kind === "folder") {
			void this.runAddUnderFolder(view, node);
			return;
		}
		if (kind === "block") {
			void this.runAddUnderBlock(view, node);
			return;
		}
		if (kind === "file") {
			void this.runAddUnderFile(view, node);
			return;
		}
		if (kind === "module") {
			void this.runAddUnderModule(view, node);
			return;
		}
		startAddUnder(kind, view, node);
	}

	/** PR-2.F2 (G4) / PR-2.F3 (G10): runs the Folder add-under flow against the real `ViewsManager`
	 * and this view's own selection state, then — once the view has re-rendered with the new row
	 * selected and its parent expanded — hands off to the shared `noticeIfAddedRowHidden` helper
	 * (`add-under-hidden-notice.ts`), which checks whether the new row actually has a rendered
	 * element and, if not, names the reason (G10); the node, selection and expansion are unaffected
	 * either way. PR-3.F1-F3 (Block/File/Module) call the same helper unchanged. */
	private async runAddUnderFolder(view: View, node: ViewNode): Promise<void> {
		const created = await startAddUnderFolder(this.addUnderFolderDeps(), view.id, node.id);
		if (!created) return;
		const signals = this.addUnderHiddenSignals(view, node, created);
		// R2 fix: `addMetaFolder`/`setNodeCollapsed` above each already went through `save()` and so
		// `ViewsManager.onChange` → `queueRender()` before we ever get here, which can leave a render
		// queued via `setTimeout(0)`. A plain `await this.render()` only guarantees *this* call's own
		// render finished — if the queued one fires mid-flight (crossing a real macrotask, e.g. a
		// promoted block's disk read in `resolveUnit`) and supersedes it, `render()`'s own
		// `isCurrent()` guard makes the superseded call return early while the superseding one may
		// still be mid-build, so `this.bucketListEl` could be the newer render's list with the new
		// row not appended yet. `noticeIfAddedRowHidden`'s own `render` step is `awaitRenderSettled()`
		// — it follows `latestRenderPromise` until it stops changing, so the DOM check inside it
		// always runs against a render that has actually finished.
		void this.render();
		await noticeIfAddedRowHidden(created.id, created.label ?? "New folder", await this.addUnderParentLabel(view.id, node.id), {
			render: () => this.awaitRenderSettled(),
			getBucketListEl: () => this.bucketListEl,
			...signals,
		});
	}

	/** PR-3.F1 (G1) / PR-2.F3 (G10): runs the Block add-under flow against the real `ViewsManager`,
	 * unit index and workspace — `startAddUnderBlock` itself creates the file, nests it, expands the
	 * parent, selects the new row and opens it in the editor (G1) — then, once the view has
	 * re-rendered with the new row selected and expanded, hands off to the shared
	 * `noticeIfAddedRowHidden` helper the same way `runAddUnderFolder` does. The new block is opened
	 * regardless of whether its row ends up visible in the bucket; the hidden-row check only ever
	 * affects the Notice, never the editor. */
	private async runAddUnderBlock(view: View, node: ViewNode): Promise<void> {
		const created = await startAddUnderBlock(this.addUnderBlockDeps(), view.id, node.id);
		if (!created) return;
		const label = getFreeBlockDisplayTextFromContent("", this.plugin.settings.blockDisplayLength);
		const signals = this.addUnderHiddenSignals(view, node, created, label);
		void this.render();
		await noticeIfAddedRowHidden(created.id, label, await this.addUnderParentLabel(view.id, node.id), {
			render: () => this.awaitRenderSettled(),
			getBucketListEl: () => this.bucketListEl,
			...signals,
		});
	}

	/** PR-3.F2 (G2) / PR-2.F3 (G10): runs the File add-under flow against the real `ViewsManager`
	 * and this view's own selection state — `startAddUnderFile` creates the note, nests it, expands
	 * the parent and selects the new row (never opens it) — then hands off to the shared
	 * `noticeIfAddedRowHidden` helper the same way `runAddUnderBlock`/`runAddUnderFolder` do. The new
	 * file's display text (its basename, same as a plain note's row) is what the filter-as-cause
	 * check in `addUnderHiddenSignals` matches against — never Block's "(empty block)" fallback. */
	private async runAddUnderFile(view: View, node: ViewNode): Promise<void> {
		const created = await startAddUnderFile(this.addUnderFileDeps(), view.id, node.id);
		if (!created) return;
		const label = unitBasename(created).replace(/\.md$/, "");
		const signals = this.addUnderHiddenSignals(view, node, created, label);
		void this.render();
		await noticeIfAddedRowHidden(created.id, label, await this.addUnderParentLabel(view.id, node.id), {
			render: () => this.awaitRenderSettled(),
			getBucketListEl: () => this.bucketListEl,
			...signals,
		});
	}

	/** The text the clicked row shows right now, for the File/Module dialog titles and the G10
	 * hidden-row Notice: a Folder's own label, or the resolved text `resolveRef`/
	 * `resolveOutsideManagedRowInfo` already compute for a unit row (the basename without its
	 * extension, or a free block's title/first line) — never a node's raw ref path, which for a file
	 * carries `.md` and for a free block is the pool ID (IDs are never shown), and never a value
	 * captured at the row's last render. Reads the live node by id, so a rename since then still shows. */
	private async addUnderParentLabel(viewId: string, parentId: string): Promise<string> {
		const { viewsManager } = this.plugin;
		const parentNode = viewsManager.getNode(viewId, parentId);
		if (!parentNode) return "";
		if (parentNode.type === "meta") return parentNode.label ?? "";
		const view = viewsManager.getViews().find((v) => v.id === viewId);
		if (!view) return parentNode.ref ? unitBasename(parentNode) : "";
		const info = this.isOutsideManagedUnit(view, parentNode) ? this.resolveOutsideManagedRowInfo(parentNode.ref!) : await this.resolveRef(parentNode.ref!);
		return info.text;
	}

	/** Expands the clicked row after an add-under so the new child is visible. While a filter is
	 * active, `computeEffectiveCollapsed` has snapshotted each row's fold state so clearing the filter
	 * can put it back; that snapshot would re-collapse this parent and hide the new row again with no
	 * Notice, so the snapshot is updated too: the expansion is the user's own, not the filter's. */
	private expandAddUnderParent(viewId: string, parentId: string): void {
		this.plugin.viewsManager.setNodeCollapsed(viewId, parentId, false);
		if (!this.filterText.trim()) return;
		if (!this.preFilterCollapsedState) this.preFilterCollapsedState = new Map();
		this.preFilterCollapsedState.set(parentId, false);
	}

	private addUnderFileDeps(): AddUnderFileDeps {
		const { plugin } = this;
		return {
			app: plugin.app,
			getPoolFolder: () => plugin.settings.poolFolder,
			getExcludedFolders: () => plugin.settings.excludedFolders,
			holdUnit: (path) => plugin.unitIndex.holdUnit(path),
			getNode: (viewId, nodeId) => plugin.viewsManager.getNode(viewId, nodeId),
			getParentLabel: (viewId, parentId) => this.addUnderParentLabel(viewId, parentId),
			placeNewUnit: (viewId, ref, parentId) => plugin.viewsManager.placeNewUnit(viewId, ref, parentId),
			expandParent: (viewId, parentId) => this.expandAddUnderParent(viewId, parentId),
			// Same selection/anchor handling as Block and Folder (E5).
			selectOnly: (nodeId) => {
				this.selectedInboxRefKeys.clear();
				this.selectedBucketNodeIds.clear();
				this.selectedBucketNodeIds.add(nodeId);
				this.selectionAnchor = nodeId;
				this.selectionAnchorScope = "bucket";
			},
		};
	}

	/** PR-3.F3 (G3) / PR-2.F3 (G10): runs the Module add-under flow against the real `ViewsManager`
	 * and this view's own selection state — `startAddUnderModule` creates the folder-plus-note,
	 * nests it, expands the parent and selects the new row (never opens it) — then hands off to
	 * the shared `noticeIfAddedRowHidden` helper the same way `runAddUnderFile` does. The new
	 * module's display text is its own basename (its ref's `path`, which for a `folder` ref is
	 * already the plain module name with no extension to strip, unlike File's `.md`). */
	private async runAddUnderModule(view: View, node: ViewNode): Promise<void> {
		const created = await startAddUnderModule(this.addUnderModuleDeps(), view.id, node.id);
		if (!created) return;
		const label = unitBasename(created);
		const signals = this.addUnderHiddenSignals(view, node, created, label);
		void this.render();
		await noticeIfAddedRowHidden(created.id, label, await this.addUnderParentLabel(view.id, node.id), {
			render: () => this.awaitRenderSettled(),
			getBucketListEl: () => this.bucketListEl,
			...signals,
		});
	}

	private addUnderModuleDeps(): AddUnderModuleDeps {
		const { plugin } = this;
		return {
			app: plugin.app,
			getPoolFolder: () => plugin.settings.poolFolder,
			getExcludedFolders: () => plugin.settings.excludedFolders,
			holdUnit: (path) => plugin.unitIndex.holdUnit(path),
			getNode: (viewId, nodeId) => plugin.viewsManager.getNode(viewId, nodeId),
			getParentLabel: (viewId, parentId) => this.addUnderParentLabel(viewId, parentId),
			placeNewUnit: (viewId, ref, parentId) => plugin.viewsManager.placeNewUnit(viewId, ref, parentId),
			expandParent: (viewId, parentId) => this.expandAddUnderParent(viewId, parentId),
			// Same selection/anchor handling as File, Block and Folder (E5).
			selectOnly: (nodeId) => {
				this.selectedInboxRefKeys.clear();
				this.selectedBucketNodeIds.clear();
				this.selectedBucketNodeIds.add(nodeId);
				this.selectionAnchor = nodeId;
				this.selectionAnchorScope = "bucket";
			},
			// R1: a flushed, awaited save — same as `startCreateFromMeta`'s own `save` dep — so a
			// rejection surfaces as a "created but not saved" Notice instead of vanishing into the
			// debounced persist's fire-and-forget write.
			save: () => plugin.flushSave(),
		};
	}

	private addUnderBlockDeps(): AddUnderBlockDeps {
		const { plugin } = this;
		return {
			app: plugin.app,
			getPoolFolder: () => plugin.settings.poolFolder,
			holdUnit: (path) => plugin.unitIndex.holdUnit(path),
			getNode: (viewId, nodeId) => plugin.viewsManager.getNode(viewId, nodeId),
			placeUnit: (viewId, ref, parentId) => plugin.viewsManager.placeUnit(viewId, ref, parentId),
			expandParent: (viewId, parentId) => this.expandAddUnderParent(viewId, parentId),
			// R1 fix (same as Folder): clears a prior inbox selection too (E5 — bucket and inbox
			// selections are mutually exclusive) and sets the anchor to the new row, so a later
			// shift-click extends from it rather than a stale pre-add anchor.
			selectOnly: (nodeId) => {
				this.selectedInboxRefKeys.clear();
				this.selectedBucketNodeIds.clear();
				this.selectedBucketNodeIds.add(nodeId);
				this.selectionAnchor = nodeId;
				this.selectionAnchorScope = "bucket";
			},
		};
	}

	/** PR-2.F3 (G10): the real-governance signals `noticeIfAddedRowHidden` classifies into a reason,
	 * computed fresh against the live tree right after the add — `parentNode` is whatever the caller
	 * captured at menu-build time, possibly stale by now, so this re-reads the live parent and child
	 * by id before resolving status. Filter/truncation/hidden-status are read-only lookups; nothing
	 * here writes `filterText`, `truncatedStatuses` or `expandedTruncationGroups` (fence).
	 *
	 * R1 fix: `renderNode`'s meta branch (src/explorer-view.ts) renders a Folder row unconditionally
	 * — only a unit row returns early, when neither its name (`matchesFilter`) nor anything beneath it matches. So an active filter can never be why a new
	 * Folder's own row fails to render; naming it anyway broke G10's "whichever applies" whenever a
	 * filter happened to be active while adding a Folder (the row always shows regardless).
	 *
	 * PR-3.F1: a unit-kind row (Block, File and Module, via `runAddUnderBlock`/`runAddUnderFile`/
	 * `runAddUnderModule`) is
	 * different — the filter *can* be the cause, but only when that new row's own display text
	 * itself fails `matchesFilter` (a just-created row has nothing beneath it), since a matching row bypasses hide and truncate the same way it
	 * does today (never a blanket "any filter active" check). The caller computes that display text
	 * itself (Block: always `getFreeBlockDisplayTextFromContent`'s empty-content fallback,
	 * `"(empty block)"`; File: the new note's own basename; Module, PR-3.F3: the new module's own
	 * basename, its ref's `path`) and passes it in as `displayText`. Folder's own call site never
	 * needs a real value here, since its `newNode.type` is always `"meta"`. */
	private addUnderHiddenSignals(view: View, parentNode: ViewNode, newNode: ViewNode, displayText = ""): AddUnderHiddenNoticeSignals {
		const filterActive = newNode.type === "unit" && !this.matchesFilter(displayText);
		const liveParent = this.plugin.viewsManager.getNode(view.id, parentNode.id);
		if (!liveParent) return { filterActive };
		const liveNode = childrenOf(liveParent).find((c) => c.id === newNode.id) ?? newNode;
		const ancestors: StatusGovernance[] = [liveParent, ...this.ancestorsForNode(view, liveParent.id)];
		const sm = this.plugin.statusesManager;
		const governor = sm.findGoverningAncestor(ancestors, liveNode);
		const status = governor ? sm.resolveNodeStatus(ancestors, liveNode) : null;
		if (!status || !governor) return { filterActive };
		const hiddenBySortOrGrouping = (!!status.isCompleted && !!governor.hideCompleted) || (!!status.isCancelled && !!governor.hideCancelled);
		if (hiddenBySortOrGrouping) return { filterActive, hiddenBySortOrGrouping };
		const config = governor.truncatedStatuses?.[status.id];
		if (!config?.enabled) return { filterActive };
		const sameStatusSiblings = childrenOf(liveParent).filter((sibling) => sm.resolveNodeStatus(ancestors, sibling)?.id === status.id).length;
		if (sameStatusSiblings < 2) return { filterActive };
		const key = (governor === view ? `view:${view.id}` : `node:${(governor as ViewNode).id}`) + `:${status.id}`;
		if (this.expandedTruncationGroups.has(key)) return { filterActive };
		// Same label function the group row itself shows (`renderTruncationGroupHeader`), so the Notice
		// names the group the way the row reads ("Dones", not "Done").
		return { filterActive, truncatedGroupLabel: config.label?.trim() || pluralizeStatusLabel(status.label) };
	}

	/** The ancestors chain (nearest first, ending with `view`) for `targetId`'s own parent — the
	 * same shape `renderNodeList` would pass as `ancestors` for `targetId` itself, not including
	 * `targetId`. There's no stored parent pointer on `ViewNode`, so this walks the live tree fresh;
	 * cheap enough for the one-off post-add check above, not meant for the render hot path. */
	private ancestorsForNode(view: View, targetId: string): StatusGovernance[] {
		const walk = (nodes: ViewNode[], chain: StatusGovernance[]): StatusGovernance[] | null => {
			for (const candidate of nodes) {
				if (candidate.id === targetId) return chain;
				const found = walk(childrenOf(candidate), [candidate, ...chain]);
				if (found) return found;
			}
			return null;
		};
		return walk(view.root, [view]) ?? [view];
	}

	private addUnderFolderDeps(): AddUnderFolderDeps {
		const { plugin } = this;
		return {
			app: plugin.app,
			getNode: (viewId, nodeId) => plugin.viewsManager.getNode(viewId, nodeId),
			addMetaFolder: (viewId, parentId, label) => plugin.viewsManager.addMetaFolder(viewId, parentId, label),
			trackPrompt: (prompt) => {
				this.openAddUnderPrompts.add(prompt);
				return () => void this.openAddUnderPrompts.delete(prompt);
			},
			expandParent: (viewId, parentId) => this.expandAddUnderParent(viewId, parentId),
			// R1 fix: bucket and inbox selections are mutually exclusive (E5) — right-clicking a
			// bucket row doesn't itself change the selection, so a prior inbox selection could still
			// be live when this runs. Clear it too, and set the anchor the same way
			// `buildNodeDragPayload` does (src/explorer-view.ts), so a later shift-click extends from
			// the new row rather than a stale anchor left over from before the add.
			selectOnly: (nodeId) => {
				this.selectedInboxRefKeys.clear();
				this.selectedBucketNodeIds.clear();
				this.selectedBucketNodeIds.add(nodeId);
				this.selectionAnchor = nodeId;
				this.selectionAnchorScope = "bucket";
			},
		};
	}

	private startCreateFromMeta(kind: CreateKind, view: View, node: ViewNode): void {
		const { plugin } = this;
		void startCreateFromMeta(
			{
				app: plugin.app,
				getPoolFolder: () => plugin.settings.poolFolder,
				getExcludedFolders: () => plugin.settings.excludedFolders,
				getNode: (viewId, nodeId) => plugin.viewsManager.getNode(viewId, nodeId),
				replaceMetaNodeWithUnit: (viewId, nodeId, ref) => plugin.viewsManager.replaceMetaNodeWithUnit(viewId, nodeId, ref),
				holdUnit: (path) => plugin.unitIndex.holdUnit(path),
				save: () => plugin.flushSave(),
			},
			kind,
			view.id,
			node.id
		);
	}

	/** PR-2 (G6): the "Swap with…" picker over every vault file and folder plus every known block, minus
	 * excluded and dot-folders and the item being replaced. PR-2 R4: free-block labels are read from
	 * `freeBlockTextCache` first — it's kept current by vault events from plugin load, so this is
	 * normally a synchronous lookup with no disk read even on a vault with thousands of free blocks.
	 * R2 fix: `populateAll` runs async on plugin load (`main.ts`), so a picker opened before it finishes
	 * hit every free block as a cache miss, read as `""` and shown as "(empty block)" with no text to
	 * search by (T10 dropped the filename from a free block's label). `resolveUnit` already falls back
	 * to a direct disk read on a cache miss for this exact reason, so block text now goes through it
	 * for both kinds — a free-block cache hit still costs nothing extra, since `resolveUnit` checks the
	 * cache first. */
	async openSwapPicker(view: View, node: ViewNode): Promise<void> {
		const { plugin } = this;
		const units = plugin.unitIndex.getUnits();
		const freeBlockUnits = units.filter((unit) => unit.type === "free-block");
		const promotedBlockUnits = units.filter((unit) => unit.type === "promoted-block");
		const resolveBlockText = async (unit: Unit): Promise<SwapSourceBlock> => {
			const resolved = await resolveUnit(plugin.app, plugin.settings, unit, plugin.freeBlockTextCache);
			return { ref: unitToRef(unit), text: resolved?.text ?? "" };
		};
		const blocks = await Promise.all([...freeBlockUnits, ...promotedBlockUnits].map(resolveBlockText));
		const vault = plugin.app.vault;
		const candidates = buildSwapCandidates({
			files: vault.getFiles().map((file) => ({ path: file.path, name: file.name })),
			folderPaths: vault
				.getAllLoadedFiles()
				.filter((file): file is TFolder => file instanceof TFolder && !file.isRoot())
				.map((folder) => folder.path),
			blocks,
			knownKeys: new Set(units.map((unit) => unitRefKey(unitToRef(unit)))),
			excludedFolders: plugin.settings.excludedFolders,
			poolFolder: plugin.settings.poolFolder,
			replacedRef: node.type === "unit" ? node.ref : undefined,
		});
		new SwapPickerModal(plugin.app, candidates, (candidate) => void this.swapPicked(view, node, candidate)).open();
	}

	/** PR-2 (G7/G8/E1): applies one picked candidate to the one spot. A target that has vanished since the
	 * picker opened changes nothing and says so. A unit Atlas doesn't know yet is hand-promoted first, so
	 * it resolves rather than showing "(missing)"; a known unit is used as-is with no second record. */
	private async swapPicked(view: View, node: ViewNode, candidate: SwapCandidate): Promise<void> {
		const { plugin } = this;
		const vault = plugin.app.vault;
		const candidateKey = unitRefKey(candidate.ref);
		const known = plugin.unitIndex.getUnits().some((unit) => unitRefKey(unitToRef(unit)) === candidateKey);
		const onDisk = vault.getAbstractFileByPath(candidate.path);
		const exists = candidate.kind === "folder" ? onDisk instanceof TFolder : onDisk instanceof TFile && (candidate.kind !== "block" || known);
		if (!exists) {
			new Notice(`Couldn't find ${candidate.name}, nothing changed.`);
			return;
		}
		// PR-2 R3: promote only once the swap has actually succeeded — swapNodeWithUnit's own checks
		// (node still exists, isn't folderSourceManaged, isn't already this ref) don't depend on the
		// candidate being a known unit, so calling it first costs nothing and never leaves a permanent
		// manual promotion behind for a swap that didn't happen (e.g. the spot was removed, or its view
		// deleted, while the picker or block-text resolution was pending).
		if (!plugin.viewsManager.swapNodeWithUnit(view.id, node.id, candidate.ref)) return;
		if (!known) plugin.unitIndex.addManualPromotion(candidate.ref);
		await plugin.flushSave();
		this.queueRender();
	}

	/** PR-2 (G4/G9/E5): the "Swap for Atlas folder" name box, prefilled with the item's own name. Cancel
	 * closes it without calling back, so nothing changes; an empty name changes nothing either. */
	openSwapForFolder(view: View, node: ViewNode, displayName: string): void {
		new TextPromptModal(this.plugin.app, "Swap for Atlas folder", displayName, (label) => {
			if (!this.plugin.viewsManager.swapNodeForAtlasFolder(view.id, node.id, label)) return;
			void this.plugin.flushSave();
			this.queueRender();
		}).open();
	}

	/** PR 15/17: the "Statuses" modal — opened from a bucket unit or meta folder's own context menu
	 * (`nodeId` set), or from the view-name selector for root-level assignment (`nodeId: null`,
	 * PR 17) — both read/write through `ViewsManager`'s generic `getStatusGovernance`/
	 * `updateStatusGovernance`, so this one method serves both without knowing which kind of
	 * governor it's actually editing. */
	openStatusesModal(view: View, nodeId: string | null): void {
		const governance = this.plugin.viewsManager.getStatusGovernance(view.id, nodeId);
		if (!governance) return;
		new StatusesModal(this.plugin.app, this.plugin.statusesManager.getStatusSets(), governance, (patch) =>
			this.plugin.viewsManager.updateStatusGovernance(view.id, nodeId, patch)
		).open();
	}

	/** Atlas-18 (G1/G2/G10): opens the Click action… modal on a module, Folder or API item row, preloaded with
	 * what the row holds now. Save writes through `ViewsManager` (`undefined` = clear: the key goes absent).
	 * Storage only: nothing runs. `item` is set for an API item row, whose action lives on its
	 * `apiItemState` entry under `node` (the owning Folder); otherwise `node` is the module or Folder itself. */
	openClickActionModal(view: View, node: ViewNode, item?: ApiItemState): void {
		const { viewsManager } = this.plugin;
		const target: ClickActionTarget = item ? "api-item" : node.type === "meta" ? "folder" : "module";
		// Read live at open time, not at menu-build time: the row may have changed since the menu was drawn.
		const liveNode = viewsManager.getNode(view.id, node.id);
		const stored = item ? (liveNode ? itemHolderOf(liveNode, item.id)?.apiItemState?.[item.id]?.clickAction : undefined) : liveNode?.clickAction;
		const modal: ClickActionModal = new ClickActionModal(
			this.plugin.app,
			target,
			stored,
			(action) => {
				if (item) viewsManager.setApiItemClickAction(view.id, node.id, item.id, action);
				else if (action?.kind !== "none") viewsManager.setClickAction(view.id, node.id, action); // "none" only exists for API items
			},
			Platform.isMobile,
			() => this.openClickActionModals.delete(modal)
		);
		this.openClickActionModals.add(modal);
		modal.open();
	}

	/** PR-5 (G7): the inbox section header's own right-click menu — the Show/Hide Dismissed toggle, same
	 * `Menu`/`showAtMouseEvent` construction as the toolbar view-name menu and the row menus below.
	 * Toggling flips the instance-level `showDismissed` flag and re-renders; no persisted write, same
	 * as `inboxCollapsed`. Atlas-28 (G6): this is the only menu with it: it is a toggle for the whole Inbox, so a
	 * source row's menu (`showInboxSourceMenu`) never carries it. */
	private showInboxHeaderMenu(evt: MouseEvent): void {
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle(this.showDismissed ? "Hide Dismissed" : "Show Dismissed")
				.setIcon(this.showDismissed ? "eye-off" : "eye")
				.onClick(() => {
					this.showDismissed = !this.showDismissed;
					void this.render();
				})
		);
		menu.showAtMouseEvent(evt);
	}

	/** Atlas-28 (G6, E1, E6): a source row's right-click menu. First "Add file from <source>…", scoped to that source
	 * (`openAddFileModal(name)`, the vault's `null`), disabled with a tooltip on a `(missing)` source and, for any
	 * non-vault source, while Tephra is offline. Then, for a Tephra source only (never the vault, and nothing at all
	 * once the Tephra toggle is off): Return to parent on a promoted source, which has no `Sources/<name>` link, so it
	 * gets neither Rename nor Remove, only Cache downloaded files when it is a GitHub or Drive source (PR-2); otherwise
	 * Rename, Cache downloaded files (a GitHub or Drive source, checkmarked from `source.list`'s `cache`) and Remove. Rename, Return to parent and Cache are disabled offline with
	 * `TEPHRA_OFFLINE_TOOLTIP` and are never queued. */
	private showInboxSourceMenu(evt: MouseEvent, section: InboxSection): void {
		if (!this.tephraSectionsOn()) return; // a row drawn while the toggle was on; nothing is reachable from it now
		const menu = new Menu();
		const addState = this.sourceAddFileState(section);
		menu.addItem((item) => {
			item
				.setTitle(`Add file from ${section.displayName}…`)
				.setIcon("file-plus")
				.setDisabled(addState.disabled)
				.onClick(() => this.openAddFileModal(section.name));
			if (addState.disabled) attachMenuItemTooltip(menu, item, addState.tooltip);
		});
		const sourceName = section.name;
		if (sourceName !== null) {
			menu.addSeparator();
			const offline = this.plugin.tephraConnection?.getSnapshot().state !== "online";
			// PR-12 (G6, E10): only a promoted source's row; the vault's and a top-level source's never have it.
			const roots = sourceRootsOf(this.plugin);
			if (canReturnToParent(sourceName, roots)) {
				menu.addItem((item) => {
					item
						.setTitle("Return to parent")
						.setIcon("undo-2")
						.setDisabled(offline)
						.onClick(() => void this.plugin.sourcePromoter.returnToParent(sourceName));
					if (offline) attachMenuItemTooltip(menu, item, TEPHRA_OFFLINE_TOOLTIP);
				});
			}
			// PR-13 (G14): "Cache downloaded files" is offered on a GitHub or Drive source's row only; the vault's
			// row and a local source (promoted or not) have nothing to cache. Checkmarked when `source.list` says
			// `cache`. PR-2 (F6): a promoted GitHub or Drive source has it too: its cache flag is its own.
			const addCacheItem = (): void => {
				const remoteInfo = this.remote.remoteInfo(sourceName);
				if (!remoteInfo) return;
				menu.addItem((item) => {
					item
						.setTitle("Cache downloaded files")
						.setIcon("hard-drive-download")
						.setChecked(remoteInfo.cache)
						.setDisabled(offline)
						.onClick(() => void this.setRemoteCache(sourceName, !remoteInfo.cache, remoteInfo.kind));
					if (offline) attachMenuItemTooltip(menu, item, TEPHRA_OFFLINE_TOOLTIP);
				});
			};
			// A promoted source has no `Sources/<name>` link: Rename (which swaps that link) and Remove (which unlinks
			// it) are not offered on it; it goes back to its parent instead (and keeps Cache, when it is remote).
			if (roots.some((root) => root.name === sourceName && root.parent !== null)) {
				addCacheItem();
				menu.showAtMouseEvent(evt);
				return;
			}
			menu.addItem((item) => {
				item
					.setTitle("Rename")
					.setIcon("pencil")
					.setDisabled(offline)
					.onClick(() => void this.plugin.sourceRenamer.rename(sourceName));
				if (offline) attachMenuItemTooltip(menu, item, TEPHRA_OFFLINE_TOOLTIP);
			});
			addCacheItem();
			menu.addItem((item) =>
				item
					.setTitle("Remove")
					.setIcon("trash")
					.onClick(() => this.plugin.sourceActions.removeSource(sourceName))
			);
		}
		menu.showAtMouseEvent(evt);
	}

	// --- PR-12 (G6): Make its own source / Return to parent ------------------------------------------
	// Atlas-28 (G9): by right-click only ("Make its own source" on an Inbox folder row and in Module Contents,
	// `addMakeOwnSourceItem`; "Return to parent" on the promoted source's row, `showInboxSourceMenu`). Dragging a
	// folder to the gap between sections is gone with the sections.

	/** PR-5 (G3): the Inbox's "+" with the Tephra toggle on. Atlas-28 (G2): sources only: the Inbox's items are
	 * its root source rows, so there is no "Add file…" here. */
	private showInboxAddMenu(evt: MouseEvent): void {
		const menu = new Menu();
		menu.addItem((item) => item.setTitle("Add source…").setIcon("folder-plus").onClick(() => void this.plugin.sourceActions.addSource()));
		// PR-13 (G15): remote sources are added from the same menu.
		// Both need Tephra answering: offline they are disabled with the usual tooltip (E1), never queued.
		const tephraOffline = this.plugin.tephraConnection?.getSnapshot().state !== "online";
		const addRemote = (title: string, icon: string, kind: RemoteKind): void => {
			menu.addItem((item) => {
				item.setTitle(title).setIcon(icon).setDisabled(tephraOffline).onClick(() => void this.plugin.sourceActions.addRemote(kind));
				if (tephraOffline) attachMenuItemTooltip(menu, item, TEPHRA_OFFLINE_TOOLTIP);
			});
		};
		addRemote("Add GitHub…", "github", "github");
		addRemote("Add Google Drive…", "cloud", "drive");
		menu.showAtMouseEvent(evt);
	}

	private showInboxUnitMenu(evt: MouseEvent, ref: UnitRef, view: View): void {
		const menu = new Menu();
		menu.addItem((item) => item.setTitle("Open").setIcon("file").onClick(() => void this.openRef(ref)));
		menu.addItem((item) => item.setTitle("Open in new tab").setIcon("file-plus").onClick(() => void this.openRef(ref, true)));
		// PR-13 (G14): "Keep downloaded" on a remote file or folder row, checkmarked from `unit.list`'s `pinned`.
		const remoteRow = ref.kind === "block" || !remoteSectionsOn(this.plugin) ? null : remoteOf(this.plugin).metaForPath(ref.path);
		const keepServices = remoteRow?.entry ? remoteOf(this.plugin).services() : null;
		if (remoteRow?.entry && keepServices) {
			addKeepDownloadedItem(menu, { source: remoteRow.source, kind: remoteRow.kind, entry: remoteRow.entry, online: keepServices.isOnline(), unfetchable: keepServices.opener.unfetchable, keep: keepServices.keep });
		}
		if (ref.kind === "file" || ref.kind === "folder") {
			menu.addItem((item) => item.setTitle("Reveal in native explorer").setIcon("folder-open").onClick(() => this.revealInNativeExplorer(ref.path)));
		}
		if (ref.kind === "folder") {
			const folder = this.plugin.app.vault.getAbstractFileByPath(ref.path);
			// PR-13 (F3): not in a remote source: the note would be created in Tephra's cache or Dan's clone.
			if (folder instanceof TFolder && !inRemoteCache(this.plugin, ref.path) && !findInterfaceNote(this.plugin.app, folder, this.plugin.settings)) {
				menu.addItem((item) =>
					item
						.setTitle("Create interface note")
						.setIcon("file-plus-2")
						.onClick(async () => {
							const note = await createInterfaceNote(this.plugin.app, folder);
							await this.plugin.app.workspace.getLeaf(false).openFile(note);
						})
				);
			}
		}
		menu.addItem((item) => item.setTitle("Copy link").setIcon("link").onClick(() => void this.copyLink(ref)));
		if (ref.kind === "folder") addMakeOwnSourceItem(menu, this.plugin, ref.path, "inbox");
		menu.addSeparator();
		menu.addItem((item) => item.setTitle("Place in view…").setIcon("arrow-right-left").onClick(() => this.placeInViewFlow(ref)));
		// PR-4 (G4-G6): the only removal mechanism for any inbox row, auto-promoted or manually-added
		// (PR-3) alike — dismiss is the underlying write regardless of provenance (F1); the label below
		// now reads "Remove" for added rows instead of "Dismiss" (Polish R1, PR-4 finding), but that is
		// a label override only, not a second mechanism. Outside Global view this only ever touches the
		// current view's own dismiss set; invoked while the explorer is showing Global view it writes
		// the single global-scope entry instead (G5), which `getInboxUnits`' dismissed-OR-check
		// (view-scope reads global-or-own-view, global-scope reads only the global set) then applies at
		// render time for every view, including ones never opened.
		// Polish R1 (PR-5 finding): a row already dismissed-and-revealed (via "Show Dismissed") gets
		// an "Unhide" item that flips the same dismiss flag back off, instead of a second "Dismiss"
		// that would just no-op. "hidden" is derived the same way `ViewsManager.getDismissedInboxUnits`
		// already classifies this row for this exact (viewId, mode) — never a separate stored flag.
		const scope = view.inboxMode === "global" ? "global" : "view";
		const hidden =
			scope === "global" ? this.plugin.unitIndex.isDismissed(ref, "global") : this.plugin.unitIndex.isDismissed(ref, "view", view.id);
		if (hidden) {
			menu.addItem((item) =>
				item
					.setTitle("Unhide")
					.setIcon("eye")
					.onClick(() => {
						// Clears both scopes, not just the current mode's — a view-mode OR-check can read
						// "hidden" off a Global dismiss, and clearing only the (empty) per-view entry in
						// that case would leave the row silently still dismissed. Unhide always means
						// "actually bring it back" (the PR-5 finding's own wording), so both writes run
						// unconditionally; the one with nothing to clear is just a no-op.
						this.plugin.unitIndex.setDismissed(ref, "global", false);
						this.plugin.unitIndex.setDismissed(ref, "view", false, view.id);
						void this.plugin.flushSave();
						void this.render();
					})
			);
		} else {
			// Polish R1 (PR-4 finding): label only, per Dan's testing feedback overriding F1/G6 —
			// manually-added (via "+") rows read "Remove", everything else still reads "Dismiss". The
			// underlying write is identical either way, so this never special-cases by provenance.
			const added = this.plugin.unitIndex.isAdded(ref);
			menu.addItem((item) =>
				item
					.setTitle(added ? "Remove" : "Dismiss")
					.setIcon("x")
					.onClick(() => {
						if (scope === "global") {
							this.plugin.unitIndex.setDismissed(ref, "global", true);
						} else {
							this.plugin.unitIndex.setDismissed(ref, "view", true, view.id);
						}
						void this.plugin.flushSave();
						void this.render();
					})
			);
		}
		menu.showAtMouseEvent(evt);
	}

	/** PR-1 (G15): true when a node holds a live data source. Its device-local headers and Outside path
	 * are what a removal would otherwise leave behind on this device. Static rows left by "Remove data
	 * source" don't count — that action already cleared the headers. Delegates to the shared
	 * `nodeHoldsLiveDataSource` (types.ts) so this and PR-3.F1's `remove_node` MCP tool can never drift
	 * on which nodes count. */
	private holdsLiveDataSource(node: ViewNode): boolean {
		return nodeHoldsLiveDataSource(node);
	}

	/** PR-1 (G15e): drops a node's device-local source state — its headers (`ApiHeadersStore`) and its
	 * Outside-Vault path (`FolderSourcePathStore`). Both are keyed by node id and never synced. Shared
	 * by every path that deletes a sourced node, so none of them can forget one of the two. Delegates to
	 * `AtlasPlugin.forgetDeviceLocalSourceState`, the same method PR-3.F1's `remove_node` MCP tool calls. */
	private forgetDeviceLocalSourceState(nodeId: string): void {
		this.plugin.forgetDeviceLocalSourceState(nodeId);
	}

	/** PR-1 (G15a/b), PR-3 of "Hierarchies per item": the one "remove these units from the view" path, used by
	 * Remove from view, the Delete key (single and multi-selection), drag-to-inbox and a missing row's own
	 * remove button. Every row goes through `ViewsManager.unplaceNode`, the one removal rule (the shown Meta
	 * hierarchy lifts, other Meta hierarchies go to the inbox, source rows are deleted). A confirmation appears
	 * only when something beyond a plain removal would happen (`removalConfirmMessage`); one confirmation covers
	 * the whole batch. Confirming clears the device-local state of every row that left the view, in any of its
	 * hierarchies; cancelling changes nothing (`after` runs only once removal has happened). */
	private removeUnitsFromView(viewId: string, units: ViewNode[], after?: () => void, cause?: RenderTriggerKind): void {
		const removeUnits = () => {
			for (const node of units) removeRowByRule(this.plugin, viewId, node.id, (id) => this.plugin.viewsManager.unplaceNode(viewId, id));
			after?.();
		};
		// Render log: `cause` names the gesture behind the removal. The confirm modal runs `removeAll`
		// later, outside the caller's own `withRenderCause`, so the cause is re-applied here.
		const removeAll = () => (cause ? withRenderCause(cause, removeUnits) : removeUnits());
		const message = removalConfirmMessage({
			verb: "Remove",
			names: units.map(unitBasename),
			sourcedNames: units.filter((node) => this.holdsLiveDataSource(node)).map(unitBasename),
			impact: this.plugin.viewsManager.describeRemoval(
				viewId,
				units.map((node) => node.id)
			),
			keepSourceWording: true,
		});
		if (message === null) {
			removeAll();
			return;
		}
		new ConfirmModal(this.plugin.app, message, "Remove", removeAll).open();
	}

	private showMetaFolderMenu(evt: MouseEvent, node: ViewNode, view: View, ancestors: StatusGovernance[] = []): void {
		const menu = new Menu();
		// Atlas-18 (G15): top section of a Folder's menu.
		menu.addItem((item) => item.setTitle("Click action…").setIcon("mouse-pointer-click").onClick(() => this.openClickActionModal(view, node)));
		// PR 13: same clone-as-sibling action as a unit row's context menu — a meta folder has no
		// disk identity to begin with, so "duplicating" it just clones the organizational label and
		// its whole subtree, same mechanics either way (`duplicateNode` doesn't distinguish types).
		menu.addItem((item) => item.setTitle("Duplicate (Meta)").setIcon("copy-plus").onClick(() => this.duplicateFolder(view, node)));
		menu.addItem((item) =>
			item
				.setTitle("Rename folder")
				.setIcon("pencil")
				.onClick(() => {
					new TextPromptModal(this.plugin.app, "Rename folder", node.label ?? "", (label) => {
						this.plugin.viewsManager.renameMetaFolder(view.id, node.id, label);
					}).open();
				})
		);
		// PR-2.F1 (G6): "Add under…" sits directly above "Replace with…", i.e. after "Rename folder".
		if (canAddUnder({ getNode: (viewId, nodeId) => this.plugin.viewsManager.getNode(viewId, nodeId) ?? null }, view.id, node)) {
			addAddUnderItem(menu, evt, (kind) => this.startAddUnder(kind, view, node));
		}
		// Replace with… (PR-1.F1: renamed from "Create" to sit beside "Swap with…"): turns this meta
		// folder into a real block, file or module (one item on disk, the row keeps its place, settings
		// and children). Offered on every meta folder, whatever its children, depth or fold state;
		// ignores any multi-selection, so it only ever acts on this one row.
		addCreateItem(menu, evt, (kind) => this.startCreateFromMeta(kind, view, node));
		// PR-2 (G3): on an Atlas folder, right after "Replace with…". Only "Swap with…" applies here (G4).
		addSwapItems(menu, this, view, node, node.label ?? "");
		// PR-1 (G6): "Sort children…" on every Folder, any depth, whether it has children yet or not.
		const folderStatusGovernor = this.plugin.statusesManager?.findSortGovernor([node, ...ancestors]) ?? null;
		addSortMenuItem(menu, evt, withShownSort(node), folderStatusGovernor, (patch) => this.plugin.viewsManager.updateStatusGovernance(view.id, node.id, patch));
		addSourceAndStatusItems(menu, this, view, node);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Delete folder")
				.setIcon("trash-2")
				.onClick(() => {
					// PR-3 of "Hierarchies per item": the same shared rule and the same confirmation text as
					// Remove from view, but with Delete folder's own wording when nothing beyond lifting happens.
					const message =
						removalConfirmMessage({
							verb: "Delete",
							names: [node.label ?? ""],
							sourcedNames: [],
							impact: this.plugin.viewsManager.describeRemoval(view.id, [node.id]),
							keepSourceWording: false,
						}) ?? `Delete "${node.label}"? Its contents move up one level — nothing on disk changes.`;
					new ConfirmModal(this.plugin.app, message, "Delete", () => {
						// E6: the device-local headers entry has no home in the synced view data, so
						// it's cleaned up here rather than inside `deleteMetaFolder` itself. PR-1 (G15e):
						// the stored Outside-Vault path goes with it. PR-3: for every removed row that held a
						// source, in any hierarchy, once the rule ran after the confirmation.
						removeRowByRule(this.plugin, view.id, node.id, (id) => this.plugin.viewsManager.deleteMetaFolder(view.id, id));
					}).open();
				})
		);
		menu.showAtMouseEvent(evt);
	}

	/** "Place in view ▸" as a two-step fuzzy flow — Obsidian's public Menu API has no submenu support. */
	private placeInViewFlow(ref: UnitRef): void {
		const views = this.plugin.viewsManager.getViews();
		new ViewSuggestModal(this.plugin.app, views, (view) => {
			const targets: MetaTarget[] = [{ id: null, label: "(view root)" }, ...flattenMetaFolders(view.root)];
			new MetaFolderSuggestModal(this.plugin.app, targets, (target) => {
				this.plugin.viewsManager.placeUnit(view.id, ref, target.id);
			}).open();
		}).open();
	}

	/** PR 9: click-driven equivalent of F3's "drag an internal out of the expanded tree to promote
	 * and place it" — that gesture stopped being possible once module internals moved into a modal
	 * (a modal backdrop makes dragging out into the now-hidden bucket impractical), so this preserves
	 * the same underlying capability (`promoteAndPlace`) from the Module Contents modal's own
	 * context menu instead of a drag. */
	private promoteAndPlaceFlow(path: string, isFolder: boolean): void {
		const views = this.plugin.viewsManager.getViews();
		new ViewSuggestModal(this.plugin.app, views, (view) => {
			const targets: MetaTarget[] = [{ id: null, label: "(view root)" }, ...flattenMetaFolders(view.root)];
			new MetaFolderSuggestModal(this.plugin.app, targets, (target) => {
				this.promoteAndPlace(path, isFolder, view, target.id);
			}).open();
		}).open();
	}

	// --- shared actions ------------------------------------------------------------------------

	/** Opens a unit. Every path here is a vault path looked up in the vault index, so only a real `TFile` is
	 * ever opened (F2). A block ref outside `Sources/` opens by `openLinkText`; a block ref in a source note
	 * opens its exact TFile with the subpath as view state, so a same-named note elsewhere can't win and no
	 * note is ever created. */
	private async openRef(ref: UnitRef, newTab = false): Promise<void> {
		// PR-13 (G14): a file of a GitHub or Drive source is fetched on every open (Tephra downloads it if it isn't
		// cached, or says where it is), then opened at the path Tephra returned. A folder opens its contents.
		const remote = ref.kind === "block" || !remoteSectionsOn(this.plugin) ? null : remoteOf(this.plugin).targetForPath(ref.path);
		if (remote !== null && remote.relPath !== "") {
			if (ref.kind === "folder") this.openRemoteContents(remote);
			else await this.openRemoteFile(remote, newTab);
			return;
		}
		if (ref.kind === "block") {
			if (skipsSourcesFolder(this.plugin.settings, Platform.isMobile) && isInSourcesFolder(ref.path)) {
				// G7: never `openLinkText` for a source note. Obsidian can't resolve a path through a Sources/ folder
				// link and would create a note there. Open the exact TFile; a missing one opens nothing (E5).
				const source = this.plugin.app.vault.getAbstractFileByPath(ref.path);
				if (source instanceof TFile) await openSourceBlock(this.plugin.app, source, ref.subpath, newTab);
				return;
			}
			this.plugin.app.workspace.openLinkText(`${ref.path}#${ref.subpath}`, "", newTab);
			return;
		}
		const file = this.plugin.app.vault.getAbstractFileByPath(ref.path);
		if (ref.kind === "folder" && file instanceof TFolder) {
			const note = findInterfaceNote(this.plugin.app, file, this.plugin.settings);
			if (note) await openTFile(this.plugin, note, newTab);
			return;
		}
		if (file instanceof TFile) await openTFile(this.plugin, file, newTab);
	}

	/** PR-13 (G14): "Cache downloaded files" on a remote source's header: `source.set_cache`, nothing else. */
	private async setRemoteCache(name: string, cache: boolean, kind: RemoteKind): Promise<void> {
		const services = this.remote.services();
		if (services === null) return;
		const answer = await setSourceCache(services.caller, name, cache);
		if (!answer.ok) {
			new Notice(`Atlas: couldn't change caching for ${name}: ${failureInWords(answer, kind)}`, 10_000);
			return;
		}
		services.refresh();
	}

	/** PR-13 (G14): opens one remote file: `unit.fetch`, then Obsidian's normal open at the returned path. */
	private async openRemoteFile(target: { source: string; kind: RemoteKind; relPath: string }, newTab: boolean): Promise<void> {
		const services = this.remote.services();
		if (services === null) return;
		const name = target.relPath.split("/").pop() ?? target.relPath;
		await services.opener.open({ source: target.source, kind: target.kind, relPath: target.relPath, name }, newTab);
	}

	/** PR-13 (G14): Module Contents of a remote folder, listed by Tephra one level at a time. Offline, a folder that is
	 * cached in the vault opens the vault's own Module Contents instead; one that isn't says so. */
	private openRemoteContents(target: { source: string; kind: RemoteKind; relPath: string }): void {
		const services = this.remote.services();
		if (services === null) return;
		// A folder of this source as a vault path (`Sources/<name>/<rel>`, or where a promoted source sits): what the
		// promote offer and `source.promote` are keyed by. Read live: the source list changes while the modal is open.
		const vaultPathOf = (relPath: string): string | null => {
			const root = sourceRootsOf(this.plugin).find((candidate) => candidate.name === target.source && candidate.remote !== undefined);
			if (root === undefined) return null;
			return relPath === "" ? root.vaultPath : `${root.vaultPath}/${relPath}`;
		};
		const modal: RemoteContentsModal = new RemoteContentsModal(this.plugin.app, {
			source: target.source,
			kind: target.kind,
			folder: target.relPath,
			title: target.relPath.split("/").pop() ?? target.source,
			list: (folder) => listRemoteFolder(services.caller, target.source, folder),
			open: (entry) => void services.opener.open({ source: target.source, kind: target.kind, relPath: entry.relPath, name: entry.name }, false),
			keep: services.keep,
			unfetchable: services.opener.unfetchable,
			isOnline: () => services.isOnline(),
			isDownloading: (id) => services.opener.isDownloading(id),
			onCloseCallback: () => {
				if (this.openRemoteModal === modal) this.openRemoteModal = null;
			},
			// PR-3 (F4): "Make its own source" on a folder row, and the modal following Tephra's snapshot.
			makeOwnSourceState: (relPath) => {
				const path = vaultPathOf(relPath);
				return path === null ? null : promoteOffer(this.plugin, path, "module-contents");
			},
			makeOwnSource: (relPath) => {
				const path = vaultPathOf(relPath);
				if (path !== null) void this.plugin.sourcePromoter.makeOwnSource(path);
			},
			// The source's own root is never "promoted" from inside its own modal (a promoted source's root is a root).
			isPromoted: (relPath) => {
				const path = relPath === "" ? null : vaultPathOf(relPath);
				return path !== null && isPromotedRootPath(path, sourceRootsOf(this.plugin)) !== null;
			},
			subscribe: (listener) => {
				const connection = this.plugin.tephraConnection;
				if (connection === undefined || connection === null) return () => {};
				const stops = [connection.onChange(() => listener("change")), connection.onCheck(() => listener("check"))];
				return () => stops.forEach((stop) => stop());
			},
		});
		this.openRemoteModal?.close();
		this.openRemoteModal = modal;
		modal.open();
	}

	private revealInNativeExplorer(path: string): void {
		this.plugin.app.workspace.getLeavesOfType("file-explorer")[0]?.setViewState({ type: "file-explorer" });
		const fileExplorer = this.plugin.app.workspace.getLeavesOfType("file-explorer")[0]?.view as unknown as {
			revealInFolder?: (file: TFile | TFolder) => void;
		};
		const file = this.plugin.app.vault.getAbstractFileByPath(path);
		if ((file instanceof TFile || file instanceof TFolder) && fileExplorer?.revealInFolder) fileExplorer.revealInFolder(file);
	}

	// --- PR 9 (issue 2): module row icon — opens Module Contents instead of inline fold/unfold ------

	/** Wires a module row's icon (closed↔open crossfade on hover, "View module contents" tooltip,
	 * click opens the modal), its hover-during-drag dwell timer (point 5), and — PR 12 — the icon's
	 * own drop zone for the one remaining real-disk-move gesture in this row. Shared by both the
	 * inbox and bucket unit-row renderers so the two surfaces can't drift apart. `iconEl` is emptied
	 * and rebuilt with the two stacked icons the crossfade needs.
	 *
	 * PR 12: the dwell timer and the plain-drop-to-file-in confirm flow both used to be wired to the
	 * whole `row` — grilled with Dan directly (Q3/Q11) and rescoped to the icon only, since the rest
	 * of the row now means "meta-nest as a child" instead (organizational only, no disk move). The
	 * icon is the one place left where dropping a file/block still physically files it into the
	 * module; everywhere else on the row falls through to `makeDropZone`'s own row-level listener. */
	private wireModuleRow(row: HTMLElement, iconEl: HTMLElement, folderPath: string): void {
		// PR 15 fix (Dan-found, discovered while grilling the next PR): this used to unconditionally
		// wipe `iconEl` and repopulate it with the closed/open folder-icon crossfade, silently
		// overwriting a status dot `renderRowIcon` had just rendered there — meaning a governed
		// module could never actually show its dot at all, contradicting PR 15's own core promise.
		// The dot's own visual is left alone when present; the tooltip/click/drag wiring below still
		// applies to `iconEl` either way, since none of it depends on the icon's current visual
		// content. (Click's "open contents" meaning is expected to change for dotted modules once
		// the next PR's click-to-change-status lands — that's this PR's own scope, not PR 15's.)
		const hasStatusDot = iconEl.hasClass("atlas-status-dot");
		if (!hasStatusDot) {
			iconEl.empty();
			iconEl.addClass("atlas-module-icon");
			setIcon(iconEl.createSpan({ cls: "atlas-icon-closed" }), "folder");
			setIcon(iconEl.createSpan({ cls: "atlas-icon-open" }), "folder-open");
			setTooltip(iconEl, "View module contents");
			iconEl.addEventListener("click", (evt) => {
				evt.stopPropagation();
				this.openModuleContentsModal(folderPath);
			});
		}
		// PR 16 (grilled): a governed module's icon *is* its status dot, whose own click (wired in
		// `renderRowIcon`) already means "change status" — plain click can't mean two things on the
		// same element, and Dan's own original behavior list never included plain-click-opens-
		// contents as a target for a dotted module in the first place. So the click/tooltip binding
		// above is skipped entirely here; "View module contents" moves to the row's right-click menu
		// instead (added unconditionally for folder refs in `showUnitMenu`, governed or not, so the
		// path doesn't change depending on state that can flip at any time). The drag-hold-to-open
		// dwell mechanic below is unaffected either way — it was never click-based.

		// PR-2 (G2): press and hold (500 ms) anywhere on the row opens Module Contents. The hold cancels on
		// release, drift past the slop, a drag start or a right-click, and a completed hold swallows the
		// click that follows — so it never also selects the row, opens its note or changes its status
		// (the status dot's own click). The drag-hold dwell below is drag-based and never overlaps it.
		attachLongPress(row, () => this.openModuleContentsModal(folderPath));

		let dwellTimer: number | undefined;
		const cancelDwell = () => {
			if (dwellTimer === undefined) return;
			window.clearTimeout(dwellTimer);
			dwellTimer = undefined;
			if (this.cancelActiveDwell === cancelDwell) {
				this.cancelActiveDwell = null;
				this.activeDwellRow = null;
			}
		};
		const startDwell = () => {
			if (!this.dragPayload || this.dragPayload.kind === "module-item" || dwellTimer !== undefined) return;
			this.cancelActiveDwell = cancelDwell;
			this.activeDwellRow = row;
			dwellTimer = window.setTimeout(() => {
				dwellTimer = undefined;
				this.cancelActiveDwell = null;
				this.activeDwellRow = null;
				this.openModuleContentsModalForDrag(folderPath);
			}, MODULE_HOVER_DWELL_MS);
		};
		iconEl.addEventListener("dragover", (evt) => {
			// PR-2: a module-item drag falls through to the row's own nest zone instead.
			if (!this.dragPayload || this.dragPayload.kind === "module-item") return;
			// PR-13 (F3): the icon is the disk-move zone; a remote source's folder, or a remote file dragged, is not one.
			if (inRemoteCache(this.plugin, folderPath) || inRemoteCache(this.plugin, this.singleDragRef(this.dragPayload)?.path ?? "")) return;
			evt.preventDefault();
			evt.stopPropagation();
			iconEl.addClass("atlas-drop-target");
			startDwell();
		});
		iconEl.addEventListener("dragleave", () => {
			iconEl.removeClass("atlas-drop-target");
			cancelDwell();
		});
		iconEl.addEventListener("drop", (evt) => {
			if (this.dragPayload?.kind === "module-item") return; // PR-2: bubbles to the row's own drop zone
			evt.preventDefault();
			evt.stopPropagation();
			iconEl.removeClass("atlas-drop-target");
			cancelDwell();
			const payload = this.dragPayload;
			this.dragPayload = null;
			if (!payload) return;
			const ref = this.singleDragRef(payload);
			if (ref && ref.kind !== "folder") void this.handleAddToModule(ref, folderPath);
		});
	}

	private trackModuleModal(modal: ModuleContentsModal): void {
		modal.setFilterText(this.filterText);
		this.openModuleModal = modal;
	}

	/** The callbacks both ways of opening Module Contents share. */
	private moduleModalCallbacks(folderPath: string): Omit<ModuleContentsModalCallbacks, "onCloseCallback" | "dropTarget"> {
		return {
			onOpenFile: (file) => void this.openRef({ kind: "file", path: file.path }),
			onRevealInNative: (path) => this.revealInNativeExplorer(path),
			onPromoteAndPlace: (path, isFolder) => this.promoteAndPlaceFlow(path, isFolder),
			isFolderExpanded: (path) => this.plugin.isModuleFolderExpanded(path),
			onToggleFolder: (path, expanded) => this.plugin.setModuleFolderExpanded(path, expanded),
			isItemHidden: (path) => this.plugin.isModuleItemHidden(path),
			hiddenBy: (path) => this.plugin.moduleHiddenBy(path),
			onToggleItemHidden: (path, hidden) => this.plugin.setModuleItemHidden(folderPath, path, hidden),
			isShowHidden: () => this.plugin.isShowHiddenInModule(this.plugin.viewsManager.getActiveViewId(), folderPath),
			onToggleShowHidden: (show) => this.plugin.setShowHiddenInModule(this.plugin.viewsManager.getActiveViewId(), folderPath, show),
			onPromoteToInbox: (path, isFolder) => this.promoteToInbox(path, isFolder),
			onItemDragStart: (path, isFolder) => this.startModuleItemDrag(path, isFolder),
			onItemDragEnd: () => this.endModuleItemDrag(),
			isPromotedRoot: (path) => getPromotedRoots().some((root) => root.vaultPath === path),
			makeOwnSourceState: (path) => promoteOffer(this.plugin, path, "module-contents"),
			onMakeOwnSource: (path) => void this.plugin.sourcePromoter.makeOwnSource(path),
		};
	}

	/** PR-2: opens the hierarchy popup for a row, under its chevron. Everything it changes goes through the views
	 * manager by row id (the row itself is re-rendered by the save), and only a Meta hierarchy is made or deleted. */
	private openHierarchyPopupFor(node: ViewNode, view: View, anchor: HTMLElement): void {
		const vm = this.plugin.viewsManager;
		const entryName = (id: string): string => vm.getHierarchyEntries(view.id, node.id).find((e) => e.id === id)?.name ?? "this hierarchy";
		// PR-12 (G8): a row a user-made Folder hierarchy lists carries one more entry, locked, standing for that hierarchy
		// on this row: its right-click holds the row's depth choices. It is not a hierarchy of the row, so it is never
		// switched to, renamed or deleted from here.
		const folderScope = node.ref?.kind === "folder" && node.folderSourceManaged ? vm.getFolderScopeOf(view.id, node) : undefined;
		const folderRowKeyOfNode = folderScope && node.ref ? folderRowKey(folderScope.source, node.ref.path) : undefined;
		const scopeEntryOf = (): HierarchyEntry[] =>
			folderScope && folderRowKeyOfNode !== undefined
				? [{ id: folderScope.hierarchyId, name: folderScope.name, type: "folder", shown: vm.getFolderDepth(view.id, folderScope.host.id, folderScope.hierarchyId, folderRowKeyOfNode).depth !== "off", locked: true }]
				: [];
		const scopeMenu = (): DiskDepthMenu | undefined =>
			folderScope && folderRowKeyOfNode !== undefined
				? diskDepthMenu(vm, view, folderDiskScope(folderScope, node), folderRowKeyOfNode)
				: undefined;
		openHierarchyPopup({
			anchor,
			getEntries: () => [...vm.getHierarchyEntries(view.id, node.id), ...scopeEntryOf()],
			onSwitch: (id) => {
				if (folderScope && id === folderScope.hierarchyId) return;
				vm.switchHierarchy(view.id, node.id, id);
			},
			// PR-12 (G8): a stored Folder hierarchy's entry on its own row has the depth of the hierarchy's root; the
			// locked one on a sub-folder row, the depth of that row.
			depthFor: (entry) => {
				if (entry.type !== "folder") return undefined;
				if (entry.locked) return scopeMenu();
				const found = vm.getSourceHierarchy(view.id, node.id, entry.id);
				const source = found?.holder.folderSource;
				if (!source) return undefined;
				return diskDepthMenu(vm, view, folderOwnScope(node, entry.id, entry.name, source), folderRootKey(source));
			},
			onCreate: () => this.openHierarchyModal(view, node, "create"),
			canEdit: (entry) => isSourceType(entry.type) && !entry.locked,
			onEdit: (id) => this.openHierarchyModal(view, node, "edit", id),
			validateRename: (id, name) => vm.validateHierarchyName(view.id, node.id, name, id),
			onRename: (id, name) => {
				if (vm.renameHierarchy(view.id, node.id, id, name).ok) void this.plugin.flushSave();
			},
			canDelete: (entry) => entry.type !== "disk" && !entry.locked,
			canRefresh: (entry) => isSourceType(entry.type) && !entry.locked,
			onRefresh: (id) => this.refreshHierarchyNow(view, node, id),
			// PR-6 (G21): Show hidden / Hide hidden on the Disk entry's right-click, per module per view. Plugin data only;
			// the tree is repainted because the plugin's setter only schedules the save.
			// PR-7 (G7): the module's own Disk offers One level (the default) and All levels, never Off, and no Reset.
			diskDepth: node.ref?.kind === "folder" ? diskDepthMenu(vm, view, diskScopeOf(node), node.ref.path) : undefined,
			diskShowHidden: node.ref?.kind === "folder" ? {
						isOn: () => this.plugin.isShowHiddenInModule(view.id, node.ref!.path),
						set: (show) => {
							this.plugin.setShowHiddenInModule(view.id, node.ref!.path, show);
							this.queueRender();
						},
					} : undefined,
			onDelete: (id) => {
				const entry = vm.getHierarchyEntries(view.id, node.id).find((e) => e.id === id);
				if (!entry || entry.type === "disk") return;
				// A second Delete on the same hierarchy while its confirmation is open does nothing.
				const pendingKey = `${view.id}:${node.id}:${id}`;
				if (hierarchyDeletesPending.has(pendingKey)) return;
				const sourceImpact = isSourceType(entry.type) ? vm.describeHierarchyDelete(view.id, node.id, id) : null;
				const impact = vm.hierarchyDeleteImpact(view.id, node.id, id);
				if (!impact) return;
				const run = (): void => {
					hierarchyDeletesPending.delete(pendingKey);
					const result = vm.deleteHierarchy(view.id, node.id, id);
					for (const removedId of result?.removedNodeIds ?? []) this.plugin.forgetDeviceLocalSourceState(removedId);
					// PR-11 (G4): the deleted data source's own device-local leftovers go with it.
					if (result?.headersKey !== undefined) this.plugin.apiHeadersStore.delete(result.headersKey);
					if (result?.pathKey !== undefined) this.plugin.folderSourcePathStore.delete(result.pathKey);
					void this.plugin.flushSave();
				};
				if (sourceImpact) {
					// PR-11 (G4): a sourced hierarchy always asks, with the counts. Cancel (or closing the dialog) changes nothing.
					hierarchyDeletesPending.add(pendingKey);
					new ConfirmModal(this.plugin.app, hierarchyDeleteConfirmMessage(entryName(id), sourceImpact), "Delete", run, () => hierarchyDeletesPending.delete(pendingKey)).open();
					return;
				}
				if (impact.items + impact.folders === 0) {
					run();
					return;
				}
				const parts = [`${impact.items} ${impact.items === 1 ? "item goes" : "items go"} back to the inbox`];
				if (impact.folders > 0) parts.push(`${impact.folders} ${impact.folders === 1 ? "Folder is" : "Folders are"} removed with it`);
				hierarchyDeletesPending.add(pendingKey);
				new ConfirmModal(this.plugin.app, `Delete the hierarchy '${entryName(id)}'? ${parts.join(", and ")}.`, "Delete", run, () => hierarchyDeletesPending.delete(pendingKey)).open();
			},
		});
	}

	/** PR-11 (G11): Refresh now on a data-source hierarchy's right-click in the popup, for all four types. The same
	 * refresh the row menu's entry ran, with the hierarchy itself as the holder, so another source hierarchy of the row is
	 * not touched. On mobile an API refresh shows the notice instead of fetching (cached rows only). */
	private refreshHierarchyNow(view: View, node: ViewNode, hierarchyId: string): void {
		const found = this.plugin.viewsManager.getSourceHierarchy(view.id, node.id, hierarchyId);
		if (!found) return;
		const { holder } = found;
		if (holder.type === "api") {
			if (Platform.isMobile) {
				new Notice("Refreshing isn't available on mobile — showing cached rows.");
				return;
			}
			this.refreshApiSource(view, found.node, "manual", holder);
		} else if (holder.type === "csv") {
			this.refreshCsvSource(view, found.node, "manual", holder);
		} else if (holder.type === "markdown-table") {
			this.refreshMarkdownTableSource(view, found.node, "manual", holder);
		} else {
			this.refreshFolderSource(view, found.node);
		}
	}

	/** PR-10: the modal behind the popup's + and its Edit... entry. It resolves `true` when a hierarchy was made or
	 * saved (the popup comes back), `false` when the modal was cancelled or closed. Only plugin data changes: a
	 * hierarchy is a name, a type and a config, and nothing here writes to a note, a folder or the vault. */
	private openHierarchyModal(view: View, node: ViewNode, mode: "create" | "edit", hierarchyId?: string): Promise<boolean> {
		const vm = this.plugin.viewsManager;
		const existing = hierarchyId !== undefined ? vm.getSourceHierarchy(view.id, node.id, hierarchyId) : undefined;
		if (mode === "edit" && !existing) return Promise.resolve(false);
		return new Promise((resolve) => {
			let saved = false;
			const row = existing?.node ?? node;
			const holder = existing?.holder;
			const headersKey = holder ? sourceStoreKey(row, holder) : row.id;
			const modal: ApiSourceModal = new ApiSourceModal(
				this.plugin.app,
				holder?.apiSource ?? null,
				holder?.apiSource ? this.plugin.apiHeadersStore.get(headersKey) : [],
				() => {},
				holder?.folderSource ?? null,
				holder?.folderSource?.location === "outside" ? this.plugin.folderSourcePathStore.get(row.id) ?? "" : "",
				holder?.csvSource ?? null,
				holder?.markdownTableSource ?? null,
				{
					mode,
					name: holder?.name ?? "",
					validateName: (name) => {
						const check = vm.validateHierarchyName(view.id, node.id, name, hierarchyId);
						return check.valid ? null : check.message;
					},
					submit: async (result, isOpen) => {
						const answer = mode === "create" ? await this.createHierarchyFromModal(view, node, result, isOpen) : await this.saveHierarchyFromModal(view, node, hierarchyId ?? "", result);
						if (answer === null) saved = true;
						return answer;
					},
					onClosed: () => {
						this.openHierarchyModals = this.openHierarchyModals.filter((m) => m !== modal);
						resolve(saved);
					},
				}
			);
			this.openHierarchyModals.push(modal);
			modal.open();
		});
	}

	/** Create: Meta is made at once; a sourced type is fetched into a draft first and only added to the row when that
	 * worked, so a failed fetch, a closed modal or a refused name leaves nothing behind (no hierarchy, no headers, no path). */
	private async createHierarchyFromModal(view: View, node: ViewNode, result: HierarchyModalResult, isOpen: () => boolean): Promise<string | null> {
		const vm = this.plugin.viewsManager;
		if (result.type === "meta") {
			const created = vm.createHierarchy(view.id, node.id, result.name, "meta");
			if (!created.ok) return created.message;
			void this.plugin.flushSave();
			return null;
		}
		const draft = newSourceHierarchy(result.name, result.type);
		const facet = draftSourceFacet(`draft-${draft.id}`, draft);
		if (result.type === "api") {
			draft.apiSource = result.source;
			if (Platform.isMobile) return "Fetching isn't available on mobile.";
			await this.plugin.apiSourceController.refresh(facet, result.source, result.headers, () => {}, { requestImpl: obsidianRequestImpl, trigger: "manual", confirmDelete: () => Promise.resolve("dismissed") });
		} else if (result.type === "csv") {
			draft.csvSource = result.source;
			await this.plugin.csvSourceController.refresh(facet, result.source, () => {}, { vault: this.plugin.app.vault, trigger: "manual", confirmDelete: () => Promise.resolve("dismissed") });
		} else if (result.type === "markdown-table") {
			draft.markdownTableSource = result.source;
			await this.plugin.markdownTableSourceController.refresh(facet, result.source, () => {}, { vault: this.plugin.app.vault, trigger: "manual", confirmDelete: () => Promise.resolve("dismissed") });
		} else {
			draft.folderSource = result.source;
		}
		// The modal was closed while the fetch or the file read ran: make nothing.
		if (!isOpen()) return null;
		if (result.type !== "folder" && draft.apiCache?.ok !== true) {
			const reason = draft.apiCache?.error ?? "Nothing could be read from this source";
			new Notice(`Atlas: ${reason}`);
			return reason;
		}
		const created = vm.createSourcedHierarchy(view.id, node.id, draft);
		if (!created.ok) return created.message;
		if (result.type === "api") this.plugin.apiHeadersStore.set(created.key, result.headers);
		if (result.type === "folder" && result.source.location === "outside" && result.outsidePath) this.plugin.folderSourcePathStore.set(node.id, result.outsidePath);
		void this.plugin.flushSave();
		if (result.type === "folder") this.refreshFolderSource(view, node);
		return null;
	}

	/** Edit: the name (by the rename rule), then the config of this hierarchy alone, then a refresh by its Fill mode.
	 * The type is fixed. No other hierarchy of the row is read or written. */
	private async saveHierarchyFromModal(view: View, node: ViewNode, hierarchyId: string, result: HierarchyModalResult): Promise<string | null> {
		const vm = this.plugin.viewsManager;
		const found = vm.getSourceHierarchy(view.id, node.id, hierarchyId);
		if (!found) return "This hierarchy no longer exists";
		if (result.type === "meta" || result.type !== found.holder.type) return "The type of a hierarchy can't be changed";
		if (found.holder.name !== result.name) {
			const renamed = vm.renameHierarchy(view.id, node.id, hierarchyId, result.name);
			if (!renamed.ok) return renamed.message;
		}
		const key = sourceStoreKey(found.node, found.holder);
		if (result.type === "api") {
			this.plugin.apiHeadersStore.set(key, result.headers);
			vm.setApiSource(view.id, node.id, result.source, hierarchyId);
			this.refreshApiSource(view, found.node, "manual", found.holder);
		} else if (result.type === "csv") {
			vm.setCsvSource(view.id, node.id, result.source, hierarchyId);
			this.refreshCsvSource(view, found.node, "manual", found.holder);
		} else if (result.type === "markdown-table") {
			vm.setMarkdownTableSource(view.id, node.id, result.source, hierarchyId);
			this.refreshMarkdownTableSource(view, found.node, "manual", found.holder);
		} else {
			vm.setFolderSource(view.id, node.id, result.source, hierarchyId);
			if (result.source.location === "outside" && result.outsidePath) this.plugin.folderSourcePathStore.set(node.id, result.outsidePath);
			else this.plugin.folderSourcePathStore.delete(node.id);
			this.refreshFolderSource(view, found.node);
		}
		void this.plugin.flushSave();
		return null;
	}

	private openModuleContentsModal(folderPath: string): void {
		const folder = this.plugin.app.vault.getAbstractFileByPath(folderPath);
		const remote = remoteSectionsOn(this.plugin) ? remoteOf(this.plugin).targetForPath(folderPath) : null;
		if (remote !== null && remote.relPath !== "" && (this.remote.isOnline() || !(folder instanceof TFolder))) {
			this.openRemoteContents(remote);
			return;
		}
		if (!(folder instanceof TFolder)) return;
		const modal: ModuleContentsModal = new ModuleContentsModal(this.plugin.app, folder, {
			...this.moduleModalCallbacks(folderPath),
			onCloseCallback: () => {
				if (this.openModuleModal === modal) this.openModuleModal = null;
			},
		});
		this.trackModuleModal(modal);
		modal.open();
	}

	/** Opened via the hover-during-drag dwell timer only — every folder shown (including the
	 * module's own root) is a live drop target for whatever's still being dragged, and dropping
	 * anywhere in it skips the usual confirm dialog (`handleAddToModule`'s `skipConfirm`). */
	private openModuleContentsModalForDrag(folderPath: string): void {
		const folder = this.plugin.app.vault.getAbstractFileByPath(folderPath);
		const payload = this.dragPayload;
		if (!(folder instanceof TFolder) || !payload) return;
		const ref = this.singleDragRef(payload);
		if (!ref || ref.kind === "folder") return; // only files/blocks are moveable into a module (see handleDrop)
		const modal: ModuleContentsModal = new ModuleContentsModal(this.plugin.app, folder, {
			...this.moduleModalCallbacks(folderPath),
			dropTarget: { onDrop: (targetFolderPath) => void this.handleAddToModule(ref, targetFolderPath, true) },
			onCloseCallback: () => {
				if (this.openModuleModal === modal) this.openModuleModal = null;
				this.dragPayload = null; // the drag gesture is considered resolved once this modal closes
			},
		});
		this.trackModuleModal(modal);
		modal.open();
	}

	/** PR-3 (G3): the one way a Module Contents item reaches the inbox's "added" state, shared by the
	 * menu item and the drop on the Inbox. An item that is already a manual promotion is left alone, so
	 * `addedItems` never gains a second entry for something `manualPromotions` already holds; one
	 * that is already added is a no-op inside `markAdded`. In-memory only: the caller saves. */
	private addModuleItemToInbox(ref: UnitRef): void {
		const { unitIndex } = this.plugin;
		if (unitIndex.getManualPromotions().some((manual) => unitRefsEqual(manual, ref))) return;
		unitIndex.markAdded(ref);
	}

	/** PR-2 (G2): "Promote to inbox" on a Module Contents item. Marks it "added" (the terminal inbox
	 * state, same as the "+" button), saves at once and redraws; plugin data only, nothing on disk. */
	private promoteToInbox(path: string, isFolder: boolean): void {
		const ref: UnitRef = isFolder ? { kind: "folder", path } : { kind: "file", path };
		this.addModuleItemToInbox(ref);
		void this.plugin.flushSave();
		void this.render();
	}

	/** PR-2 (G2): an item row in Module Contents started dragging — arms the Inbox/view drop zones. */
	private startModuleItemDrag(path: string, isFolder: boolean): void {
		this.moduleDragCommitted = false;
		this.dragPayload = { kind: "module-item", ref: isFolder ? { kind: "folder", path } : { kind: "file", path } };
	}

	/** PR-2 (G2): the item drag is over. Disarms the drop zones; returns whether a drop zone took the
	 * item (`handleDrop` sets the flag), so the modal knows to close. A drag that ended anywhere else
	 * returns false having changed nothing. */
	private endModuleItemDrag(): boolean {
		const committed = this.moduleDragCommitted;
		this.moduleDragCommitted = false;
		if (this.dragPayload?.kind === "module-item") this.dragPayload = null;
		return committed;
	}

	private async copyLink(ref: UnitRef): Promise<void> {
		const file = this.plugin.app.vault.getAbstractFileByPath(ref.path);
		let link = "";
		if (ref.kind === "block" && file instanceof TFile) {
			link = this.plugin.app.fileManager.generateMarkdownLink(file, "", `#${ref.subpath}`);
		} else if (ref.kind === "folder" && file instanceof TFolder) {
			const note = findInterfaceNote(this.plugin.app, file, this.plugin.settings);
			if (note) link = this.plugin.app.fileManager.generateMarkdownLink(note, "");
		} else if (file instanceof TFile) {
			link = this.plugin.app.fileManager.generateMarkdownLink(file, "");
		}
		if (link) await navigator.clipboard.writeText(link);
	}

	// --- active-file tracking + keyboard ---------------------------------------------------------

	private setPlacementTooltip(row: HTMLElement, ref: UnitRef): void {
		const placements = this.plugin.viewsManager.getPlacements(ref);
		if (placements.length === 0) return;
		const text = placements.map((p) => [p.viewName, ...p.path].join(" › ")).join("\n");
		setTooltip(row, text);
	}

	/** PR-1.F1 (G1, G3-G8, F6): re-applied after every render, and separately on `file-open`/
	 * `active-leaf-change` (which never re-render — the fence (F1) is no scroll/fold/view-switch on
	 * open, so this never does more than toggle `is-active` classes on whatever rows are already in
	 * the DOM). Walks every rendered row that carries a ref (`data-ref-key` — a meta/Folder row never
	 * does, G6) and asks the pure `matchesActiveFile` whether that row stands for the open note.
	 * `getActiveFile()` keeps the last file while focus moves into Atlas or a non-note leaf (E2),
	 * exactly like the native file explorer. No selector is ever built from the open file's path —
	 * every existing `[data-ref-key]` row is read via its own dataset string and compared with plain
	 * `===`, so a path with selector/regex characters (`Draft [v2].md`, `#`, quotes...) needs no
	 * escaping and can't be read as a selector (the added special-character case). */
	private updateActiveHighlight(root?: HTMLElement): void {
		const container = root ?? (this.containerEl.children[1] as HTMLElement);
		container.querySelectorAll(".atlas-row.is-active").forEach((el) => el.removeClass("is-active"));
		// PR-1.F2 (G9): read live, not cached — clears every highlight and returns before adding any
		// when off, so the setting is the single source of truth this method itself enforces (hiding
		// via CSS alone would not satisfy this).
		if (!this.plugin.settings.highlightOpenNote) return;
		const activeFilePath = this.plugin.app.workspace.getActiveFile()?.path ?? null;
		if (!activeFilePath) return;
		container.querySelectorAll<HTMLElement>("[data-ref-key]").forEach((row) => {
			// G7: a missing or filtered-out row never highlights, even if its stale ref happens to
			// read the same as the open file's path.
			if (row.classList.contains("atlas-missing") || row.classList.contains("atlas-filtered-out")) return;
			const key = row.dataset.refKey ?? "";
			const ref = parseUnitRefKey(key);
			if (!ref) return;
			const isOutsideManaged = row.dataset.outsideManaged === "true";
			let interfaceNotePath: string | null = null;
			if (ref.kind === "folder" && !isOutsideManaged) {
				// G4/Added: honours the alternate interface-note names setting via the real
				// `findInterfaceNote`, same lookup every other module-row caller uses; a folder that
				// no longer exists, or has no interface note, resolves to null and never throws.
				const folder = this.plugin.app.vault.getAbstractFileByPath(ref.path);
				if (folder instanceof TFolder) interfaceNotePath = findInterfaceNote(this.plugin.app, folder, this.plugin.settings)?.path ?? null;
			}
			// R5: `parseUnitRefKey`'s guess at a block ref's `path` can be wrong when the subpath
			// itself contains '#' (`[[Ideas#H1#H2]]` promotes subpath `'H1#H2'`, key
			// `'block:Ideas.md#H1#H2'`) — splitting at either the first or the last '#' is ambiguous
			// on the string alone. `activeFilePath` is exactly the context needed to settle it: by
			// construction (`unitRefKey`), a block ref's path equals `activeFilePath` iff the raw key
			// starts with `block:<activeFilePath>#`, whatever further '#'s the subpath holds. Rewrite
			// `ref.path` to that known-correct value before handing it to the one matching rule, so
			// `matchesActiveFile` stays the single place that decides and every other kind's
			// (unambiguous) path still flows straight through unchanged.
			const effectiveRef = ref.kind === "block" ? { ...ref, path: key.startsWith(`block:${activeFilePath}#`) ? activeFilePath : ref.path } : ref;
			if (matchesActiveFile({ activeFilePath, ref: effectiveRef, interfaceNotePath, isOutsideManaged })) row.addClass("is-active");
		});
	}

	private handleRowKeydown(evt: KeyboardEvent, node: ViewNode, view: View): void {
		// Atlas-18 (G3/E13): Enter with no modifier runs a module's or Folder's Click action (a Folder had no
		// Enter behaviour before). With an action, a plain Enter never opens the module's note, and a held key
		// does not repeat the run. Enter with a modifier opens the note instead (PR-1 R1). Space, Delete, F2
		// and Escape, and Enter on a row with no action, are handled below.
		const enterAction = clickActionForEnter(evt, node, () => this.isOutsideManagedUnit(view, node));
		if (enterAction) {
			evt.preventDefault();
			if (!hasModifier(evt)) {
				if (!evt.repeat) this.runClickAction(node, enterAction);
			} else if (node.type === "unit" && node.ref) {
				// PR-1 R1 (PR-3): Enter with a modifier never runs the action; it opens the module's note, as
				// Enter did before the action existed. (A Folder has no note, so it does nothing.)
				void this.openRef(node.ref);
			}
			return;
		}
		// R9(c): same reasoning as the row's click handler — an Outside-Vault-managed row's `ref.path`
		// is root-relative, not a vault path, so Enter must no-op here too rather than opening (or
		// creating) a same-named vault-root file/module.
		if (evt.key === "Enter" && node.type === "unit" && node.ref && !this.isOutsideManagedUnit(view, node)) {
			evt.preventDefault();
			void this.openRef(node.ref);
		} else if (evt.key === " " && (node.type === "meta" || childrenOf(node).length > 0 || nodeHasApiRows(node) || showsHierarchy(node))) {
			// PR 12: keyboard parity for the new unit-node chevrons — same fold/unfold toggle meta
			// folders already had, now also reachable without a mouse for a unit that's gained
			// meta-nested children. PR-1 R5: a unit with source rows but no children is foldable too,
			// same as PR-1 (G11c)'s renderFoldableChildren gate.
			evt.preventDefault();
			this.plugin.viewsManager.setNodeCollapsed(view.id, node.id, !node.collapsed);
		} else if (evt.key === "Delete") {
			evt.preventDefault();
			// PR 20: if the focused row is part of an active multi-selection, Delete removes every
			// *unit* currently selected (same restriction the single-row case already had — meta
			// folders delete via a distinct, different operation, `deleteMetaFolder`, that promotes
			// their children rather than a plain "remove"), not just the one row that happened to
			// have keyboard focus — same "drag moves the whole selection" spirit, applied to the one
			// other batch-shaped action this view already had.
			if (this.selectedBucketNodeIds.has(node.id) && this.selectedBucketNodeIds.size > 1) {
				// PR-1 (G15b): one confirm for the whole selection when any of it holds a live source.
				const units = [...this.selectedBucketNodeIds]
					.map((id) => this.findNodeAnywhere(view.root, id)?.node)
					.filter((n): n is ViewNode => n?.type === "unit");
				this.removeUnitsFromView(view.id, units, () => {
					this.selectedBucketNodeIds.clear();
					void this.render();
				});
			} else if (node.type === "unit") {
				// PR 13: removes this exact focused row, not every duplicate of the same unit that might
				// also be placed elsewhere in this view. PR-1 (G15b): a sourced unit confirms first.
				this.removeUnitsFromView(view.id, [node]);
			}
		} else if (evt.key === "F2" && node.type === "meta") {
			evt.preventDefault();
			new TextPromptModal(this.plugin.app, "Rename folder", node.label ?? "", (label) => {
				this.plugin.viewsManager.renameMetaFolder(view.id, node.id, label);
			}).open();
		} else if (evt.key === "Escape" && (this.selectedBucketNodeIds.size > 0 || this.selectedInboxRefKeys.size > 0)) {
			evt.preventDefault();
			this.selectedBucketNodeIds.clear();
			this.selectedInboxRefKeys.clear();
			this.selectionAnchor = null;
			this.selectionAnchorScope = null;
			void this.render();
		}
	}
}
