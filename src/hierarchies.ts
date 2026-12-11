import { type ApiItemState, type DiskRowState, type Hierarchy, type HierarchyDepth, type HierarchyType, rewritePathString, type SortFields, type SourceFields, type StatusGovernance, type UnitRef, type ViewNode } from "./types";
import { isHierarchyDepth } from "./hierarchy-depth";

/**
 * The one module that knows how a row stores its children (PR-1 of "Hierarchies per item").
 *
 * A row holds a list of hierarchies (`ViewNode.hierarchies`), each with its own child list and, for a
 * data-source hierarchy, the source's config, cache and per-row state. Everything else in the plugin
 * reads and writes a row's children, and its data-source fields, through the functions here, so a later
 * change to the stored shape touches this file and `hierarchy-migration.ts` only. The static scan in
 * `tests/unit/hierarchy-readers.test.ts` fails on a direct read outside this module.
 *
 * Two kinds of "which list" exist, and callers must pick the right one:
 *  - the SHOWN hierarchy (`childrenOf`, `mutableChildren`, `shownFieldsOf`): what the row displays and
 *    where a hand placement lands. Rendering and placement use it.
 *  - EVERY hierarchy (`hierarchyListOf`, `allChildLists`): every stored child list of the row, shown or
 *    not. Tree walks that must not miss a row (ref rewrites, "is this unit placed", managed-row
 *    reconciliation, removal) use these, so a row in a hierarchy that is not currently shown still counts.
 *
 * Legacy tolerance: a row that still has the pre-hierarchies shape (an own `children` array and the
 * source fields on the row itself, no `hierarchies`) is read and written in place, as one implicit
 * hierarchy. `migrateHierarchies` converts stored data on load, so real data is never in that shape
 * afterwards, with one exception: if the one-time backup cannot be written the migration is skipped and
 * the old data stays loaded in the old shape (and keeps being saved in it, without the version key).
 * Callers handed hand-built rows in the old shape (older tests) work for the same reason.
 */

export const HIERARCHIES_VERSION = 1;

export const META_HIERARCHY_NAME = "Meta";

/** The shown id that means "this module shows its Disk hierarchy". Disk is derived from the folder, never stored
 * as a `Hierarchy`; only the choice of showing it is stored, as the row's `shownHierarchyId`. */
export const DISK_HIERARCHY_ID = "disk";
export const DISK_HIERARCHY_NAME = "Disk";

/** The display name a data-source hierarchy gets, after its type. */
export const SOURCE_HIERARCHY_NAMES: Record<Exclude<HierarchyType, "meta" | "disk">, string> = {
	folder: "Folder",
	api: "API",
	"markdown-table": "Markdown Table",
	csv: "CSV",
};

/** A child list and the source fields stored next to it: a `Hierarchy`, or a legacy row itself. */
export interface HierarchyLike extends SourceFields, SortFields {
	children: ViewNode[];
}

type LegacyShaped = { children?: unknown } & SourceFields;

const EMPTY_CHILDREN: readonly ViewNode[] = Object.freeze([]) as readonly ViewNode[];

function generateHierarchyId(): string {
	return `h-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isLegacy(node: ViewNode): boolean {
	return !node.hierarchies && Array.isArray((node as LegacyShaped).children);
}

/** The row in its pre-hierarchies shape, as one implicit hierarchy. */
function legacyHolder(node: ViewNode): HierarchyLike {
	return node as unknown as HierarchyLike;
}

/** The four data-source types a hierarchy can hold. */
export type SourceKind = "folder" | "api" | "markdown-table" | "csv";

export function isSourceType(type: HierarchyType): type is SourceKind {
	return type === "folder" || type === "api" || type === "markdown-table" || type === "csv";
}

/** The type a source config on `fields` makes its hierarchy, by the precedence the load sanitiser uses
 * (folder, then api, then csv, then markdown table). `undefined` when none is set. */
export function sourceTypeOf(fields: SourceFields): "folder" | "api" | "markdown-table" | "csv" | undefined {
	if (fields.folderSource) return "folder";
	if (fields.apiSource) return "api";
	if (fields.csvSource) return "csv";
	if (fields.markdownTableSource) return "markdown-table";
	return undefined;
}

/** Every hierarchy a row stores (a legacy row counts as one implicit hierarchy). */
export function hierarchyListOf(node: ViewNode): HierarchyLike[] {
	if (node.hierarchies) return node.hierarchies;
	return isLegacy(node) ? [legacyHolder(node)] : [];
}

/** A module: a unit row whose ref is a real folder. Only a module has a Disk hierarchy. */
export function isModuleNode(node: ViewNode): boolean {
	return node.type === "unit" && node.ref?.kind === "folder";
}

/** Whether the row shows its Disk hierarchy (a module whose shown id is `DISK_HIERARCHY_ID`). */
export function isDiskShown(node: ViewNode): boolean {
	return node.shownHierarchyId === DISK_HIERARCHY_ID && isModuleNode(node);
}

/** The hierarchy a row shows: its `shownHierarchyId`, else its Meta hierarchy, else its first. */
export function shownHierarchyOf(node: ViewNode): HierarchyLike | undefined {
	if (isDiskShown(node)) return undefined; // Disk has no stored child list: until a later PR fills it, it shows nothing
	const list = node.hierarchies;
	if (!list) return isLegacy(node) ? legacyHolder(node) : undefined;
	if (list.length === 0) return undefined;
	return list.find((h) => h.id === node.shownHierarchyId) ?? list.find((h) => h.type === "meta") ?? list[0];
}

/** The shown hierarchy's children, read-only: an empty frozen list when the row has none, so a stray
 * `push` throws instead of being lost. Writers use `mutableChildren`. */
export function childrenOf(node: ViewNode): ViewNode[] {
	return shownHierarchyOf(node)?.children ?? (EMPTY_CHILDREN as ViewNode[]);
}

/** Every child list the row stores, shown or not, each one a live array a caller may splice. */
export function allChildLists(node: ViewNode): ViewNode[][] {
	return hierarchyListOf(node).map((h) => h.children);
}

/** The child lists a Duplicate copies, in stored order: every hierarchy's except a stored Disk hierarchy, which
 * is intrinsic to the row and derived again for the copy. An original and its clone line up list by list. */
export function copiedChildLists(node: ViewNode): ViewNode[][] {
	return hierarchyListOf(node)
		.filter((h) => (h as Partial<Hierarchy>).type !== "disk")
		.map((h) => h.children);
}

/** Every child of the row across every hierarchy, as a new array: the shown hierarchy's rows first, then the
 * others' in stored order. What a removal lifts one level (as before hierarchies, nothing under a removed
 * row is dropped), and what a read that must see every row uses. A caller must not splice the result. */
export function flatChildren(node: ViewNode): ViewNode[] {
	const shown = shownHierarchyOf(node);
	const out: ViewNode[] = shown ? [...shown.children] : [];
	for (const h of hierarchyListOf(node)) if (h !== shown) out.push(...h.children);
	return out;
}

/** Whether the row has any child in any hierarchy. */
export function hasAnyChild(node: ViewNode): boolean {
	return hierarchyListOf(node).some((h) => h.children.length > 0);
}

/** The shown hierarchy's children, for a write. A row with no hierarchy gets its Meta hierarchy now
 * (created lazily, on first placement). A row whose only hierarchy is a data-source one takes the
 * placement into that hierarchy's list, as it did before hierarchies (a source's rows and hand-placed
 * rows shared one list); PR-1 adds no way to choose another hierarchy. */
export function mutableChildren(node: ViewNode): ViewNode[] {
	// A placement while Disk is shown: Disk takes no hand placement (a later PR refuses the drop with a notice), so
	// until then the row goes back to showing its Meta hierarchy, where the placement lands, rather than the item
	// leaving the inbox into a list that is not on screen.
	if (isDiskShown(node)) delete node.shownHierarchyId;
	const shown = shownHierarchyOf(node);
	if (shown) return shown.children;
	if (!node.hierarchies) {
		const legacy = node as LegacyShaped;
		if (legacy.children !== undefined && !Array.isArray(legacy.children)) delete legacy.children; // malformed, replaced
		if (Array.isArray(legacy.children)) return legacy.children as ViewNode[];
	}
	return ensureMetaHierarchy(node).children;
}

/** PR-13 (G12): the live child list of the row's stored Meta hierarchy `hierarchyId`, shown or not, for a write that
 * names its hierarchy (the MCP arranging tools). It never changes which hierarchy the row shows. `undefined` when
 * the row has no such hierarchy or it is not a Meta one (a sourced hierarchy takes no hand placement; Disk is never
 * stored), so a caller cannot write into the wrong list by mistake. */
export function metaChildrenOf(node: ViewNode, hierarchyId: string): ViewNode[] | undefined {
	const h = node.hierarchies?.find((candidate) => candidate.id === hierarchyId);
	return h && h.type === "meta" ? h.children : undefined;
}

/** Replaces the shown hierarchy's children (see `mutableChildren` for where that is). */
export function setChildren(node: ViewNode, children: ViewNode[]): void {
	const shown = shownHierarchyOf(node);
	if (shown) {
		shown.children = children;
		return;
	}
	if (children.length === 0) return;
	ensureMetaHierarchy(node).children = children;
}

/** The row's Meta hierarchy, created when absent. It needs no shown id: a row shows its Meta hierarchy by
 * default. A legacy row is its own Meta hierarchy. */
export function ensureMetaHierarchy(node: ViewNode): HierarchyLike {
	if (isLegacy(node)) return legacyHolder(node);
	const existing = node.hierarchies?.find((h) => h.type === "meta");
	if (existing) return existing;
	const meta: Hierarchy = { id: generateHierarchyId(), name: META_HIERARCHY_NAME, type: "meta", children: [] };
	if (!node.hierarchies) {
		node.hierarchies = [];
		moveSort(node, meta);
	}
	node.hierarchies.push(meta);
	return meta;
}

/** The row's data-source hierarchy: the one whose type is a source type, shown or not. At most one
 * exists in PR-1. A legacy row is its own. `undefined` when the row has none. */
export function sourceHierarchyOf(node: ViewNode): HierarchyLike | undefined {
	if (isLegacy(node)) return legacyHolder(node);
	return node.hierarchies?.find((h) => isSourceType(h.type));
}

function hasStaticRows(h: SourceFields): boolean {
	return Boolean(h.apiItemOrder && h.apiItemOrder.length > 0) || Boolean(h.apiItemState && Object.keys(h.apiItemState).length > 0);
}

/** Every data-source hierarchy the row stores, shown or not, in stored order (a legacy row is its own one). */
export function sourceHierarchiesOf(node: ViewNode): HierarchyLike[] {
	if (isLegacy(node)) return [legacyHolder(node)];
	return (node.hierarchies ?? []).filter((h) => isSourceType(h.type));
}

/** The row's Folder-source hierarchy, the one whose `folderSource` is set (a row has at most one: the Folder engine
 * reconciles managed rows under one owner id). `sourceHierarchyOf` is the FIRST source hierarchy, which on a row that
 * also holds an API, CSV or Markdown Table hierarchy beside it may be another one. */
export function folderSourceHierarchyOf(node: ViewNode): HierarchyLike | undefined {
	return hierarchyListOf(node).find((h) => h.folderSource !== undefined);
}

/** The row's Folder source config, from whichever of its hierarchies holds one. */
export function folderSourceOf(node: ViewNode): SourceFields["folderSource"] {
	return folderSourceHierarchyOf(node)?.folderSource;
}

/** The device-local key (API headers) of a data-source hierarchy. A hierarchy made with the + modal is `deviceKeyed`
 * and has its own key (the row's id plus its own), so two sourced hierarchies on one row never share a token and
 * the key survives another hierarchy leaving the row. Any other (a migrated one, or one the old row-level data-source modal
 * made) keeps the row's id, which is what its headers were stored under before hierarchies. Never synced. */
export function sourceStoreKey(node: ViewNode, holder: HierarchyLike): string {
	if (isLegacy(node)) return node.id;
	return (holder as Partial<Hierarchy>).deviceKeyed === true ? `${node.id}${STORE_KEY_SEPARATOR}${(holder as Hierarchy).id}` : node.id;
}

/** What separates a row's id from a hierarchy's id in a device-local store key. */
export const STORE_KEY_SEPARATOR = "#";

/** True when `key` is the row's own device-local key or one of its hierarchies'. */
export function isStoreKeyOfNode(key: string, nodeId: string): boolean {
	return key === nodeId || key.startsWith(`${nodeId}${STORE_KEY_SEPARATOR}`);
}

/** A row that reads as holding only `holder`'s source, for the source controllers (API, CSV, Markdown Table), which
 * work through `sourceFieldsOf(node)` and key their in-flight refreshes by `node.id`. It is the row itself when
 * `holder` is the row's first data-source hierarchy and keys by the row's id (every row with one source, as before),
 * else a copy whose one hierarchy is `holder` and whose id is the holder's device-local key. Whatever the controller
 * writes lands on `holder` itself, since the copy shares it. */
export function sourceFacet(node: ViewNode, holder: HierarchyLike): ViewNode {
	if (isLegacy(node)) return node;
	const key = sourceStoreKey(node, holder);
	if (key === node.id && holder === sourceHierarchyOf(node)) return node;
	return { ...node, id: key, hierarchies: [holder as Hierarchy] };
}

/** A made-up row that holds only `draft`, so a source can be fetched into a hierarchy that is not on a row yet.
 * Nothing about it is stored; `key` only has to be unique while the fetch runs. */
export function draftSourceFacet(key: string, draft: Hierarchy): ViewNode {
	return { id: key, type: "meta", hierarchies: [draft] } as ViewNode;
}

/** The fields the row's connection dot and tooltip read: those of the shown hierarchy when it is a live API, CSV or
 * Markdown Table source, else of the row's first such source, else `sourceFieldsOf`'s. */
export function connectionFieldsOf(node: ViewNode): SourceFields {
	const live = (h: SourceFields): boolean => h.apiSource !== undefined || h.csvSource !== undefined || h.markdownTableSource !== undefined;
	const shown = shownHierarchyOf(node);
	if (shown && live(shown)) return shown;
	return hierarchyListOf(node).find(live) ?? sourceFieldsOf(node);
}

/** The source fields of the hierarchy that holds the row `itemId` (a placeholder row lives on the hierarchy that
 * shows it), else `sourceFieldsOf`'s: a click, an override or a command on an API row reads the source of ITS
 * hierarchy, never another one's on the same item. */
export function itemSourceFieldsOf(node: ViewNode, itemId: string): SourceFields {
	return itemHolderOf(node, itemId) ?? sourceFieldsOf(node);
}

/** Adds `draft` (a data-source hierarchy with its config, and its fetched rows) to the row, shown, and marks it
 * `deviceKeyed` when the row already holds another data-source hierarchy. `undefined` for a legacy row (it is its own one hierarchy). The caller has already checked the
 * name. A row with no hierarchy yet gets `draft` as its first and takes the row's sort. */
export function addSourcedHierarchy(node: ViewNode, draft: Hierarchy): Hierarchy | undefined {
	if (isLegacy(node) || !isSourceType(draft.type)) return undefined;
	// The first data-source hierarchy of a row keeps the row's id as its device-local key, what every row with one
	// source has always used (so the row menu's entries find its headers). Only one that joins another has its own.
	if (sourceHierarchiesOf(node).length > 0) draft.deviceKeyed = true;
	else delete draft.deviceKeyed;
	if (!node.hierarchies) {
		node.hierarchies = [];
		moveSort(node, draft);
	}
	node.hierarchies.push(draft);
	node.shownHierarchyId = draft.id;
	return draft;
}

/** A blank data-source hierarchy of `type` named `name`, with a new id and no config. */
export function newSourceHierarchy(name: string, type: "folder" | "api" | "markdown-table" | "csv"): Hierarchy {
	return { id: generateHierarchyId(), name, type, children: [] };
}

/** The data-source fields (config, cache, per-row state) of the row's data-source hierarchy. A fresh
 * empty object when it has none, so reads need no null check; a write into that object goes nowhere, which
 * is what a refresh that outlived its source's removal should do. Config and refresh code uses this: a
 * source keeps refreshing whichever hierarchy the row shows. */
export function sourceFieldsOf(node: ViewNode): SourceFields {
	if (isLegacy(node)) return legacyHolder(node);
	return sourceHierarchyOf(node) ?? {};
}

/** The source fields of the hierarchy the row SHOWS: what rendering reads for a source's rows, dot and
 * static placeholder rows. For a row showing its Meta hierarchy while a source sits beside it, this is
 * Meta's own fields, so the source's rows are not displayed. A fresh empty object when nothing is shown. */
export function shownFieldsOf(node: ViewNode): SourceFields {
	return shownHierarchyOf(node) ?? {};
}

/** The row's data-source hierarchy for a write, created when absent as a `type` hierarchy and made
 * shown (the user just set a source on it, and it is the only way to see its rows). Rows left behind as
 * static source rows on the row's Meta hierarchy (older data with no source) move across with it, so a
 * re-added source keeps them. A legacy row is its own. */
export function ensureSourceFields(node: ViewNode, type: "folder" | "api" | "markdown-table" | "csv"): SourceFields {
	if (isLegacy(node)) return legacyHolder(node);
	const existing = sourceHierarchyOf(node);
	if (existing) {
		const h = existing as Hierarchy;
		if (h.type !== type && h.name === SOURCE_HIERARCHY_NAMES[h.type as keyof typeof SOURCE_HIERARCHY_NAMES]) h.name = SOURCE_HIERARCHY_NAMES[type];
		h.type = type;
		node.shownHierarchyId = h.id;
		return existing;
	}
	const created: Hierarchy = { id: generateHierarchyId(), name: SOURCE_HIERARCHY_NAMES[type], type, children: [] };
	if (!node.hierarchies) {
		node.hierarchies = [];
		moveSort(node, created);
	}
	const meta = node.hierarchies.find((h) => h.type === "meta");
	if (meta && hasStaticRows(meta)) {
		created.apiItemState = meta.apiItemState;
		created.apiItemOrder = meta.apiItemOrder;
		delete meta.apiItemState;
		delete meta.apiItemOrder;
	}
	node.hierarchies.push(created);
	node.shownHierarchyId = created.id;
	return created;
}

/** The data-source hierarchy's children (what a Folder source reconciles into): a live list, or a frozen
 * empty one when the row has no data-source hierarchy. */
export function sourceChildren(node: ViewNode): ViewNode[] {
	const h = sourceHierarchyOf(node);
	return h ? h.children : (EMPTY_CHILDREN as ViewNode[]);
}

/** A child list plus the hierarchy that stores it, for a walk that needs both (managed-row hosts). */
export interface ChildListEntry {
	list: ViewNode[];
	holder: HierarchyLike;
}

export function childListEntries(node: ViewNode): ChildListEntry[] {
	return hierarchyListOf(node).map((holder) => ({ list: holder.children, holder }));
}

/** Every descendant row of `nodes` in every hierarchy of every row, depth first. Terminates on a
 * repeated row object (hand-built cyclic data), so a cycle never loops. */
export function walkTree(nodes: ViewNode[], visit: (node: ViewNode, list: ViewNode[], index: number) => void | boolean): void {
	const seen = new Set<ViewNode>();
	const go = (list: ViewNode[]): boolean => {
		for (let i = 0; i < list.length; i++) {
			const node = list[i];
			if (seen.has(node)) continue;
			seen.add(node);
			if (visit(node, list, i) === true) return true;
			for (const child of allChildLists(node)) if (go(child)) return true;
		}
		return false;
	};
	go(nodes);
}

/** True when the row holds a live data source (any type). */
export function hasSource(node: ViewNode): boolean {
	return sourceTypeOf(sourceFieldsOf(node)) !== undefined;
}

/** Whether `h` is an empty Meta hierarchy that carries nothing worth storing: one still named "Meta" (the name
 * placement gives it) while the row has no other hierarchy. A hierarchy the user named, or one that sits beside
 * another, was made on purpose (the + modal, Rename) and stays when it is empty; a lazily created Meta that a
 * removal emptied does not. */
function isDisposableMeta(node: ViewNode, h: Hierarchy): boolean {
	if (h.type !== "meta" || h.children.length > 0 || hasStaticRows(h)) return false;
	return h.name === META_HIERARCHY_NAME && (node.hierarchies?.length ?? 0) <= 1;
}

/** Drops what a row should not store: a disposable empty Meta hierarchy (see `isDisposableMeta`), an empty
 * `hierarchies` list, and a `shownHierarchyId` that no longer names a hierarchy (Disk is not stored, so its id
 * is kept on a module). Run before a save, so "rows with no children store nothing" holds in `data.json`
 * whatever removals happened. Walks every hierarchy of every row. A legacy row is left as it is. */
export function pruneEmptyHierarchies(nodes: ViewNode[]): void {
	walkTree(nodes, (node) => {
		const list = node.hierarchies;
		if (!list) return;
		const kept = list.filter((h) => !isDisposableMeta(node, h));
		const keepsShown = isDiskShown(node);
		if (kept.length === 0) {
			// The row goes back to having no hierarchy, so the sort the dropped Meta carried is the row's own again.
			for (const dropped of list) if (dropped.sortMode !== undefined || dropped.sortReverse !== undefined) moveSort(dropped, node);
			delete node.hierarchies;
			if (!keepsShown) delete node.shownHierarchyId;
			return;
		}
		if (kept.length !== list.length) node.hierarchies = kept;
		if (node.shownHierarchyId && !keepsShown && !kept.some((h) => h.id === node.shownHierarchyId)) delete node.shownHierarchyId;
	});
}

const STORED_TYPES: readonly string[] = ["meta", "folder", "api", "markdown-table", "csv"];

/** Load-time repair of a row's hierarchy list, which comes from free-form JSON: a non-array list, entries
 * that are not objects or lack an id, a name, a stored type (`disk` is never stored, so it counts as
 * unknown) or a `children` array, and repeated ids are dropped or defaulted rather than thrown on. A row
 * left with no hierarchy loses the key; a shown id that names nothing is dropped. Unknown extra fields on
 * the row and on its hierarchies are kept. */
export function sanitizeHierarchyShape(node: ViewNode): void {
	sanitizeRowState(node);
	sanitizeDepth(node);
	if (node.hierarchies === undefined) {
		if (node.shownHierarchyId !== undefined && typeof node.shownHierarchyId !== "string") delete node.shownHierarchyId;
		return;
	}
	if (!Array.isArray(node.hierarchies)) {
		delete node.hierarchies;
		delete node.shownHierarchyId;
		return;
	}
	const ids = new Set<string>();
	const kept: Hierarchy[] = [];
	for (const raw of node.hierarchies as unknown[]) {
		if (!raw || typeof raw !== "object") continue;
		const h = raw as Partial<Hierarchy>;
		if (typeof h.id !== "string" || h.id === "" || ids.has(h.id)) continue;
		if (typeof h.type !== "string" || !STORED_TYPES.includes(h.type)) continue;
		if (!Array.isArray(h.children)) h.children = [];
		if (h.deviceKeyed !== undefined && (h.deviceKeyed !== true || !isSourceType(h.type))) delete h.deviceKeyed;
		if (typeof h.name !== "string" || h.name === "") h.name = h.type === "meta" ? META_HIERARCHY_NAME : SOURCE_HIERARCHY_NAMES[h.type as keyof typeof SOURCE_HIERARCHY_NAMES];
		ids.add(h.id);
		kept.push(h as Hierarchy);
	}
	const diskShown = isDiskShown(node);
	if (kept.length === 0) {
		delete node.hierarchies;
		if (!diskShown) delete node.shownHierarchyId;
		return;
	}
	node.hierarchies = kept;
	if (node.shownHierarchyId !== undefined && !diskShown && !ids.has(node.shownHierarchyId)) delete node.shownHierarchyId;
}

/** Every source field a hierarchy (or a legacy row) can carry. */
export const SOURCE_KEYS = [
	"apiSource",
	"apiCache",
	"apiItemState",
	"apiItemOrder",
	"apiAwaitingConfirmation",
	"folderSource",
	"csvSource",
	"markdownTableSource",
] as const satisfies readonly (keyof SourceFields)[];

/** Removes every source field from `holder`: what a copy needs before it takes its own. */
export function stripSourceFields(holder: SourceFields): void {
	for (const key of SOURCE_KEYS) delete holder[key];
}

/** A new, unique hierarchy id. */
export function newHierarchyId(): string {
	return generateHierarchyId();
}

/** Gives `clone` (made as `{ ...node }`) its own copy of `node`'s hierarchy data: each hierarchy with a new id,
 * its children made by `cloneChild` and its source fields by `cloneFields`, and the shown id and depth map
 * re-keyed to the new ids. A row still in the pre-hierarchies shape is copied in that shape. Nothing is shared
 * with `node` afterwards. */
export function cloneHierarchyData(
	node: ViewNode,
	clone: ViewNode,
	cloneChild: (child: ViewNode) => ViewNode,
	cloneFields: (fields: SourceFields) => SourceFields
): void {
	// `clone` was made as `{ ...node }`, which shares the Disk stores by reference: an own copy each, so changing a
	// depth or a Disk row's state on one row never changes the other's. Depth is keyed by hierarchy id; Disk's id is
	// fixed and a stored hierarchy's is re-keyed below.
	if (node.depth) clone.depth = copyDepth(node.depth, new Map());
	if (node.rowState) clone.rowState = copyRowState(node.rowState);
	if (!node.hierarchies) {
		if (node.diskSort) clone.diskSort = { ...node.diskSort };
		if (!isLegacy(node)) return;
		const holder = legacyHolder(clone);
		holder.children = legacyHolder(node).children.map(cloneChild);
		stripSourceFields(holder);
		Object.assign(holder, cloneFields(legacyHolder(node)));
		return;
	}
	const idMap = new Map<string, string>();
	// Disk is intrinsic to a row, not copied: a stored Disk hierarchy (a later PR keeps Disk-row state there) is left
	// behind, and a module's duplicate derives its own Disk from the same folder. Showing Disk is kept.
	let showsDisk = isDiskShown(node);
	clone.hierarchies = node.hierarchies
		.filter((h) => {
			if (h.type !== "disk") return true;
			if (node.shownHierarchyId === h.id) showsDisk = true;
			return false;
		})
		.map((h) => {
			const id = generateHierarchyId();
			idMap.set(h.id, id);
			const copy: Hierarchy = { ...h, id, children: h.children.map(cloneChild) };
			stripSourceFields(copy);
			return Object.assign(copy, cloneFields(h));
		});
	if (clone.hierarchies.length === 0) delete clone.hierarchies;
	if (showsDisk) clone.shownHierarchyId = DISK_HIERARCHY_ID;
	else if (node.shownHierarchyId !== undefined) {
		// The clone shows the hierarchy at the same position as the original's, found through the new ids.
		const mapped = idMap.get(node.shownHierarchyId);
		if (mapped) clone.shownHierarchyId = mapped;
		else delete clone.shownHierarchyId;
	}
	if (node.diskSort) clone.diskSort = { ...node.diskSort };
	if (node.depth) clone.depth = copyDepth(node.depth, idMap);
}

function copyDepth(depth: NonNullable<ViewNode["depth"]>, idMap: Map<string, string>): NonNullable<ViewNode["depth"]> {
	const out: NonNullable<ViewNode["depth"]> = {};
	for (const [hid, byRow] of Object.entries(depth)) out[idMap.get(hid) ?? hid] = { ...byRow };
	return out;
}

function copyRowState(rowState: NonNullable<ViewNode["rowState"]>): NonNullable<ViewNode["rowState"]> {
	const out: NonNullable<ViewNode["rowState"]> = {};
	for (const [hid, byPath] of Object.entries(rowState)) {
		const rows: Record<string, DiskRowState> = {};
		for (const [path, state] of Object.entries(byPath)) rows[path] = { ...state, ...(state.noteRef ? { noteRef: { ...state.noteRef } } : {}) };
		out[hid] = rows;
	}
	return out;
}

/** The hierarchy (or legacy row) whose `apiItemState` holds the row `itemId`. Placeholder rows live on the
 * hierarchy that shows them, so an item setter finds the holder by id rather than assuming the shown one. */
export function itemHolderOf(node: ViewNode, itemId: string): HierarchyLike | undefined {
	return hierarchyListOf(node).find((h) => h.apiItemState !== undefined && Object.prototype.hasOwnProperty.call(h.apiItemState, itemId));
}

/** After load-time sanitising dropped an unusable source config (there is no user action that clears one: a data
 * source goes only with its hierarchy): a source hierarchy that no longer holds any source
 * config goes back to being ordinary hand-placed rows. Its children and static rows keep showing as they did,
 * so nothing visible changes: they are merged into the row's Meta hierarchy when one exists, and the hierarchy
 * itself becomes the Meta hierarchy otherwise. A legacy row (the row is its own hierarchy) needs nothing. */
export function releaseSourceHierarchy(node: ViewNode): void {
	const list = node.hierarchies;
	if (!list) return;
	const h = list.find((x) => isSourceType(x.type) && sourceTypeOf(x) === undefined);
	if (!h) return;
	const meta = list.find((x) => x.type === "meta");
	if (!meta) {
		h.type = "meta";
		if (h.name === SOURCE_HIERARCHY_NAMES.api || h.name === SOURCE_HIERARCHY_NAMES.folder || h.name === SOURCE_HIERARCHY_NAMES.csv || h.name === SOURCE_HIERARCHY_NAMES["markdown-table"]) h.name = META_HIERARCHY_NAME;
		return;
	}
	meta.children.push(...h.children);
	if (h.apiItemState) {
		meta.apiItemState = { ...(meta.apiItemState ?? {}), ...h.apiItemState };
		meta.apiItemOrder = [...(meta.apiItemOrder ?? []), ...(h.apiItemOrder ?? []).filter((id) => !(meta.apiItemOrder ?? []).includes(id))];
	}
	node.hierarchies = list.filter((x) => x !== h);
	if (node.shownHierarchyId === h.id) node.shownHierarchyId = meta.id;
}

/** Whether a row draws a normal, foldable chevron because of the hierarchy it shows, even with nothing under it:
 * a module showing Disk, or a row showing a Meta hierarchy that was made on purpose and is still empty. A row
 * with children or source rows is foldable without this (the callers check those too). A row with no hierarchy
 * is not: it gets the hover-only chevron slot instead. */
export function showsHierarchy(node: ViewNode): boolean {
	if (isDiskShown(node)) return true;
	if (!node.hierarchies) return false;
	const shown = shownHierarchyOf(node);
	return node.hierarchies.some((h) => h === shown && h.type === "meta");
}

// --- sort: per hierarchy (PR-3 of "Hierarchies per item") ---

/** Moves `from`'s sort onto `to` (unless `to` already has one) and clears it from `from`. */
function moveSort(from: SortFields, to: SortFields): void {
	if (to.sortMode === undefined && to.sortReverse === undefined) {
		if (from.sortMode !== undefined) to.sortMode = from.sortMode;
		if (from.sortReverse !== undefined) to.sortReverse = from.sortReverse;
	}
	delete from.sortMode;
	delete from.sortReverse;
}

/** Whether `node` stores its list sort on a hierarchy (or on the Disk slot) rather than on the row itself. */
function sortIsPerHierarchy(node: ViewNode): boolean {
	return isDiskShown(node) || (node.hierarchies !== undefined && shownHierarchyOf(node) !== undefined);
}

/** The object that holds the sort of the list the row shows: the shown hierarchy, or `diskSort` while Disk is
 * shown, or the row itself when it has no hierarchy (then the sort is just its own, as before hierarchies) or is
 * still in the old shape. `undefined` for Disk with nothing stored yet. */
function sortHolderOf(node: ViewNode): SortFields | undefined {
	if (isDiskShown(node)) return node.diskSort;
	return sortIsPerHierarchy(node) ? shownHierarchyOf(node) : node;
}

/** The sort (mode and Reverse) of the list the row shows now. Sort children… is per hierarchy: switching the shown
 * hierarchy switches this. A copy, never the stored object. */
export function sortFieldsOf(node: ViewNode): SortFields {
	const holder = sortHolderOf(node);
	const out: SortFields = {};
	if (holder?.sortMode !== undefined) out.sortMode = holder.sortMode;
	if (holder?.sortReverse !== undefined) out.sortReverse = holder.sortReverse;
	return out;
}

/** A sort change: a key present with `undefined` clears that field. */
export type SortFieldsPatch = { [K in keyof SortFields]?: SortFields[K] | undefined };

/** Writes the sort of the list the row shows now; a key present in `patch` with `undefined` clears it. Touches no
 * other hierarchy. */
export function setSortFields(node: ViewNode, patch: SortFieldsPatch): void {
	const apply = (target: SortFields): void => {
		for (const key of ["sortMode", "sortReverse"] as const) {
			if (!(key in patch)) continue;
			if (patch[key] === undefined) delete target[key];
			else (target as Record<string, unknown>)[key] = patch[key];
		}
	};
	if (isDiskShown(node)) {
		const target: SortFields = { ...node.diskSort };
		apply(target);
		if (target.sortMode === undefined && target.sortReverse === undefined) delete node.diskSort;
		else node.diskSort = target;
		return;
	}
	apply(sortHolderOf(node) ?? node);
}

/** The governor as the sort code must read it: for a row, its own fields with the sort of the hierarchy it shows
 * (a wrapper that reads everything else, including the status fields and the id, from the row, so a status
 * governor is still read from the nodes whichever hierarchy is shown). The view root and a row with no hierarchy
 * come back unchanged. Read-only: a write goes through `setSortFields`. */
export function withShownSort<T extends StatusGovernance>(governor: T): T {
	const node = governor as unknown as ViewNode;
	if ((node.type !== "meta" && node.type !== "unit") || !sortIsPerHierarchy(node)) return governor;
	const sort = sortFieldsOf(node);
	return Object.create(governor, {
		sortMode: { value: sort.sortMode, enumerable: true, writable: true, configurable: true },
		sortReverse: { value: sort.sortReverse, enumerable: true, writable: true, configurable: true },
	}) as T;
}

/** A plain copy of the row's governance with the shown hierarchy's sort in place of the row's own, for a modal
 * that edits a copy and sends its changes back as patches. */
export function governanceSnapshot(node: ViewNode): StatusGovernance {
	const copy: StatusGovernance & Partial<ViewNode> = { ...node };
	if (sortIsPerHierarchy(node)) {
		delete copy.sortMode;
		delete copy.sortReverse;
		Object.assign(copy, sortFieldsOf(node));
	}
	return copy;
}

/** A row that has a hierarchy keeps no sort of its own. Data written before sort became per hierarchy has the
 * sort on the row, and it reads as the sort of the hierarchy the row shows, so nothing re-sorts visibly. Run on
 * load; idempotent. */
export function claimRowSorts(nodes: ViewNode[]): void {
	walkTree(nodes, (node) => {
		if (node.sortMode === undefined && node.sortReverse === undefined) return;
		if (!sortIsPerHierarchy(node)) return;
		if (isDiskShown(node)) {
			const slot: SortFields = node.diskSort ?? {};
			moveSort(node, slot);
			if (slot.sortMode !== undefined || slot.sortReverse !== undefined) node.diskSort = slot;
			return;
		}
		const shown = shownHierarchyOf(node);
		if (shown) moveSort(node, shown);
	});
}

// --- removal: one rule (PR-3 of "Hierarchies per item") ---

/** What removing a row does to what is under it, decided by the hierarchy the row shows. */
export interface RemovalPlan {
	/** Rows that go into the removed row's old slot, in order: the shown Meta hierarchy's rows. */
	lifted: ViewNode[];
	/** Top rows of every Meta hierarchy that does not lift (not shown, or nothing lifts), with its name: they go
	 * back to the inbox with everything under them (an Atlas Folder in them is only arrangement and is lost). */
	toInbox: { name: string; rows: ViewNode[] }[];
	/** Top rows of every sourced hierarchy: deleted, with their statuses and notes and what is placed under them. */
	sourceRows: ViewNode[];
	/** The rows of sourced hierarchies that have no node (API, CSV and Markdown Table rows, and a Folder source's
	 * "not found" placeholders): deleted with the hierarchy. */
	syntheticRows: ApiItemState[];
	/** The row shows Disk (or stores a Disk hierarchy): nothing lifts and its rows, which are mirrors of the folder
	 * and not placed anywhere, are dropped. */
	diskDropped: boolean;
}

/** The rule for removing a row (Remove from view, the Delete key, drag to the inbox, a missing row's Remove,
 * Delete folder and the MCP `remove_node` all use it):
 *  - with a Meta hierarchy shown, its rows lift into the row's slot in order; the rows of every other Meta
 *    hierarchy go back to the inbox;
 *  - with a sourced hierarchy or Disk shown, nothing lifts: every Meta hierarchy's rows go to the inbox, source
 *    rows are deleted and Disk is dropped;
 *  - a row that sits in a sourced hierarchy of its parent (`inSourcedList`) lifts nothing either, because its slot
 *    is inside a sourced list, where nothing hand-placed may sit; its Meta rows go to the inbox.
 * A row still in the pre-hierarchies shape is one list and lifts all of it, as it always did. */
export function planRemoval(node: ViewNode, inSourcedList: boolean): RemovalPlan {
	const plan: RemovalPlan = { lifted: [], toInbox: [], sourceRows: [], syntheticRows: [], diskDropped: false };
	if (isLegacy(node)) {
		plan.lifted = [...legacyHolder(node).children];
		return plan;
	}
	const shown = shownHierarchyOf(node);
	// Whether Disk is the shown hierarchy is settled before the walk, so a stored Disk hierarchy that is not
	// shown cannot stop a shown Meta hierarchy later in the list from lifting: it only marks Disk as dropped.
	const diskShown = isDiskShown(node) || (shown as Hierarchy | undefined)?.type === "disk";
	plan.diskDropped = diskShown;
	for (const h of node.hierarchies ?? []) {
		if (h.type === "disk") {
			plan.diskDropped = true;
		} else if (isSourceType(h.type)) {
			plan.sourceRows.push(...h.children);
			for (const state of Object.values(h.apiItemState ?? {})) plan.syntheticRows.push(state);
		} else if (h === shown && !inSourcedList && !diskShown) {
			plan.lifted = [...h.children];
		} else if (h.children.length > 0) {
			plan.toInbox.push({ name: h.name, rows: [...h.children] });
		}
	}
	return plan;
}

/** `rows` and every row under them, in every hierarchy, each once. */
export function subtreeOf(rows: ViewNode[]): ViewNode[] {
	const out: ViewNode[] = [];
	walkTree(rows, (node) => void out.push(node));
	return out;
}

/** Whether any hierarchy of the row (shown or not) holds a data source. What the device-local headers and
 * Outside-Vault paths, which are keyed by the row, belong to. */
export function hasAnySource(node: ViewNode): boolean {
	return hierarchyListOf(node).some((h) => sourceTypeOf(h) !== undefined);
}

/** Whether any hierarchy of the row holds a Folder source. */
export function hasAnyFolderSource(node: ViewNode): boolean {
	return hierarchyListOf(node).some((h) => h.folderSource !== undefined);
}

/** One line of the hierarchy popup. */
export interface HierarchyEntry {
	id: string;
	name: string;
	type: HierarchyType;
	/** The hierarchy the row shows now. */
	shown: boolean;
	/** Disk: a fixed name, and no rename, delete or edit. */
	locked: boolean;
}

/** The popup's entries in popup order: Disk first (modules only), then the stored hierarchies in creation
 * order. A row still in the pre-hierarchies shape lists none: it is one implicit hierarchy with no name. */
export function hierarchyEntriesOf(node: ViewNode): HierarchyEntry[] {
	const entries: HierarchyEntry[] = [];
	if (isModuleNode(node)) {
		entries.push({ id: DISK_HIERARCHY_ID, name: DISK_HIERARCHY_NAME, type: "disk", shown: isDiskShown(node), locked: true });
	}
	const shown = shownHierarchyOf(node);
	for (const h of node.hierarchies ?? []) entries.push({ id: h.id, name: h.name, type: h.type, shown: h === shown, locked: false });
	return entries;
}

/** Whether the row stores its children in the old, pre-hierarchies shape (so no hierarchy can be added to it). */
export function isLegacyRow(node: ViewNode): boolean {
	return isLegacy(node);
}

/** Adds a blank Meta hierarchy named `name` at the end of the row's list (creation order). Does not change
 * which hierarchy the row shows. `undefined` for a row in the old shape. */
export function addMetaHierarchy(node: ViewNode, name: string): Hierarchy | undefined {
	if (isLegacy(node)) return undefined;
	const created: Hierarchy = { id: generateHierarchyId(), name, type: "meta", children: [] };
	if (!node.hierarchies) {
		node.hierarchies = [];
		moveSort(node, created);
	}
	node.hierarchies.push(created);
	return created;
}

/** Renames a stored hierarchy. `false` when the row has no hierarchy with that id (Disk is never stored). */
export function renameStoredHierarchy(node: ViewNode, id: string, name: string): boolean {
	const target = node.hierarchies?.find((h) => h.id === id);
	if (!target) return false;
	target.name = name;
	return true;
}

/** Makes the row show the hierarchy `id`: a stored hierarchy, or Disk on a module. `false` for anything else. */
export function showHierarchy(node: ViewNode, id: string): boolean {
	if (id === DISK_HIERARCHY_ID) {
		if (!isModuleNode(node)) return false;
		node.shownHierarchyId = DISK_HIERARCHY_ID;
		return true;
	}
	if (!node.hierarchies?.some((h) => h.id === id)) return false;
	node.shownHierarchyId = id;
	return true;
}

/** Removes the stored hierarchy `id` and returns it. When it was the shown one, the row shows the first
 * remaining hierarchy in popup order (stored order); with none left the row has no hierarchy and no shown id,
 * and a module does not flip to Disk. Deleting a hierarchy that is not shown leaves the shown choice alone,
 * Disk included. `undefined` when there is no such hierarchy. */
export function removeStoredHierarchy(node: ViewNode, id: string): Hierarchy | undefined {
	const list = node.hierarchies;
	const index = list ? list.findIndex((h) => h.id === id) : -1;
	if (!list || index < 0) return undefined;
	const removed = list[index];
	const wasShown = shownHierarchyOf(node) === removed;
	list.splice(index, 1);
	// PR-12 (E5): the hierarchy's own depth and row state go with it; a Disk beside it keeps its own slices.
	dropHierarchySlices(node, id);
	if (list.length === 0) {
		delete node.hierarchies;
		if (!isDiskShown(node)) delete node.shownHierarchyId;
	} else if (wasShown) {
		node.shownHierarchyId = list[0].id;
	}
	return removed;
}

/** PR-12 (E5): removes the depth map and the row state a hierarchy stored on the row, and leaves every other hierarchy's
 * (Disk's included) as it was. An emptied map is dropped, so a row with nothing left stores nothing. */
function dropHierarchySlices(node: ViewNode, id: string): void {
	if (node.depth && Object.prototype.hasOwnProperty.call(node.depth, id)) {
		delete node.depth[id];
		if (Object.keys(node.depth).length === 0) delete node.depth;
	}
	if (node.rowState && Object.prototype.hasOwnProperty.call(node.rowState, id)) {
		delete node.rowState[id];
		if (Object.keys(node.rowState).length === 0) delete node.rowState;
	}
}

/** What is under a hierarchy: the unit rows (items that return to the inbox when it goes) and Folder rows
 * (Atlas folders, which are only arrangement and are lost with it), counted through every nested hierarchy. */
export function hierarchyContents(h: { children: ViewNode[] }): { items: number; folders: number; nodes: ViewNode[] } {
	let items = 0;
	let folders = 0;
	const nodes: ViewNode[] = [];
	walkTree(h.children, (node) => {
		nodes.push(node);
		if (node.type === "unit") items++;
		else folders++;
	});
	return { items, folders, nodes };
}

/** The stored hierarchy `id` of the row, for a read (counting what is in it). */
export function storedHierarchyOf(node: ViewNode, id: string): HierarchyLike | undefined {
	return node.hierarchies?.find((h) => h.id === id);
}

/** The type of the stored hierarchy `id` of the row (never Disk), or `undefined` when there is none. */
export function storedTypeOf(node: ViewNode, id: string): HierarchyType | undefined {
	return node.hierarchies?.find((h) => h.id === id)?.type;
}

// --- Disk row state (PR-5 of "Hierarchies per item") ---
//
// A Disk row is derived from the module's folder on every render and has no `ViewNode`. What it holds worth keeping
// (a status, a note, a fold state) lives on the module row as `rowState[DISK_HIERARCHY_ID][filePath]`. A row nobody
// has touched has no entry, so an untouched Disk stores nothing.

function isUnitRefShape(raw: unknown): raw is UnitRef {
	if (!raw || typeof raw !== "object") return false;
	const ref = raw as { kind?: unknown; path?: unknown; subpath?: unknown };
	if (typeof ref.path !== "string") return false;
	if (ref.kind === "file" || ref.kind === "folder") return true;
	return ref.kind === "block" && typeof ref.subpath === "string";
}

/** `data.json` is free-form: keeps only well-formed entries of `rowState` and drops the rest (and any entry or map
 * left empty), so a hand-edited or corrupt value never throws later. An entry for a path that no longer exists is
 * well-formed and stays: it is an inert ref, not an error. */
export function sanitizeRowState(node: ViewNode): void {
	const raw = node.rowState as unknown;
	if (raw === undefined) return;
	const kept: Record<string, Record<string, DiskRowState>> = {};
	if (raw && typeof raw === "object" && !Array.isArray(raw)) {
		for (const [hid, byPath] of Object.entries(raw as Record<string, unknown>)) {
			if (!byPath || typeof byPath !== "object" || Array.isArray(byPath)) continue;
			const rows: Record<string, DiskRowState> = {};
			for (const [path, value] of Object.entries(byPath as Record<string, unknown>)) {
				if (path === "" || !value || typeof value !== "object" || Array.isArray(value)) continue;
				const v = value as Partial<Record<keyof DiskRowState, unknown>>;
				const clean: DiskRowState = {};
				if (typeof v.explicitStatusId === "string" && v.explicitStatusId !== "") clean.explicitStatusId = v.explicitStatusId;
				if (isUnitRefShape(v.noteRef)) clean.noteRef = v.noteRef;
				if (v.collapsed === true) clean.collapsed = true;
				if (Object.keys(clean).length > 0) rows[path] = clean;
			}
			if (Object.keys(rows).length > 0) kept[hid] = rows;
		}
	}
	if (Object.keys(kept).length > 0) node.rowState = kept;
	else delete node.rowState;
}

/** What the row for `path` holds in hierarchy `hierarchyId` (Disk unless said otherwise; PR-12: a Folder hierarchy keeps
 * the state of the rows it derives under a sub-folder the same way), or `undefined` for an untouched row. */
export function diskRowStateOf(node: ViewNode, path: string, hierarchyId: string = DISK_HIERARCHY_ID): DiskRowState | undefined {
	const byPath = node.rowState?.[hierarchyId];
	return byPath && Object.prototype.hasOwnProperty.call(byPath, path) ? byPath[path] : undefined;
}

/** Every path that has a stored Disk row entry, present on disk or not. */
export function diskRowPaths(node: ViewNode): string[] {
	return Object.keys(node.rowState?.[DISK_HIERARCHY_ID] ?? {});
}

/** Sets or clears fields of the Disk row `path`'s state (a key set to `undefined` is cleared). The entry is created
 * on the first field that holds something and removed again when nothing is left, so an untouched row (or one put
 * back to its defaults) stores nothing. `true` when anything changed. */
export function patchDiskRowState(node: ViewNode, path: string, patch: Partial<Record<keyof DiskRowState, DiskRowState[keyof DiskRowState] | undefined>>, hierarchyId: string = DISK_HIERARCHY_ID): boolean {
	const before = diskRowStateOf(node, path, hierarchyId);
	const next: DiskRowState = { ...(before ?? {}) };
	for (const key of Object.keys(patch) as (keyof DiskRowState)[]) {
		const value = patch[key];
		if (value === undefined || value === false) delete next[key];
		else (next as Record<string, unknown>)[key] = value;
	}
	if (JSON.stringify(before ?? {}) === JSON.stringify(next)) return false;
	if (Object.keys(next).length === 0) {
		const byPath = node.rowState?.[hierarchyId];
		if (byPath) delete byPath[path];
		if (byPath && Object.keys(byPath).length === 0) delete node.rowState![hierarchyId];
		if (node.rowState && Object.keys(node.rowState).length === 0) delete node.rowState;
		return true;
	}
	node.rowState ??= {};
	(node.rowState[hierarchyId] ??= {})[path] = next;
	return true;
}

/** A rename Obsidian saw: rewrites each stored Disk row key (and its note ref) equal to `oldPath` or under it, so
 * the row keeps its state under the new name. Same exact-or-`old/` rule as every other stored ref. `true` when a key
 * or ref changed. A key that would land on one already stored keeps the one already there. */
export function rewriteDiskRowPaths(node: ViewNode, oldPath: string, newPath: string): boolean {
	if (!node.rowState) return false;
	let changed = false;
	// PR-12: every hierarchy's slice follows a rename (a Folder hierarchy keeps row state under vault paths too).
	for (const [hid, byPath] of Object.entries(node.rowState)) {
		let sliceChanged = false;
		const next: Record<string, DiskRowState> = {};
		for (const [path, state] of Object.entries(byPath)) {
			const rewritten = rewritePathString(path, oldPath, newPath);
			let value = state;
			if (state.noteRef) {
				const ref = state.noteRef;
				const noteRef = rewritePathString(ref.path, oldPath, newPath) === ref.path ? ref : { ...ref, path: rewritePathString(ref.path, oldPath, newPath) };
				if (noteRef !== ref) {
					value = { ...state, noteRef };
					sliceChanged = true;
				}
			}
			if (rewritten !== path) sliceChanged = true;
			if (!(rewritten in next)) next[rewritten] = value;
		}
		if (sliceChanged) {
			node.rowState[hid] = next;
			changed = true;
		}
	}
	return changed;
}

// --- depth settings (PR-7 of "Hierarchies per item") ---
//
// `ViewNode.depth` is a sparse map: hierarchy id, then row key (a vault path), then one of `off` | `one` | `all`.
// Disk's slice is `depth[DISK_HIERARCHY_ID]`, and a module's own Disk setting is the entry under the module's own
// path. Only a row the user set holds an entry; a descendant is never given one by a change on an ancestor (the rule
// in `hierarchy-depth.ts` resolves it live). Keyed by hierarchy id so a second hierarchy on the same folder has a
// slice of its own.

/** One hierarchy's slice of the row's depth map (`undefined` while the row has none). Read-only: write with `setStoredDepth`. */
export function depthMapOf(node: ViewNode, hierarchyId: string): Readonly<Record<string, HierarchyDepth>> | undefined {
	const byHierarchy = node.depth;
	return byHierarchy && Object.prototype.hasOwnProperty.call(byHierarchy, hierarchyId) ? byHierarchy[hierarchyId] : undefined;
}

/** Sets, or with `undefined` removes, the depth of one row in one hierarchy. Removing leaves no key behind (the map
 * never stores a default) and drops a slice and then the whole map once they are empty. `true` when anything changed. */
export function setStoredDepth(node: ViewNode, hierarchyId: string, rowKey: string, depth: HierarchyDepth | undefined): boolean {
	const slice = depthMapOf(node, hierarchyId);
	const before = slice && Object.prototype.hasOwnProperty.call(slice, rowKey) ? slice[rowKey] : undefined;
	if (before === depth) return false;
	if (depth === undefined) {
		const next = { ...slice };
		delete next[rowKey];
		if (Object.keys(next).length > 0) node.depth![hierarchyId] = next;
		else {
			delete node.depth![hierarchyId];
			if (Object.keys(node.depth!).length === 0) delete node.depth;
		}
		return true;
	}
	node.depth ??= {};
	node.depth[hierarchyId] = { ...slice, [rowKey]: depth };
	return true;
}

/** `data.json` is free-form: keeps only well-formed depth entries and drops the rest, without replacing anything with
 * a guess. Dropped: a state that is not exactly `off`, `one` or `all` (a number, a string such as `"2"`, `null`), an
 * empty or `__proto__` row key, a slice that is not an object, and an empty slice or map. On a module's Disk slice
 * also a key that is not the module's own path or inside it (a foreign row key), and `off` on the module's own path
 * (the module's Disk is never Off). A row that is not a module has no Disk slice. An entry for a path that no longer
 * exists is well-formed and stays: it is an inert ref. */
export function sanitizeDepth(node: ViewNode): void {
	const raw = node.depth as unknown;
	if (raw === undefined) return;
	const kept: Record<string, Record<string, HierarchyDepth>> = {};
	const modulePath = isModuleNode(node) ? node.ref?.path : undefined;
	if (raw && typeof raw === "object" && !Array.isArray(raw)) {
		for (const [hid, byRow] of Object.entries(raw as Record<string, unknown>)) {
			if (hid === "" || hid === "__proto__" || !byRow || typeof byRow !== "object" || Array.isArray(byRow)) continue;
			const isDisk = hid === DISK_HIERARCHY_ID;
			if (isDisk && modulePath === undefined) continue;
			const rows: Record<string, HierarchyDepth> = {};
			for (const [key, value] of Object.entries(byRow as Record<string, unknown>)) {
				if (key === "" || key === "__proto__" || !isHierarchyDepth(value)) continue;
				if (isDisk && modulePath !== undefined) {
					if (key !== modulePath && !key.startsWith(`${modulePath}/`)) continue;
					if (key === modulePath && value === "off") continue;
				}
				rows[key] = value;
			}
			if (Object.keys(rows).length > 0) kept[hid] = rows;
		}
	}
	if (Object.keys(kept).length > 0) node.depth = kept;
	else delete node.depth;
}

/** A rename Obsidian saw: rewrites each depth row key equal to `oldPath` or under it (the module's own folder and any
 * folder row below it), in every hierarchy's slice, by the same exact-or-`old/` rule as every other stored ref. A key
 * that would land on one already stored keeps the one already there. `true` when a key changed. */
export function rewriteDepthPaths(node: ViewNode, oldPath: string, newPath: string): boolean {
	if (!node.depth) return false;
	let changed = false;
	for (const [hid, byRow] of Object.entries(node.depth)) {
		let sliceChanged = false;
		const next: Record<string, HierarchyDepth> = {};
		for (const [key, value] of Object.entries(byRow)) {
			const rewritten = rewritePathString(key, oldPath, newPath);
			if (rewritten !== key) sliceChanged = true;
			if (!Object.prototype.hasOwnProperty.call(next, rewritten)) next[rewritten] = value;
		}
		if (sliceChanged) {
			node.depth[hid] = next;
			changed = true;
		}
	}
	return changed;
}

// --- read-only hierarchies (PR-6 of "Hierarchies per item") ---
//
// Disk mirrors the folder on disk and a data-source hierarchy is filled by its source, so neither takes a hand
// placement: nothing can be dropped into one, its rows cannot be dragged out of it, and "Add under…" is not
// offered on a row showing one. Meta is the only hierarchy a user arranges by hand. These two functions are the one
// place that rule is read, so the drop handler, the menu and the tests cannot disagree about what "read-only" means.

/** A hierarchy nothing can be placed into, by the name its row shows for it. */
export interface ReadOnlyHierarchy {
	type: "disk" | "folder" | "api" | "markdown-table" | "csv";
	name: string;
}

function readOnlyFromHolder(holder: HierarchyLike): ReadOnlyHierarchy | null {
	// A stored `Hierarchy` carries a name and one of the stored types; a legacy row is its own holder, and its own
	// `type` ("unit" or "meta") says nothing about a source, which its source fields do.
	const stored = holder as Partial<Hierarchy>;
	const isStored = typeof stored.name === "string" && stored.type !== undefined && STORED_TYPES.includes(stored.type);
	const type = isStored ? stored.type : sourceTypeOf(holder);
	if (type === undefined || !isSourceType(type)) return null;
	return { type, name: (isStored && stored.name) || SOURCE_HIERARCHY_NAMES[type] };
}

/** The read-only hierarchy the row SHOWS (Disk, or a data-source hierarchy), or `null` when it shows a Meta
 * hierarchy or none. A row that stores a source beside a Meta hierarchy it shows is not read-only: its own Meta
 * takes drops and "Add under…" as any Meta does. */
export function readOnlyShownHierarchy(node: ViewNode): ReadOnlyHierarchy | null {
	if (isDiskShown(node)) return { type: "disk", name: DISK_HIERARCHY_NAME };
	const shown = shownHierarchyOf(node);
	return shown ? readOnlyFromHolder(shown) : null;
}

/** The read-only hierarchy whose child list holds `child` directly under `parent` (any stored hierarchy, shown or
 * not), or `null` when `child` sits in a Meta list or is not a child of `parent`. This is what an edge drop beside
 * `child` would be placed into. */
export function readOnlyListHolding(parent: ViewNode, child: ViewNode): ReadOnlyHierarchy | null {
	const holder = hierarchyListOf(parent).find((h) => h.children.includes(child));
	return holder ? readOnlyFromHolder(holder) : null;
}

/** What a refused drop says: names the hierarchy and why nothing went in. */
export function readOnlyDropNoticeText(hierarchy: ReadOnlyHierarchy): string {
	return hierarchy.type === "disk"
		? `Atlas: ${hierarchy.name} mirrors the folder on disk, so nothing can be dropped into it. Switch to a Meta hierarchy to arrange items.`
		: `Atlas: ${hierarchy.name} is filled by its data source, so nothing can be dropped into it. Switch to a Meta hierarchy to arrange items.`;
}
