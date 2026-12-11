import { HIERARCHIES_VERSION, META_HIERARCHY_NAME, SOURCE_HIERARCHY_NAMES, SOURCE_KEYS, sourceTypeOf } from "./hierarchies";
import type { Hierarchy, SourceFields, ViewNode } from "./types";
import { sanitizeSourceFields } from "./views";

/**
 * The one-time upgrade of stored views to hierarchies (PR-1 of "Hierarchies per item", G14).
 *
 * Before: a row has one `children` list, with its data-source config and per-row source state sitting
 * beside it. After: a row holds `hierarchies`, each with its own children and, for a data-source one,
 * that source's config and state.
 *
 *  - Hand-placed children become a hierarchy named "Meta".
 *  - A data source becomes a hierarchy named after its type (Folder, API, CSV, Markdown Table) that keeps
 *    its managed rows (a Folder source's), config, cache and per-row state.
 *  - A row with both shows its Meta hierarchy; a row with only one gets only that hierarchy; a row with
 *    neither stores nothing ("rows with no children store nothing").
 *  - Static rows left by a source that was already gone (G4, pre-PR-11 data) have no source to belong to, so they stay with the Meta
 *    hierarchy they were shown beside.
 *  - A managed Folder-source row that sits somewhere other than directly under its owner (it was dragged
 *    out, E23) is a plain row from now on: it lands in the Meta hierarchy of the row it sits under and its
 *    `folderSourceManaged`, `folderSourceOwnerId` and `folderSourceHiddenAtSave` markers are cleared.
 *    Its children, status, note and every other field are kept.
 *
 * `migrateHierarchies` is pure: it works on a copy and returns it, so a throw midway leaves the caller's
 * loaded data as it was. It never touches the vault. The backup is a separate step (`backupDataFile`) the
 * caller runs first.
 */

/** Where the pre-upgrade `data.json` is kept, next to it in the plugin folder. */
export const BACKUP_FILE = "data.pre-hierarchies.json";

/** The slice of Obsidian's `DataAdapter` the backup uses. */
export interface BackupAdapter {
	exists(path: string): Promise<boolean>;
	read(path: string): Promise<string>;
	write(path: string, data: string): Promise<void>;
}

export interface MigrationResult {
	data: unknown;
	/** True when the data was in the old shape and has been rewritten. */
	migrated: boolean;
}

type Raw = Record<string, unknown>;

function isObject(value: unknown): value is Raw {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Whether the stored data still needs the upgrade: it has views and no version key yet. */
export function needsHierarchyMigration(data: unknown): boolean {
	if (!isObject(data)) return false;
	const version = data.hierarchiesVersion;
	return !(typeof version === "number" && version >= HIERARCHIES_VERSION);
}

/** Writes the current `data.json` to `BACKUP_FILE` before the first migrated save. Returns true when a
 * backup is in place (written now, already there from an earlier run, or nothing to back up because no
 * `data.json` exists), false when it could not be written: the caller then skips the migration and keeps
 * the old data. An existing backup is never overwritten, so a later load cannot replace the original. */
export async function backupDataFile(adapter: BackupAdapter | undefined, pluginDir: string): Promise<boolean> {
	if (!adapter || typeof adapter.exists !== "function" || typeof adapter.read !== "function" || typeof adapter.write !== "function") return false;
	try {
		const dataPath = `${pluginDir}/data.json`;
		if (!(await adapter.exists(dataPath))) return true;
		const backupPath = `${pluginDir}/${BACKUP_FILE}`;
		if (await adapter.exists(backupPath)) return true;
		const contents = await adapter.read(dataPath);
		await adapter.write(backupPath, contents);
		return true;
	} catch {
		return false;
	}
}

/** Upgrades `data` (the parsed `data.json`) to the hierarchies shape. Already-upgraded data, or data
 * with nothing to upgrade, is returned as the same object, unchanged. */
export function migrateHierarchies(data: unknown): MigrationResult {
	if (!needsHierarchyMigration(data) || !isObject(data)) return { data, migrated: false };
	const copy = structuredClone(data);
	if (Array.isArray(copy.views)) {
		for (const view of copy.views) {
			if (!isObject(view) || !Array.isArray(view.root)) continue;
			migrateView(view.root);
		}
	}
	copy.hierarchiesVersion = HIERARCHIES_VERSION;
	return { data: copy, migrated: true };
}

function migrateView(root: unknown[]): void {
	// Every row id in the view: a managed Folder-source row whose owner is one of these, but is not the row
	// it sits under, was relocated.
	const ids = new Set<string>();
	const seenForIds = new Set<Raw>();
	const collect = (list: unknown[]): void => {
		for (const node of list) {
			if (!isObject(node) || seenForIds.has(node)) continue;
			seenForIds.add(node);
			if (typeof node.id === "string") ids.add(node.id);
			if (Array.isArray(node.children)) collect(node.children);
			if (Array.isArray(node.hierarchies)) {
				for (const h of node.hierarchies) if (isObject(h) && Array.isArray(h.children)) collect(h.children);
			}
		}
	};
	collect(root);

	// A managed row at the top of the view has no owner row above it, so it is relocated whenever its owner is
	// a row in this view.
	for (const node of root) {
		if (isObject(node) && node.folderSourceManaged === true && typeof node.folderSourceOwnerId === "string" && ids.has(node.folderSourceOwnerId)) {
			clearManagedMarkers(node);
		}
	}

	const seen = new Set<Raw>();
	const migrateList = (list: unknown[]): void => {
		for (let i = 0; i < list.length; i++) {
			const node = list[i];
			if (isObject(node)) migrateNode(node, ids, seen, migrateList);
		}
	};
	migrateList(root);
}

/** A relocated Folder-source row is a plain row from now on. */
function clearManagedMarkers(row: Raw): void {
	delete row.folderSourceManaged;
	delete row.folderSourceOwnerId;
	delete row.folderSourceHiddenAtSave;
}

function takeSourceFields(node: Raw, from: SourceFields): SourceFields {
	const out: SourceFields = {};
	for (const key of SOURCE_KEYS) {
		if (from[key] !== undefined) (out as Raw)[key] = from[key];
		delete node[key];
	}
	return out;
}

function migrateNode(node: Raw, ids: Set<string>, seen: Set<Raw>, migrateList: (list: unknown[]) => void): void {
	if (seen.has(node)) return; // a repeated or cyclic row is migrated once; loading never loops
	seen.add(node);

	if (Array.isArray(node.hierarchies)) {
		// Already in the new shape (data a session saved without the version key): only look inside.
		for (const h of node.hierarchies) if (isObject(h) && Array.isArray(h.children)) migrateList(h.children);
		return;
	}

	const id = typeof node.id === "string" ? node.id : "";
	// The same self-heal the load sanitiser applies, so a node holding two sources keeps the one it keeps.
	sanitizeSourceFields(node as unknown as SourceFields, id);

	const children = (Array.isArray(node.children) ? node.children : []).filter(isObject);
	delete node.children;

	const sourceType = sourceTypeOf(node as unknown as SourceFields);
	const sourceRows: Raw[] = [];
	const metaRows: Raw[] = [];
	for (const child of children) {
		if (child.folderSourceManaged === true) {
			const owner = typeof child.folderSourceOwnerId === "string" ? child.folderSourceOwnerId : undefined;
			const ownedElsewhere = owner !== undefined && owner !== id && ids.has(owner);
			if (ownedElsewhere) {
				clearManagedMarkers(child);
				metaRows.push(child);
				continue;
			}
			if (sourceType === "folder") {
				sourceRows.push(child);
				continue;
			}
		}
		metaRows.push(child);
	}

	const fields = takeSourceFields(node, node as unknown as SourceFields);
	const hierarchies: Hierarchy[] = [];
	const hasStatic = Boolean(fields.apiItemOrder?.length) || Boolean(fields.apiItemState && Object.keys(fields.apiItemState).length > 0);
	if (metaRows.length > 0 || (!sourceType && hasStatic)) {
		const meta: Hierarchy = { id: `h-meta-${id}`, name: META_HIERARCHY_NAME, type: "meta", children: metaRows as unknown as ViewNode[] };
		if (!sourceType && hasStatic) {
			meta.apiItemState = fields.apiItemState;
			meta.apiItemOrder = fields.apiItemOrder;
		}
		hierarchies.push(meta);
	}
	if (sourceType) {
		hierarchies.push({
			id: `h-${sourceType}-${id}`,
			name: SOURCE_HIERARCHY_NAMES[sourceType],
			type: sourceType,
			children: sourceRows as unknown as ViewNode[],
			...fields,
		});
	}
	if (hierarchies.length > 0) {
		node.hierarchies = hierarchies;
		node.shownHierarchyId = hierarchies[0].id;
	}

	for (const h of hierarchies) migrateList(h.children as unknown as unknown[]);
}
