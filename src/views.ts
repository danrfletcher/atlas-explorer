import { App, TFile } from "obsidian";
import type { UnitIndex } from "./unit-index";
import { clampRefreshMinutes } from "./api-refresh-timer";
import * as hier from "./hierarchies";
import { isHierarchyDepth, isWithinRoot, ownDepthOf, resolveDepth } from "./hierarchy-depth";
import { type NameValidation, validateHierarchyName } from "./name-rules";
import { withRenderCause } from "./render-log";
import {
	activeFolderRules,
	basenameForDeletedRef,
	buildFolderSourceChildren,
	diffOutsideChildren,
	fileMatchesFolderRules,
	parentFolderPath,
	reconcileFolderSourceChildDelete,
} from "./folder-source";
import { type FolderRowFilterState, folderRowFilterState, type YamlFilterRule } from "./folder-filter";
import { folderPathProblem, isVaultRootPath } from "./folder-path";
import { canWriteFolderDepth, folderDepthOf, folderRootKey } from "./folder-hierarchy-depth";
import { listOutsideChildren, resolveOutsidePath } from "./folder-source-outside";
import {
	ApiClickAction,
	ApiFieldMapping,
	ApiItemClickAction,
	ApiItemState,
	ApiSourceConfig,
	ClickAction,
	CsvSourceConfig,
	DEFAULT_VIEW_NAME,
	DiskRowState,
	FolderSourceConfig,
	Hierarchy,
	HierarchyDepth,
	MarkdownTableSourceConfig,
	PLACEHOLDER_ROW_KIND,
	SourceFields,
	StatusGovernance,
	Unit,
	UnitRef,
	View,
	ViewNode,
	createEmptyView,
	nodeHoldsLiveDataSource,
	rewritePathString,
	rewriteRefKeyPath,
	rewriteRefPath,
	unitRefKey,
	unitRefsEqual,
	unitToRef,
} from "./types";

/** PR-1.S1 (T1): whether `metadataCache` had already finished indexing before this plugin instance
 * loaded (e.g. the plugin was re-enabled mid-session). Obsidian fires "resolved" once per indexing
 * pass, so without this a later instance would hold rule-filtered files back until some note changed.
 * `inProgressTaskCount` is not in the public typings, so it is read defensively: when it is absent
 * this stays false and the "resolved" event decides, as before.
 *
 * PR-1.S1 T3 (known limitation, not reproduced): if the plugin constructs in the narrow window before
 * Obsidian has queued its *first* indexing pass, `inProgressTaskCount` can still read 0 here, this
 * returns true, and the held-back refresh above is skipped — new matches then wait for the next
 * refresh (often covered by `refreshOnViewLoad`) instead of the first "resolved" event. There is no
 * earlier or more reliable public signal to check instead, and the container test vault always
 * finished indexing before plugin construction in both the enable/disable and reload runs, so this
 * can't be reproduced in a test here either (T1's tests below exercise the *intended* idle case —
 * cache genuinely already resolved — which looks identical to this one from this function's view). */
function metadataCacheIdle(app: App): boolean {
	return (app as unknown as { metadataCache?: { inProgressTaskCount?: unknown } }).metadataCache?.inProgressTaskCount === 0;
}

function generateNodeId(): string {
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** What a removal took out of the view (PR-3 of "Hierarchies per item"). `removedNodeIds` lists the removed row
 * and every row that left the tree with it (source rows, and the rows of hierarchies that went to the inbox), so
 * a caller clears device-local state (`forgetDeviceLocalSourceState`) for each; `liftedIds` the rows that now
 * sit in its old slot. `sentToInbox` (PR-13) lists each unit that went back to the inbox with the name of the Meta
 * hierarchy it sat in (a unit still placed elsewhere in the view stays placed and is not listed; an Atlas Folder
 * is arrangement only and has no ref, so it is lost and not listed). */
export interface RemovalResult {
	removedNodeIds: string[];
	liftedIds: string[];
	sentToInbox: { hierarchy: string; ref: UnitRef; label?: string }[];
}

/** What a removal of one or more rows would do, for its confirmation. Nothing is changed to compute it. */
export interface RemovalImpact {
	/** Source rows deleted: nodes of Folder-source hierarchies plus API, CSV and Markdown Table rows. */
	rows: number;
	rowsWithStatus: number;
	rowsWithNote: number;
	/** Items placed under source rows that go back to the inbox. */
	placedItems: number;
	/** Items in non-lifting Meta hierarchies that go back to the inbox. */
	inboxItems: number;
	/** Atlas folders among the rows going to the inbox; they are arrangement only, so they are lost. */
	inboxFolders: number;
	/** Names of the hierarchies that go to the inbox. */
	inboxHierarchyNames: string[];
	/** Rows that lift into the removed row's slot. */
	lifted: number;
	/** Some removed row holds a data source, so its device-local headers and path are cleared. */
	holdsLiveSource: boolean;
	/** Something beyond a plain removal happens, so ask first. */
	needsConfirm: boolean;
}

/** R20/E9: a `noteRef` loaded from `data.json` can be any JSON value — validates it actually has the
 * `UnitRef` shape (a known `kind` and a string `path`, plus `subpath` for a block) before it's trusted
 * anywhere else, the same way `sanitizeApiItemState` validates the rest of a row's fields. */
function isValidUnitRef(value: unknown): value is UnitRef {
	if (!value || typeof value !== "object") return false;
	const ref = value as { kind?: unknown; path?: unknown; subpath?: unknown };
	if (typeof ref.path !== "string") return false;
	if (ref.kind === "file" || ref.kind === "folder") return true;
	if (ref.kind === "block") return typeof ref.subpath === "string";
	return false;
}

/** Atlas-18 (G17): a `clickAction` loaded from `data.json` can be any JSON value. Keeps it only when
 * `kind` is one of the three known kinds and `value` is a non-blank string; anything else (a non-object,
 * an array, a missing/unknown kind, a non-string or blank value) is dropped, so the field becomes absent
 * and the row falls back to today's behaviour. Extra keys are stripped by rebuilding the object. The
 * value is kept exactly as stored (not trimmed). Never throws, and deliberately takes no account of the
 * platform: a `terminal` action must survive a load on mobile, where running it is a runtime notice
 * (E17/G13). */
export function sanitizeClickAction(raw: unknown): ClickAction | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const { kind, value } = raw as { kind?: unknown; value?: unknown };
	if (kind !== "terminal" && kind !== "command" && kind !== "uri") return undefined;
	if (typeof value !== "string" || value.trim() === "") return undefined;
	return { kind, value };
}

/** Atlas-18 (G10/G17): the same defensive load for an API item's Item override, which additionally may be
 * the explicit `{ kind: "none" }` (kept as exactly that, distinct from absent). Anything else follows
 * `sanitizeClickAction`. Only API items use this: a module or Folder never keeps a "none". */
export function sanitizeApiItemClickAction(raw: unknown): ApiItemClickAction | undefined {
	if (raw && typeof raw === "object" && !Array.isArray(raw) && (raw as { kind?: unknown }).kind === "none") return { kind: "none" };
	return sanitizeClickAction(raw);
}

function sameClickAction(a: ApiItemClickAction | undefined, b: ApiItemClickAction | undefined): boolean {
	if (!a || !b) return !a && !b;
	if (a.kind === "none" || b.kind === "none") return a.kind === b.kind;
	return a.kind === b.kind && a.value === b.value;
}

/** R20/E9: `apiItemState` entries come straight from `data.json` and can each be malformed
 * independently of the container being a well-shaped object — e.g. `{"1": {"id": "1"}}` (no label) or
 * `{"1": 5}`. Left unchecked, a missing/non-string `label` crashes `apiItemMatchesFilter` and
 * `item.label.trim()` (both called on every render/filter keystroke), and a non-string or unparsable
 * `lastSeenAt` renders as "not found, last seen NaN-NaN-NaN". Returns `null` for an entry too broken to
 * repair (not an object, or no string `label`); everything else is dropped field-by-field rather than
 * discarding the whole row. `id` is always retaken from the state map's own key, since that's the
 * value every other lookup (by id) actually keys on. */
export function sanitizeApiItemState(raw: unknown, key: string): ApiItemState | null {
	if (!raw || typeof raw !== "object") return null;
	const item = raw as Partial<ApiItemState>;
	if (typeof item.label !== "string") return null;

	const sanitized: ApiItemState = { id: key, label: item.label, kind: PLACEHOLDER_ROW_KIND };
	if (typeof item.secondary === "string") sanitized.secondary = item.secondary;
	if (typeof item.explicitStatusId === "string") sanitized.explicitStatusId = item.explicitStatusId;
	if (isValidUnitRef(item.noteRef)) sanitized.noteRef = item.noteRef;
	if (item.notFound === true) sanitized.notFound = true;
	if (typeof item.lastSeenAt === "string" && !isNaN(new Date(item.lastSeenAt).getTime())) {
		sanitized.lastSeenAt = item.lastSeenAt;
	}
	// Atlas-18 (G17): the Item override. Set only when well-formed, so an absent one stays absent.
	const clickAction = sanitizeApiItemClickAction(item.clickAction);
	if (clickAction) sanitized.clickAction = clickAction;
	return sanitized;
}

/** R17/E9: `data.json` is free-form JSON — hand-edited or corrupted, `apiSource` can be missing its
 * `mapping`, and `apiItemOrder`/`apiItemState` can be any shape at all (an object instead of an array,
 * a number, absent). Left unchecked, that crashes `renderApiItems`'s `for...of` over `apiItemOrder`,
 * `mergeApiItems`'s own iteration over the same, and `mapResponseRows` reading `mapping.arrayField` off
 * `undefined`. Called once, here, on load — so every other API-source code path can assume these
 * fields are always well-shaped afterwards instead of re-guarding at every use site. An `apiSource`
 * missing a usable `mapping` is dropped entirely (rather than guessed at — there's no safe default id/
 * label field to invent), but PR-3's G4 means that no longer implies wiping `apiItemState`/
 * `apiItemOrder` too: a Folder can legitimately have rows with no source at all (source removed, or a
 * `data.json` that dropped just the `apiSource` object by hand), and those rows are sanitized on their
 * own merits below, independent of whether `apiSource` survived. */
export function sanitizeSourceFields(fields: SourceFields, ownerId: string): void {
	if (fields.apiSource) {
		const raw = fields.apiSource as Partial<ApiSourceConfig> & { mapping?: Partial<ApiFieldMapping> };
		const mapping = raw.mapping;
		const validMapping = !!mapping && typeof mapping.idField === "string" && typeof mapping.labelField === "string";
		// PR-4/G3: in "js" mode the mapping step is replaced by `jsSource` — a JS-mode source is valid
		// on a usable `jsSource` string, not a usable drag `mapping` (which may never have been touched
		// at all for a source built entirely in JS mode). `mapping` is still sanitized/kept either way
		// (defaulted to empty fields if absent) so a later switch back to drag has something to show,
		// matching "mapping is retained unchanged while in js mode."
		const isJsMode = raw.mappingMode === "js";
		const validJsSource = typeof raw.jsSource === "string";
		const mappingOrJsValid = isJsMode ? validJsSource : validMapping;
		if (typeof raw.url !== "string" || !mappingOrJsValid) {
			fields.apiSource = undefined;
		} else {
			// G5b/R6: any out-of-range `refreshEveryMinutes` reaching here some other way (hand-edited
			// `data.json`) is clamped into range rather than rejected outright — including zero and
			// negative values, per the spec's "interval change to below 5 minutes ... is clamped to 5 at
			// load" (clampRefreshMinutes floors at MIN_REFRESH_MINUTES regardless of how far below it the
			// stored value is). A toggle left on with no usable number at all (missing, or not a finite
			// number) is forced off instead of inventing one (there is deliberately no fixed default value
			// for this field).
			const rawMinutes = raw.refreshEveryMinutes;
			const validMinutes = typeof rawMinutes === "number" && Number.isFinite(rawMinutes);
			const refreshEveryMinutes = validMinutes ? clampRefreshMinutes(rawMinutes) : undefined;
			const rawExtras = mapping?.extraFields ?? (mapping as unknown as { extras?: unknown })?.extras;
			const extraFields: Record<string, string> = {};
			if (rawExtras && typeof rawExtras === "object" && !Array.isArray(rawExtras)) {
				for (const [k, v] of Object.entries(rawExtras)) {
					if (typeof k === "string" && typeof v === "string" && /^[a-zA-Z0-9_]+$/.test(k)) {
						extraFields[k] = v;
					}
				}
			}
			const extraFieldsRecord = Object.keys(extraFields).length > 0 ? extraFields : undefined;
			const rawAction = raw.action ?? raw.clickAction;
			const action: ApiClickAction | undefined =
				rawAction === "none" || rawAction === "run-command" || rawAction === "open-attachment" ? rawAction : undefined;
			const command = typeof raw.command === "string" ? raw.command : undefined;
			// Atlas-18 (G7/G17): an empty box means no function, so an empty or whitespace-only string is stored as
			// absent (PR-1 R2: the same rule the Data source modal applies on Save).
			const clickFunction = typeof raw.clickFunction === "string" && raw.clickFunction.trim() !== "" ? raw.clickFunction : undefined;
			fields.apiSource = {
				// PR-3 R1 fix: stamp the discriminant on every load, not only when the modal builds a
				// fresh config — without it, every API source had `type === undefined` after a reload,
				// which narrows to DataSourceConfig's `else` branch instead of `type === "api"`.
				type: "api",
				url: raw.url,
				method: "GET",
				mapping: {
					idField: typeof mapping?.idField === "string" ? mapping.idField : "",
					labelField: typeof mapping?.labelField === "string" ? mapping.labelField : "",
					secondaryField: typeof mapping?.secondaryField === "string" ? mapping.secondaryField : undefined,
					arrayField: typeof mapping?.arrayField === "string" ? mapping.arrayField : undefined,
					extraFields: extraFieldsRecord,
				},
				mode: raw.mode === "append" ? "append" : raw.mode === "overwrite" ? "overwrite" : "merge",
				refreshOnViewLoad: !!raw.refreshOnViewLoad,
				refreshEveryMinutesEnabled: !!raw.refreshEveryMinutesEnabled && refreshEveryMinutes !== undefined,
				refreshEveryMinutes,
				keepOnEmpty: typeof raw.keepOnEmpty === "boolean" ? raw.keepOnEmpty : undefined,
				confirmBeforeDelete: typeof raw.confirmBeforeDelete === "boolean" ? raw.confirmBeforeDelete : undefined,
				mappingMode: isJsMode ? "js" : undefined,
				jsSource: typeof raw.jsSource === "string" ? raw.jsSource : undefined,
				action,
				clickAction: action,
				command,
				clickFunction,
			};
		}
	}

	// G4: rows survive a source's removal as plain static rows — sanitize `apiItemState`/`apiItemOrder`
	// whenever either is actually present (or a source exists to have produced them), rather than only
	// when `apiSource` currently exists. PR-7/PR-8: `csvSource`/`markdownTableSource` produce the exact
	// same kind of rows, so this widens the same way for each.
	const hasApiState =
		!!fields.apiSource ||
		!!fields.csvSource ||
		!!fields.markdownTableSource ||
		fields.apiItemState !== undefined ||
		fields.apiItemOrder !== undefined;
	if (hasApiState) {
		if (!fields.apiItemState || typeof fields.apiItemState !== "object" || Array.isArray(fields.apiItemState)) {
			fields.apiItemState = {};
		} else {
			const cleaned: Record<string, ApiItemState> = {};
			for (const [id, raw] of Object.entries(fields.apiItemState)) {
				const sanitized = sanitizeApiItemState(raw, id);
				if (sanitized) cleaned[id] = sanitized;
			}
			fields.apiItemState = cleaned;
		}
		if (!Array.isArray(fields.apiItemOrder)) {
			fields.apiItemOrder = Object.keys(fields.apiItemState);
		} else {
			fields.apiItemOrder = fields.apiItemOrder.filter((id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(fields.apiItemState, id));
		}
	} else {
		fields.apiItemState = undefined;
		fields.apiItemOrder = undefined;
	}

	// Cache and the awaiting-confirmation flag are meaningless without a live source — G4's static rows
	// never show a dot at all (that's `explorer-view.ts`'s job, gated on `apiSource`/`csvSource`/
	// `markdownTableSource`, not this). PR-7/PR-8: `csvSource`/`markdownTableSource` share this exact
	// same cache shape with `apiSource`.
	if (fields.apiSource || fields.csvSource || fields.markdownTableSource) {
		if (!fields.apiCache || typeof fields.apiCache !== "object") fields.apiCache = undefined;
		if (typeof fields.apiAwaitingConfirmation !== "boolean") fields.apiAwaitingConfirmation = undefined;
	} else {
		fields.apiCache = undefined;
		fields.apiAwaitingConfirmation = undefined;
	}

	sanitizeFolderSource(fields);
	sanitizeCsvSource(fields);
	sanitizeMarkdownTableSource(fields);

	// PR-4 R3 fix: data.json saved by a build predating the setApiSource/setCsvSource/
	// setMarkdownTableSource/setFolderSource mutual-exclusion fix can have more than one source field
	// set at once. Self-heal on load so a reload never shows more than one data source for a node the
	// live setters can no longer produce.
	//
	// PR-1 R4 fix: when both apiSource and folderSource are present, prefer folderSource and drop
	// apiSource (not the api > folder precedence the modal constructor uses for its own unrelated
	// "which type is pre-selected" question). The only way legacy data.json reaches this state is the
	// pre-fix bug where switching API -> Folder left the old apiSource in place alongside the new
	// folderSource — so folderSource is the user's most recent, intended choice, and discarding it
	// instead would lose its irreplaceable config (path, filters, removedRefs). Log the drop since
	// apiSource's own fetch config (and, for a Basic/Bearer source, its device-local headers) is
	// unrecoverable once this runs. csv/markdown-table still fall back to the folder > csv >
	// markdown-table precedence below; a legacy node can only ever have one of those three plus,
	// possibly, apiSource, since their own live setters have always been mutually exclusive.
	if (fields.folderSource) {
		if (fields.apiSource) {
			console.warn(`[Atlas] Dropping a legacy apiSource on node "${ownerId}" in favor of its folderSource (both were set in data.json).`);
		}
		fields.apiSource = undefined;
		fields.csvSource = undefined;
		fields.markdownTableSource = undefined;
	} else if (fields.apiSource) {
		fields.csvSource = undefined;
		fields.markdownTableSource = undefined;
	} else if (fields.csvSource) {
		fields.markdownTableSource = undefined;
	}

}


export function sanitizeApiFields(node: ViewNode, seen: Set<ViewNode> = new Set()): void {
	if (seen.has(node)) return;
	seen.add(node);
	// Atlas-18 (G17): a node's own Click action. Sanitised on every node (module, Folder or otherwise)
	// because the field is plain data; whether a given node kind acts on it is the explorer's call. The key
	// is deleted, not set to undefined, when there is nothing valid, so a load never adds a key.
	const clickAction = sanitizeClickAction(node.clickAction);
	if (clickAction) node.clickAction = clickAction;
	else delete node.clickAction;

	// Hierarchies: a row stores its source fields on its hierarchies (or, for data still in the pre-hierarchies
	// shape, on the row itself), so each holder is sanitised on its own, then every child list of every hierarchy.
	hier.sanitizeHierarchyShape(node);
	if (node.hierarchies) {
		for (const h of node.hierarchies) sanitizeSourceFields(h, node.id);
	} else {
		// A row still in the pre-hierarchies shape (migration skipped, or a hand-built row) carries its source
		// fields on the row itself, whether or not it has a usable `children` list.
		sanitizeSourceFields(node as unknown as SourceFields, node.id);
	}
	// A source hierarchy whose config the sanitiser just dropped as unusable goes back to being plain rows.
	hier.releaseSourceHierarchy(node);
	for (const list of hier.allChildLists(node)) {
		for (const child of list) sanitizeApiFields(child, seen);
	}
}

/** PR-4 (G5/G16): `data.json` is free-form JSON — hand-edited or corrupted, `folderSource.path` can
 * be missing/non-string, and `location`/`showFiles`/`showFolders` can be any shape at all. PR-1 (G2):
 * any legacy `refreshOnViewLoad`/`refreshEveryMinutes*` field is dropped silently — Folder sources
 * always refresh live now, so they have no refresh settings to carry. A `folderSource` missing a usable `path` is dropped entirely (mirrors `apiSource`'s own
 * "no usable mapping" rule — there's no safe path to invent); every other field falls back to its own
 * spec'd default (G4: `location` "inside", both show-toggles on) rather than being rejected outright. */
function sanitizeFolderSource(fields: SourceFields): void {
	if (!fields.folderSource) return;
	const raw = fields.folderSource as Partial<FolderSourceConfig>;
	if (typeof raw.path !== "string") {
		fields.folderSource = undefined;
		return;
	}
	const rawRemoved = raw.removedRefs;
	const location = raw.location === "outside" ? "outside" : "inside";
	// PR-1.S1 R4 fix: an Outside-vault source's filters are inert (`fileFilterFor` only runs on the
	// inside path, F3), so they are dropped here rather than carried forward dormant.
	const filters = location === "inside" ? sanitizeFolderFilters(raw.filters) : undefined;
	fields.folderSource = {
		type: "folder",
		location,
		path: raw.path,
		showFiles: typeof raw.showFiles === "boolean" ? raw.showFiles : true,
		showFolders: typeof raw.showFolders === "boolean" ? raw.showFolders : true,
		// R1 fix: `unitRefKey` strings the user has removed from this source's managed set — any
		// non-string entry (hand-edited `data.json`) is dropped rather than rejecting the whole list.
		removedRefs: Array.isArray(rawRemoved) ? rawRemoved.filter((key): key is string => typeof key === "string") : undefined,
		// PR-6: same three-value `mode` as `ApiSourceConfig`, same "merge" default on anything else.
		mode: raw.mode === "append" ? "append" : raw.mode === "overwrite" ? "overwrite" : "merge",
		// PR-1.S1: absent (not `undefined`-valued) when no valid rule survives, so the source is unfiltered.
		...(filters ? { filters } : {}),
	};
}

/** PR-1.S1 (G3): `data.json` is free-form JSON, so only well-formed YAML rules are kept. A rule
 * needs a string `key` and a string `value` (a non-string is malformed); the key is trimmed and an
 * empty key is dropped; the value is trimmed, so a whitespace-only value becomes "key present".
 * Anything else (non-object `filters`, non-array `rules`, `null`, non-object entries) is dropped, and
 * when no rule survives `filters` is omitted, which leaves the source unfiltered without throwing. */
export function sanitizeFolderFilters(raw: unknown): FolderSourceConfig["filters"] {
	if (!raw || typeof raw !== "object") return undefined;
	const files = (raw as { files?: unknown }).files;
	if (!files || typeof files !== "object") return undefined;
	const yaml = (files as { yaml?: unknown }).yaml;
	if (!yaml || typeof yaml !== "object") return undefined;
	const rawRules = (yaml as { rules?: unknown }).rules;
	if (!Array.isArray(rawRules)) return undefined;
	const rules: YamlFilterRule[] = [];
	for (const entry of rawRules) {
		if (!entry || typeof entry !== "object") continue;
		const { key, value } = entry as { key?: unknown; value?: unknown };
		if (typeof key !== "string" || typeof value !== "string") continue;
		const trimmedKey = key.trim();
		if (trimmedKey === "") continue;
		rules.push({ key: trimmedKey, value: value.trim() });
	}
	return rules.length > 0 ? { files: { yaml: { rules } } } : undefined;
}

/** PR-7 (G17-G19): `data.json` is free-form JSON — hand-edited or corrupted, `csvSource.path`/
 * `mapping` can be missing/non-string, same as `apiSource` above. A `csvSource` missing a usable
 * `path`, or (in drag mode) a usable `mapping`, is dropped entirely — mirrors `sanitizeApiFields`'s
 * own "no usable mapping" rule, since there's no safe id/label field to invent either way. */
function sanitizeCsvSource(fields: SourceFields): void {
	if (!fields.csvSource) return;
	const raw = fields.csvSource as Partial<CsvSourceConfig> & { mapping?: Partial<ApiFieldMapping> };
	const mapping = raw.mapping;
	const validMapping = !!mapping && typeof mapping.idField === "string" && typeof mapping.labelField === "string";
	const isJsMode = raw.mappingMode === "js";
	const validJsSource = typeof raw.jsSource === "string";
	const mappingOrJsValid = isJsMode ? validJsSource : validMapping;
	if (typeof raw.path !== "string" || !mappingOrJsValid) {
		fields.csvSource = undefined;
		return;
	}
	const rawExtras = mapping?.extraFields ?? (mapping as unknown as { extras?: unknown })?.extras;
	const extraFields: Record<string, string> = {};
	if (rawExtras && typeof rawExtras === "object" && !Array.isArray(rawExtras)) {
		for (const [k, v] of Object.entries(rawExtras)) {
			if (typeof k === "string" && typeof v === "string" && /^[a-zA-Z0-9_]+$/.test(k)) extraFields[k] = v;
		}
	}
	const extraFieldsRecord = Object.keys(extraFields).length > 0 ? extraFields : undefined;
	fields.csvSource = {
		type: "csv",
		path: raw.path,
		mapping: {
			idField: typeof mapping?.idField === "string" ? mapping.idField : "",
			labelField: typeof mapping?.labelField === "string" ? mapping.labelField : "",
			secondaryField: typeof mapping?.secondaryField === "string" ? mapping.secondaryField : undefined,
			extraFields: extraFieldsRecord,
		},
		mode: raw.mode === "append" ? "append" : raw.mode === "overwrite" ? "overwrite" : "merge",
		keepOnEmpty: typeof raw.keepOnEmpty === "boolean" ? raw.keepOnEmpty : undefined,
		confirmBeforeDelete: typeof raw.confirmBeforeDelete === "boolean" ? raw.confirmBeforeDelete : undefined,
		mappingMode: isJsMode ? "js" : undefined,
		jsSource: typeof raw.jsSource === "string" ? raw.jsSource : undefined,
	};
}

/** PR-8 (G17-G20): `data.json` is free-form JSON — hand-edited or corrupted, `markdownTableSource.
 * path`/`mapping`/`tableIndex` can be missing/non-string/non-numeric, same as `csvSource` above. A
 * `markdownTableSource` missing a usable `path`, or (in drag mode) a usable `mapping`, is dropped
 * entirely — mirrors `sanitizeCsvSource`'s own rule. `tableIndex` falls back to 0 (the only table a
 * single-table file has) rather than being rejected outright — same "fall back to a safe default"
 * treatment every other numeric field here gets, not a validation failure. */
function sanitizeMarkdownTableSource(fields: SourceFields): void {
	if (!fields.markdownTableSource) return;
	const raw = fields.markdownTableSource as Partial<MarkdownTableSourceConfig> & { mapping?: Partial<ApiFieldMapping> };
	const mapping = raw.mapping;
	const validMapping = !!mapping && typeof mapping.idField === "string" && typeof mapping.labelField === "string";
	const isJsMode = raw.mappingMode === "js";
	const validJsSource = typeof raw.jsSource === "string";
	const mappingOrJsValid = isJsMode ? validJsSource : validMapping;
	if (typeof raw.path !== "string" || !mappingOrJsValid) {
		fields.markdownTableSource = undefined;
		return;
	}
	const rawExtras = mapping?.extraFields ?? (mapping as unknown as { extras?: unknown })?.extras;
	const extraFields: Record<string, string> = {};
	if (rawExtras && typeof rawExtras === "object" && !Array.isArray(rawExtras)) {
		for (const [k, v] of Object.entries(rawExtras)) {
			if (typeof k === "string" && typeof v === "string" && /^[a-zA-Z0-9_]+$/.test(k)) extraFields[k] = v;
		}
	}
	const extraFieldsRecord = Object.keys(extraFields).length > 0 ? extraFields : undefined;
	const tableIndex = typeof raw.tableIndex === "number" && Number.isInteger(raw.tableIndex) && raw.tableIndex >= 0 ? raw.tableIndex : 0;
	fields.markdownTableSource = {
		type: "markdown-table",
		path: raw.path,
		tableIndex,
		mapping: {
			idField: typeof mapping?.idField === "string" ? mapping.idField : "",
			labelField: typeof mapping?.labelField === "string" ? mapping.labelField : "",
			secondaryField: typeof mapping?.secondaryField === "string" ? mapping.secondaryField : undefined,
			extraFields: extraFieldsRecord,
		},
		mode: raw.mode === "append" ? "append" : raw.mode === "overwrite" ? "overwrite" : "merge",
		keepOnEmpty: typeof raw.keepOnEmpty === "boolean" ? raw.keepOnEmpty : undefined,
		confirmBeforeDelete: typeof raw.confirmBeforeDelete === "boolean" ? raw.confirmBeforeDelete : undefined,
		mappingMode: isJsMode ? "js" : undefined,
		jsSource: typeof raw.jsSource === "string" ? raw.jsSource : undefined,
	};
}

/** G9b: resolves the effective click action for a source, defaulting to "open-attachment". */
export function resolveClickAction(source: ApiSourceConfig | undefined | null): ApiClickAction {
	return source?.action ?? source?.clickAction ?? "open-attachment";
}

/** G2: resolves the extra fields mapping for a source, defaulting to empty record. */
export function resolveExtraFields(mapping: ApiFieldMapping | undefined | null): Record<string, string> {
	return mapping?.extraFields ?? {};
}

/** R17/E9: sanitizes every view's tree in place before anything else touches it. */
function sanitizeViewsApiFields(views: View[]): void {
	for (const view of views) {
		for (const node of view.root) sanitizeApiFields(node);
		// PR-3 of "Hierarchies per item": a sort saved on the row (data written before sort became per hierarchy)
		// reads as the sort of the hierarchy the row shows, so nothing re-sorts after the upgrade.
		hier.claimRowSorts(view.root);
	}
}

/** PR-1.F2 (C25): a duplicated Folder source's managed rows must belong to the copy, not the original, so
 * each source's flags and visibility are decided by its own rules. Rows nested under a managed row keep
 * their owner too, so the whole duplicated subtree is walked. Rows owned by any other source are left alone. */
function remapFolderSourceOwner(nodes: ViewNode[], fromOwnerId: string, toOwnerId: string): void {
	for (const node of nodes) {
		if (node.folderSourceOwnerId === fromOwnerId) node.folderSourceOwnerId = toOwnerId;
		for (const list of hier.allChildLists(node)) remapFolderSourceOwner(list, fromOwnerId, toOwnerId);
	}
}

/** G7: a deep copy of a source config — `duplicateNode`'s clone must never share `mapping` (or any
 * later-added nested object) by reference with the original, or editing one's field mapping would
 * silently edit the other's too. */
function cloneApiSource(source: ApiSourceConfig): ApiSourceConfig {
	return {
		...source,
		mapping: {
			...source.mapping,
			extraFields: source.mapping.extraFields ? { ...source.mapping.extraFields } : undefined,
		},
	};
}

/** PR-1.S1: same deep-copy reasoning as `cloneApiSource`, applied to `folderSource`. `filters` must
 * not share its rule objects with the original, and `removedRefs` is copied too, since it is the same
 * kind of list. */
function cloneFolderSource(source: FolderSourceConfig): FolderSourceConfig {
	return {
		...source,
		removedRefs: source.removedRefs ? [...source.removedRefs] : undefined,
		filters: source.filters ? structuredClone(source.filters) : undefined,
	};
}

/** PR-7: same deep-copy reasoning as `cloneApiSource` above, applied to `csvSource`. */
function cloneCsvSource(source: CsvSourceConfig): CsvSourceConfig {
	return {
		...source,
		mapping: {
			...source.mapping,
			extraFields: source.mapping.extraFields ? { ...source.mapping.extraFields } : undefined,
		},
	};
}

/** PR-8: same deep-copy reasoning as `cloneApiSource` above, applied to `markdownTableSource`. */
function cloneMarkdownTableSource(source: MarkdownTableSourceConfig): MarkdownTableSourceConfig {
	return {
		...source,
		mapping: {
			...source.mapping,
			extraFields: source.mapping.extraFields ? { ...source.mapping.extraFields } : undefined,
		},
	};
}

/** G7: the copy of a row's source fields that a duplicate gets (`cloneNode` runs every hierarchy through it, and a
 * row still in the pre-hierarchies shape through it directly). A source is deep-copied (`apiSource`, `csvSource`,
 * `markdownTableSource` and `folderSource` share no object with the original); G7: a copy starts with a grey dot
 * and no rows until its first refresh, so a live API, CSV or Markdown-table source's cache and rows are not
 * carried over; a hierarchy with no such source but leftover static rows (G4) or a Folder source's
 * deleted-placeholder rows gets its own independent copy of them, minus any Item override (Atlas-18 E7). */
function cloneSourceFields(src: SourceFields): SourceFields {
	const out: SourceFields = {};
	if (src.apiSource) {
		out.apiSource = cloneApiSource(src.apiSource);
		out.apiItemState = {};
		out.apiItemOrder = [];
	} else if (src.csvSource) {
		// PR-7: same reference-sharing hazard and "copy starts with grey dot, no rows until first
		// refresh" rule as `apiSource` above.
		out.csvSource = cloneCsvSource(src.csvSource);
		out.apiItemState = {};
		out.apiItemOrder = [];
	} else if (src.markdownTableSource) {
		// PR-8: same reference-sharing hazard and "copy starts with grey dot, no rows until first
		// refresh" rule as `apiSource`/`csvSource` above.
		out.markdownTableSource = cloneMarkdownTableSource(src.markdownTableSource);
		out.apiItemState = {};
		out.apiItemOrder = [];
	} else if (src.apiItemState) {
		out.apiItemState = cloneApiItemState(src.apiItemState);
		// Atlas-18 (E7): an Item override is not copied by a duplicate; every other row field is.
		for (const row of Object.values(out.apiItemState)) delete row.clickAction;
		out.apiItemOrder = src.apiItemOrder ? [...src.apiItemOrder] : [];
	}
	if (src.folderSource) out.folderSource = cloneFolderSource(src.folderSource);
	return out;
}

export interface ApiSourceIdPair {
	originalId: string;
	cloneId: string;
}

/** Walks an original row and its clone side by side, child by child, across every hierarchy: the two have an
 * identical shape and order (both built by `cloneNode`), so the Nth child of the Nth hierarchy of one is the
 * Nth child of the Nth hierarchy of the other. */
function forEachHierarchyPair(original: ViewNode, clone: ViewNode, visit: (original: ViewNode, clone: ViewNode) => void): void {
	const originalLists = hier.copiedChildLists(original);
	const cloneLists = hier.copiedChildLists(clone);
	for (let h = 0; h < originalLists.length; h++) {
		for (let i = 0; i < originalLists[h].length; i++) visit(originalLists[h][i], cloneLists[h][i]);
	}
}

/** G7/R3: `cloneNode` deep-copies `apiSource` itself, but the device-local request headers for it live
 * outside this tree entirely, in `ApiHeadersStore` (keyed by node id) — a duplicate's headers have no
 * home in `duplicateNode`'s return value, so the caller (`explorer-view.ts`) walks the original and its
 * clone side by side (identical shape/order — both built by the same `cloneNode` recursion) and copies
 * each sourced node's headers entry across using these pairs. Covers nested sourced Folders in the
 * duplicated subtree too, not just the duplicated node itself. */
export function collectApiSourceNodeIdPairs(original: ViewNode, clone: ViewNode): ApiSourceIdPair[] {
	const pairs: ApiSourceIdPair[] = [];
	// PR-10: one pair per API hierarchy, keyed the way each one's headers are stored (`sourceStoreKey`), since a
	// duplicate's hierarchies get new ids and a second API hierarchy on the row has a key of its own.
	const originals = hier.hierarchyListOf(original).filter((h) => (h as Partial<Hierarchy>).type !== "disk");
	const clones = hier.hierarchyListOf(clone).filter((h) => (h as Partial<Hierarchy>).type !== "disk");
	originals.forEach((h, i) => {
		if (h.apiSource && clones[i]) pairs.push({ originalId: hier.sourceStoreKey(original, h), cloneId: hier.sourceStoreKey(clone, clones[i]) });
	});
	forEachHierarchyPair(original, clone, (o, c) => pairs.push(...collectApiSourceNodeIdPairs(o, c)));
	return pairs;
}

/** PR-5 (G6/F6 mirror of R3/G7 above): an Outside-Vault Folder source's device-local absolute path
 * (`FolderSourcePathStore`, keyed by node id) has no home in `duplicateNode`'s return value either —
 * same id-pairing approach, scoped to `folderSource?.location === "outside"` instead of `apiSource`. */
export function collectOutsideFolderSourceNodeIdPairs(original: ViewNode, clone: ViewNode): ApiSourceIdPair[] {
	const pairs: ApiSourceIdPair[] = [];
	if (hier.hierarchyListOf(original).some((h) => h.folderSource?.location === "outside")) pairs.push({ originalId: original.id, cloneId: clone.id });
	forEachHierarchyPair(original, clone, (o, c) => pairs.push(...collectOutsideFolderSourceNodeIdPairs(o, c)));
	return pairs;
}

/** G7 (extended to G4's static rows): a deep copy of a Folder's per-id row state — `noteRef` is itself
 * an object, so a shallow copy of the map would still leave both copies' rows pointing at (and able to
 * mutate) the very same `UnitRef`. Atlas-18 (G17): the same goes for an Item override's `clickAction`,
 * which is copied as a new object here; `cloneNode` then strips it, since an override lives on the item
 * and is never carried across by a duplicate (E7). */
export function cloneApiItemState(state: Record<string, ApiItemState>): Record<string, ApiItemState> {
	const out: Record<string, ApiItemState> = {};
	for (const [id, item] of Object.entries(state)) {
		out[id] = { ...item, noteRef: item.noteRef ? { ...item.noteRef } : item.noteRef };
		if (item.clickAction) out[id].clickAction = { ...item.clickAction };
	}
	return out;
}

/** G4/T2: a Folder has API rows to show — either a live source (even before its first refresh
 * fills any rows) or static rows left on a row by older data with no source — gated on this, never on
 * `apiSource` alone, so removing the source doesn't also hide the rows it leaves behind. PR-7:
 * `csvSource` is the same kind of live source as `apiSource` for this purpose. PR-8: so is
 * `markdownTableSource`. */
export function nodeHasApiRows(node: ViewNode | Pick<SourceFields, "apiSource" | "csvSource" | "markdownTableSource" | "apiItemOrder">): boolean {
	// A `ViewNode` is asked about the hierarchy it SHOWS: a Meta hierarchy shown beside a source has no source
	// rows to show. Source fields themselves (`apiOwner`, a hierarchy) are asked directly.
	const fields = "id" in node ? hier.shownFieldsOf(node) : node;
	return (
		Boolean(fields.apiSource) ||
		Boolean(fields.csvSource) ||
		Boolean(fields.markdownTableSource) ||
		Boolean(fields.apiItemOrder && fields.apiItemOrder.length > 0)
	);
}

/** PR-1 (G11a): every bucket node can hold a data source — an Atlas folder (meta), a unit (file, module,
 * block or promoted folder). Every node type is currently `"meta"` or `"unit"`, so this is effectively
 * "the node exists" — a deliberate seam for PR-2 rather than a real type-narrowing check. One predicate
 * serves every source setter and `refreshFolderSource`, so no call site needs to know which kind of
 * node it was handed. PR-1 R6: the explorer's own source walks (`nodeHasApiRows` and friends) don't call
 * this — it only gates the setters above. */
export function canHoldSource(node: Pick<ViewNode, "type">): boolean {
	return node.type === "meta" || node.type === "unit";
}

export interface MetaTarget {
	id: string | null;
	label: string;
}

/** Every meta folder in a view's tree, breadcrumb-labelled, for "Place in view ▸" pickers. */
export function flattenMetaFolders(nodes: ViewNode[], trail: string[] = []): MetaTarget[] {
	const out: MetaTarget[] = [];
	for (const node of nodes) {
		if (node.type !== "meta") continue;
		const label = [...trail, node.label ?? ""].join(" › ");
		out.push({ id: node.id, label });
		out.push(...flattenMetaFolders(hier.childrenOf(node), [...trail, node.label ?? ""]));
	}
	return out;
}

interface FoundNode {
	node: ViewNode;
	siblings: ViewNode[];
	index: number;
}

/** A managed row found by `ViewsManager.collectManagedMatches`: its parent list, the `ViewNode` that
 * list belongs to (`undefined` only when the row sits at the view's own top level, with no parent
 * row to attach a placeholder to), its slot there, and how deep it sits in the view. */
type ManagedMatch = { list: ViewNode[]; parent: ViewNode | undefined; holder: hier.HierarchyLike | undefined; index: number; node: ViewNode; depth: number };

/**
 * F9 — views (named arrangements of units into a bucket tree) with storage/integrity. The bucket
 * is a drawing over the vault, never a second copy of it: placing/removing/reparenting a node here
 * never touches the filesystem (Part 7's own warning) — the only paths that do are F3/F4's
 * `createInterfaceNote`/`Add block`, both outside this file entirely.
 */
export class ViewsManager {
	private views: View[];
	private activeViewId: string;
	private changeListeners = new Set<(persisted: boolean) => void>();
	/** PR-1.S1 (E10): false until `metadataCache` has resolved, seeded in the constructor (T1). */
	private metadataResolved: boolean;
	/** PR-1.F2 R2 fix: bumped on every change notification, so `getFolderSourceOwners`'s cache knows
	 * when a stored owner map might be stale without having to track every mutation site individually.
	 * PR-1 R3: this only holds if every write to a node's `folderSource` goes through `save()` or
	 * `notifyChange()` — both bump this counter, so no mutation site needs to touch it directly. A
	 * future direct mutation of `node.folderSource` that skips both would leave the cache stale. */
	private folderSourceOwnersVersion = 0;
	private folderSourceOwnersCache: { viewId: string; version: number; owners: Map<string, FolderSourceConfig> } | null = null;
	/** PR-2 (S3): per Outside-Vault source node, whether its path resolved at the last refresh. A flip
	 * (drive unplugged or reconnected) is the one change `refreshFolderSource` notifies for without a save. */
	private outsideConnection = new Map<string, boolean>();

	constructor(private app: App, initialViews: View[], initialActiveViewId: string, private persist: () => void) {
		sanitizeViewsApiFields(initialViews);
		this.views = initialViews.length > 0 ? initialViews : [createEmptyView(generateNodeId(), DEFAULT_VIEW_NAME)];
		this.activeViewId = this.views.some((v) => v.id === initialActiveViewId) ? initialActiveViewId : this.views[0].id;
		this.metadataResolved = metadataCacheIdle(app);
	}

	/** PR-2 (R3): `persisted` is `true` only for a call that came through `save()` — a real,
	 * persisted structural/sort change — and `false` for a bare `notifyChange()`, which just
	 * nudges a re-render for something only visible on screen (a note edit's metadata resolve, a
	 * no-op data-source refresh) without anything in the tree actually changing. A listener that
	 * must fire only on "the tree changes" (G9's Modified-sort refresh gate) reads this flag
	 * instead of treating every notification as a tree change. */
	onChange(cb: (persisted: boolean) => void): () => void {
		this.changeListeners.add(cb);
		return () => this.changeListeners.delete(cb);
	}

	private save(): void {
		// "Rows with no children store nothing": an empty Meta hierarchy (a placement was removed, a move emptied it) is
		// dropped here, before anything is written, so `data.json` never carries one.
		for (const view of this.views) {
			hier.pruneEmptyHierarchies(view.root);
			hier.claimRowSorts(view.root);
		}
		this.persist();
		this.notifyChange(true);
	}

	/** Re-renders listeners without persisting anything — for a change that is only visible on screen
	 * (e.g. an Outside-Vault source's unresolved/reconnected state), which `save` alone would skip.
	 * `persisted` defaults to `false` here; only `save()` ever passes `true` (see `onChange`). */
	notifyChange(persisted = false): void {
		this.folderSourceOwnersVersion++;
		// Render log: every render this notification starts is named `views-change`, whichever listener
		// queues it first. Without this, a listener registered ahead of the explorer's (main.ts's
		// Folder-source sync, which notifies the unit index inline) would get the render logged as
		// `unit-index`. The outermost cause still wins, so a drop or a source refresh keeps its own kind.
		withRenderCause("views-change", () => {
			for (const cb of this.changeListeners) cb(persisted);
		});
	}

	/** PR-1.F2 R2 fix: one id→`FolderSourceConfig` map for `viewId`'s managed-row owners, built with a
	 * single tree walk and cached until the next change notification — `managedRowFilterState` used to
	 * call `getNode` (its own whole-tree walk) for every managed row it was asked about, which made a
	 * render with many managed rows O(n^2). Re-walks only when nothing cached yet, the view changed, or
	 * a mutation has happened since the cached map was built.
	 *
	 * PR-1 R3: this cache holds a single view's map at a time, so switching between views rebuilds it
	 * on every switch rather than keeping one map per view — cheap today since every mutation site
	 * (`setFolderSource`, the rename rewrite, sanitize) already routes through `save()`/`notifyChange()`
	 * to bump `folderSourceOwnersVersion`. Neither is a bug now; both assumptions break if a future
	 * mutation site writes `node.folderSource` directly without going through one of those two calls. */
	private getFolderSourceOwners(viewId: string): Map<string, FolderSourceConfig> {
		const cached = this.folderSourceOwnersCache;
		if (cached && cached.viewId === viewId && cached.version === this.folderSourceOwnersVersion) return cached.owners;
		const owners = new Map<string, FolderSourceConfig>();
		const view = this.getView(viewId);
		if (view) {
			const walk = (nodes: ViewNode[]): void => {
				for (const node of nodes) {
					const folderSource = hier.folderSourceOf(node);
					if (folderSource) owners.set(node.id, folderSource);
					for (const list of hier.allChildLists(node)) walk(list);
				}
			};
			walk(view.root);
		}
		this.folderSourceOwnersCache = { viewId, version: this.folderSourceOwnersVersion, owners };
		return owners;
	}

	getViews(): View[] {
		return this.views;
	}

	getActiveViewId(): string {
		return this.activeViewId;
	}

	getActiveView(): View {
		return this.views.find((v) => v.id === this.activeViewId) ?? this.views[0];
	}

	getView(id: string): View | undefined {
		return this.views.find((v) => v.id === id);
	}

	setActiveViewId(id: string): void {
		if (!this.views.some((v) => v.id === id) || id === this.activeViewId) return;
		this.activeViewId = id;
		this.save();
	}

	/** F9 edge case: view names must be unique (case-insensitive, so "Default"/"default" collide). */
	private nameTaken(name: string, excludingId?: string): boolean {
		const lower = name.trim().toLowerCase();
		return this.views.some((v) => v.id !== excludingId && v.name.toLowerCase() === lower);
	}

	createView(name: string): View | null {
		const trimmed = name.trim();
		if (!trimmed || this.nameTaken(trimmed)) return null;
		const view = createEmptyView(generateNodeId(), trimmed);
		this.views.push(view);
		this.save();
		return view;
	}

	renameView(id: string, name: string): boolean {
		const trimmed = name.trim();
		const view = this.getView(id);
		if (!trimmed || !view || this.nameTaken(trimmed, id)) return false;
		view.name = trimmed;
		this.save();
		return true;
	}

	/** F9 edge case: deleting the last view recreates "Default". */
	deleteView(id: string): void {
		this.views = this.views.filter((v) => v.id !== id);
		if (this.views.length === 0) {
			this.views.push(createEmptyView(generateNodeId(), DEFAULT_VIEW_NAME));
		}
		if (this.activeViewId === id) {
			this.activeViewId = this.views[0].id;
		}
		this.save();
	}

	private findNode(nodes: ViewNode[], nodeId: string): FoundNode | null {
		for (let i = 0; i < nodes.length; i++) {
			if (nodes[i].id === nodeId) return { node: nodes[i], siblings: nodes, index: i };
			for (const list of hier.allChildLists(nodes[i])) {
				const found = this.findNode(list, nodeId);
				if (found) return found;
			}
		}
		return null;
	}

	/** R9(b): an Outside-Vault-managed child's `ref.path` is a bare name relative to its source's
	 * root (see `listOutsideChildrenWith`), not a vault path — it can collide with a real vault-root
	 * unit of the same name. Every ref-identity walk below (`findUnitNode`/`allPathsToRef`) must skip
	 * these nodes, or a real vault unit wrongly counts as "placed" (and vanishes from the Inbox)
	 * whenever some Outside source happens to have a same-named child. `root` is the whole view's
	 * tree, not just the subtree currently being walked, since a managed child can be dragged/nested
	 * anywhere in the view (R1 fix) — its owner is looked up by id across the full tree, never assumed
	 * to be an ancestor. */
	private isOutsideOwned(root: ViewNode[], node: ViewNode): boolean {
		if (!node.folderSourceManaged || !node.folderSourceOwnerId) return false;
		const owner = this.findNode(root, node.folderSourceOwnerId);
		return !!owner && hier.folderSourceOf(owner.node)?.location === "outside";
	}

	private findUnitNode(nodes: ViewNode[], ref: UnitRef, root: ViewNode[] = nodes): FoundNode | null {
		for (let i = 0; i < nodes.length; i++) {
			if (nodes[i].type === "unit" && nodes[i].ref && unitRefsEqual(nodes[i].ref as UnitRef, ref) && !this.isOutsideOwned(root, nodes[i])) {
				return { node: nodes[i], siblings: nodes, index: i };
			}
			for (const list of hier.allChildLists(nodes[i])) {
				const found = this.findUnitNode(list, ref, root);
				if (found) return found;
			}
		}
		return null;
	}

	isPlaced(viewId: string, ref: UnitRef): boolean {
		const view = this.getView(viewId);
		return !!view && this.findUnitNode(view.root, ref) !== null;
	}

	/** PR-3.F1 (R2 review): the node id `ref` is currently placed under in `viewId`, or `null` if it
	 * isn't placed there at all — a thin public accessor over the same `findUnitNode` walk
	 * `isPlaced`/`placeUnit` already use. No longer used to recover the id `placeUnit` itself just
	 * created or moved (R2: a duplicated ref makes that a divergent, possibly-wrong walk) — `placeUnit`
	 * now returns that node directly. Kept as a general "is this ref already here, and where" query. */
	getNodeIdForRef(viewId: string, ref: UnitRef): string | null {
		const view = this.getView(viewId);
		if (!view) return null;
		return this.findUnitNode(view.root, ref)?.node.id ?? null;
	}

	/** PR-3.F1 (R5 review): the same Outside-Vault-managed-row check the explorer's own drag-and-drop
	 * guard applies (never drag one of these rows, never accept a drop onto one) — exposed here so a
	 * non-UI caller (the MCP arranging tools) can refuse the same cases without duplicating the
	 * owner-lookup `isOutsideOwned` already implements. `false` for an unknown view or node, same as
	 * every other node-shaped query on this class. */
	isOutsideManagedNode(viewId: string, nodeId: string): boolean {
		const view = this.getView(viewId);
		if (!view) return false;
		const node = this.findNode(view.root, nodeId)?.node;
		return !!node && this.isOutsideOwned(view.root, node);
	}

	/** PR-1.F1 R3: built on `placedRefKeys`'s walk rather than its own `findUnitNode` pass, so the
	 * "+" picker's placed-set and this check can never disagree about what counts as placed (the
	 * Outside-owned skip rule lives in one place). */
	isPlacedAnywhere(ref: UnitRef): boolean {
		return this.placedRefKeys().has(unitRefKey(ref));
	}

	/** PR-1.F1: every unit ref key placed in any view, collected in one walk. The "+" picker tests
	 * each candidate against this Set rather than calling `isPlacedAnywhere` per folder (a tree walk
	 * each time). Skips the same Outside-owned nodes `findUnitNode` skips. */
	placedRefKeys(): Set<string> {
		const keys = new Set<string>();
		const collect = (nodes: ViewNode[], root: ViewNode[]): void => {
			for (const node of nodes) {
				if (node.type === "unit" && node.ref && !this.isOutsideOwned(root, node)) keys.add(unitRefKey(node.ref));
				for (const list of hier.allChildLists(node)) collect(list, root);
			}
		};
		for (const view of this.views) collect(view.root, view.root);
		return keys;
	}

	/** Every placement of this ref across every view, as breadcrumb-able (view name, meta-folder
	 * path) pairs. PR 13: one entry per *placement*, not per view — duplicating a unit can now put
	 * it in more than one spot within the very same view, and the old first-match-only walk would
	 * have silently under-reported that (only ever showing one of the two, or more, placements). */
	getPlacements(ref: UnitRef): { viewName: string; path: string[] }[] {
		const placements: { viewName: string; path: string[] }[] = [];
		for (const view of this.views) {
			for (const path of this.allPathsToRef(view.root, ref, [])) {
				placements.push({ viewName: view.name, path });
			}
		}
		return placements;
	}

	/** PR 12: a unit can now be a meta-nesting parent too, not just meta folders — walked here using
	 * its own basename as the breadcrumb segment rather than the fully-resolved display text
	 * `resolveRef` would give (that needs async work this synchronous path-builder has no access
	 * to; a raw basename is a reasonable stand-in for a tooltip trail). Without this, a unit placed
	 * under another unit would silently report as "not placed anywhere" here, even though it is.
	 * PR 13: collects *every* match in the subtree instead of stopping at the first — a duplicated
	 * unit can now legitimately appear more than once in the same view, including nested inside a
	 * different placement of itself. */
	private allPathsToRef(nodes: ViewNode[], ref: UnitRef, trail: string[], root: ViewNode[] = nodes): string[][] {
		const out: string[][] = [];
		for (const node of nodes) {
			if (node.type === "unit" && node.ref && unitRefsEqual(node.ref, ref) && !this.isOutsideOwned(root, node)) out.push(trail);
			if (node.type === "meta") {
				for (const list of hier.allChildLists(node)) out.push(...this.allPathsToRef(list, ref, [...trail, node.label ?? ""], root));
			} else if (node.type === "unit" && node.ref && hier.hasAnyChild(node)) {
				const basename = node.ref.path.split("/").pop() ?? node.ref.path;
				for (const list of hier.allChildLists(node)) out.push(...this.allPathsToRef(list, ref, [...trail, basename], root));
			}
		}
		return out;
	}

	/** Places `ref` under `parentId` (or bucket root if null). Moves it if already placed elsewhere
	 * in this view, rather than creating a duplicate node for the same unit. PR 13 review (A16): the
	 * "already placed" branch used to splice out that instance and replace it with a brand-new node
	 * (`children: []`), discarding whatever it had — dead code before duplication existed (only one
	 * placement per ref per view was ever possible), now reachable: "Place in view…" onto a ref that
	 * has meta-nested children silently dropped the subtree. Fixed the same way `handleDrop`'s
	 * reparent path and `unplaceUnit` already were — move the real node in place instead of
	 * discarding and recreating it, so its id/children travel with it.
	 *
	 * PR-3.F1 (R1 review): refuses when `ref` is already placed as some node X and `parentId` is X
	 * itself or one of X's descendants — the same cycle `moveNode` already refuses via
	 * `isSameOrDescendant`. Before this, placing X under its own descendant spliced X out of the tree
	 * and pushed it into its own subtree, which silently dropped X (and everything under it) out of
	 * `view.root` entirely. Returns `null` on that refusal, same as `moveNode` returning `false`.
	 *
	 * PR-3.F1 (R2 review): returns the node that was actually moved or created, rather than leaving
	 * the caller to re-find it via `getNodeIdForRef` — a second `findUnitNode` walk after a duplicated
	 * ref (PR 13) has more than one placement can resolve to the *other* copy, not the one this call
	 * just moved.
	 *
	 * PR-1 (G10/G15): also stamps `placedAt` for a brand-new node, and for an already-placed one
	 * moved here from a *different* parent. A same-parent placement ("Place in" onto the node's own
	 * current parent) leaves the stamp alone, same as `moveNode`'s same-parent reorder (G10: a
	 * same-parent action must not restamp).
	 *
	 * PR-3 (G1/E1 for the inbox): `position`, when given, is the index among `parentId`'s (or the
	 * bucket root's) `children` this unit lands at — an inbox drop on a row's edge, not just its
	 * middle. Omitted (the only way every pre-PR-3 caller still calls this), it appends, same as
	 * before. Out of range, it clamps to the end rather than throwing or silently dropping the
	 * unit. Like `moveNode`, `position` is read against the array as it stood before this call
	 * removes the unit: when the unit is already placed in this same parent above `position`,
	 * removing it shifts every later slot left by one, so the index is adjusted by one to
	 * compensate. The inbox drop never hits that case (an inbox unit isn't placed in this view),
	 * but a "Place in" onto the unit's own parent could. */
	placeUnit(viewId: string, ref: UnitRef, parentId: string | null, position?: number, hierarchyId?: string): ViewNode | null {
		const view = this.getView(viewId);
		if (!view) return null;
		const existing = this.findUnitNode(view.root, ref);
		if (existing && parentId && this.isSameOrDescendant(existing.node, parentId)) return null;
		const parent = parentId ? this.findNode(view.root, parentId) : null;
		const targetChildren = this.writeListOf(view, parent, hierarchyId);
		if (!targetChildren) return null;
		let node: ViewNode;
		const sameParent = !!existing && existing.siblings === targetChildren;
		const insert = (n: ViewNode): void => {
			if (position === undefined) targetChildren.push(n);
			else {
				const adjusted = sameParent && existing && existing.index < position ? position - 1 : position;
				targetChildren.splice(Math.max(0, Math.min(adjusted, targetChildren.length)), 0, n);
			}
		};
		if (existing) {
			[node] = existing.siblings.splice(existing.index, 1);
			if (!sameParent) node.placedAt = Date.now();
			insert(node);
		} else {
			node = { id: generateNodeId(), type: "unit", ref, placedAt: Date.now() };
			insert(node);
		}
		this.save();
		return node;
	}

	/** PR-3.F2 R1 fix: appends a brand-new node for `ref` under `parentId`, and never relocates an
	 * existing placement of the same ref anywhere else in the view — unlike `placeUnit`, which
	 * moves one in instead of creating a duplicate (the right call for "Place in view…" on a ref
	 * the user picked deliberately). "Add under" kinds (File now, Module later) create a brand-new
	 * file/folder on disk and must nest *that*, not silently relocate some unrelated existing node
	 * that happens to share its freshly-typed name — including a greyed missing row whose file is
	 * gone but whose node (and whatever subtree it still carries) lingers in the view (missing refs
	 * are never auto-removed), or, worse, an existing node that is an *ancestor* of `parentId`:
	 * `placeUnit` would splice that ancestor out of its current spot and push it into its own
	 * descendant's children, creating a cycle and silently dropping the whole subtree out of
	 * `view.root`. Always creating a fresh node here sidesteps both cases entirely — nothing is
	 * ever spliced out of its current place. Returns the new node, or `null` only if the view
	 * itself is gone (an unresolved `parentId` falls back to the view root, same as `placeUnit`). */
	placeNewUnit(viewId: string, ref: UnitRef, parentId: string | null): ViewNode | null {
		const view = this.getView(viewId);
		if (!view) return null;
		const parent = parentId ? this.findNode(view.root, parentId) : null;
		const targetChildren = parent ? hier.mutableChildren(parent.node) : view.root;
		const node: ViewNode = { id: generateNodeId(), type: "unit", ref };
		targetChildren.push(node);
		this.save();
		return node;
	}

	/** Removes *every* placement of `ref` in this view — used when the ref itself has stopped being
	 * a valid unit (demoted/deleted) and needs purging wherever it appears, not just one instance.
	 * PR 13: a duplicated unit can now legitimately have more than one placement in the same view,
	 * so this loops until none are left rather than stopping after the first match (which used to
	 * leave stale duplicates behind). For removing one specific row the user is actually looking at,
	 * use `unplaceNode` instead — this one doesn't know or care which instance you meant. PR 12: each
	 * removal follows the shared removal rule (`removeByRule`), the same one `unplaceNode` and
	 * `deleteMetaFolder` apply — nothing organizational should silently vanish.
	 *
	 * The rule can drop whole subtrees (source rows, Disk, the rows of Meta hierarchies that do not lift), so
	 * this returns the ids of the removed rows that held a live data source in any of their hierarchies: the
	 * caller clears each one's device-local state (`forgetDeviceLocalSourceState`: API headers, Outside-Vault
	 * path), which is keyed by node id and would otherwise outlive the row. A row that lifted keeps its state
	 * and is not listed. */
	unplaceUnit(viewId: string, ref: UnitRef): string[] {
		const view = this.getView(viewId);
		if (!view) return [];
		const sourcedRemoved = new Set<string>();
		let changed = false;
		let found = this.findUnitNode(view.root, ref);
		while (found) {
			const sourcedIds = new Set(hier.subtreeOf([found.node]).filter(nodeHoldsLiveDataSource).map((row) => row.id));
			const result = this.removeByRule(view, found);
			for (const id of result.removedNodeIds) if (sourcedIds.has(id)) sourcedRemoved.add(id);
			changed = true;
			found = this.findUnitNode(view.root, ref);
		}
		if (changed) this.save();
		return [...sourcedRemoved];
	}

	/** PR-1 T5: a folder-source owner's own managed children (`folderSourceManaged` with
	 * `folderSourceOwnerId` pointing at `node`) have no identity once that owner is gone — an
	 * Outside-Vault one's `ref.path` isn't even a real vault path without the owner to keep its
	 * "never open/drag/rename this" protections active (see `isSourceManagedNodeId`), so promoting
	 * it to a plain top-level row the same way an ordinary child is promoted would leave it broken
	 * and live. Dropped along with the owner instead; a manually-placed, non-managed child is
	 * promoted as before.
	 *
	 * R1 fix: an Inside-Vault owner's managed children ARE real vault paths, and stay ordinary drop
	 * zones the whole time the owner lives (`isOutsideManagedUnit`/the row-level drop gate in
	 * `explorer-view.ts` only ever block an Outside-Vault one), so a user can hand-nest their own unit
	 * under one. Dropping every managed child here regardless of location silently discarded that
	 * hand-nested grandchild along with its managed parent, instead of lifting it one level like
	 * every other removal. Only an Outside-Vault owner's managed children are dropped now; an
	 * Inside-Vault owner's are promoted like any other child, subtree and all.
	 *
	 * R1 fix (round 2): that last clause was wrong — a missing owner id is NOT treated as "not managed"
	 * everywhere. `collectManagedMatches`/`reconcileFolderSourceDeletesForPath` still match a promoted
	 * row purely on its own still-true `folderSourceManaged`, so a later delete of it finds no owner,
	 * computes no placeholder, and the row vanishes outright instead of showing a greyed missing row
	 * (the rename path already guards exactly this at `onVaultRename`'s `leftSource`; the delete path
	 * had no equivalent). `canSwapNode`/`swapNodeWithUnit`/`swapNodeForAtlasFolder` refuse it too, since
	 * they also only check `folderSourceManaged`. And `reconcileManagedChildren` never checks the owner
	 * id at all, so a different source's reconcile would mistake it for one of its own already-managed
	 * rows if the user ever re-nests it underneath. `releaseManagedChildren`, called by both callers of
	 * this method, clears `folderSourceManaged`/`folderSourceOwnerId`/`folderSourceHiddenAtSave` from
	 * every row the removed owner manages anywhere in the view, not just these direct children. */
	private promotableChildren(node: ViewNode, rows: ViewNode[]): ViewNode[] {
		const dropsManagedChildren = hier.folderSourceOf(node)?.location === "outside";
		return rows.filter((child) => !(dropsManagedChildren && child.folderSourceManaged && child.folderSourceOwnerId === node.id));
	}

	/** R1 fix (round 2): releases every row `node` still manages anywhere in `view` once `node` itself is
	 * about to be removed — not only the direct children `promotableChildren` just promoted, but any
	 * managed row the user has since dragged or nested elsewhere in the tree (`reconcileManagedChildren`'s
	 * own "managed row that got dragged out" case). A released row loses its managed identity entirely, so
	 * every lookup that gates on `folderSourceManaged` (delete reconciliation, Swap, another source's own
	 * reconcile) treats it as an ordinary row from here on, exactly like one that was never Folder-source-
	 * managed. An Outside-Vault owner's managed children are dropped whole by `promotableChildren` instead
	 * (see its own doc comment) — their `ref.path` is never a real vault path without the owner, so there
	 * is nothing left to release for those, and this is a no-op for them. Also a no-op for a node that
	 * never carried a Folder source at all (an ordinary meta folder or unit), since nothing else in the
	 * view can have `folderSourceOwnerId === node.id` in that case. */
	private releaseManagedChildren(view: View, node: ViewNode): void {
		if (hier.folderSourceOf(node)?.location === "outside") return;
		const release = (nodes: ViewNode[]): void => {
			for (const n of nodes) {
				if (n.folderSourceManaged && n.folderSourceOwnerId === node.id) {
					delete n.folderSourceManaged;
					delete n.folderSourceOwnerId;
					delete n.folderSourceHiddenAtSave;
				}
				for (const list of hier.allChildLists(n)) release(list);
			}
		};
		release(view.root);
	}

	/** Removes one specific node instance by id, regardless of what other placements of the same
	 * unit (if any, via PR 13's duplication) might also exist — this is what "Remove from view",
	 * the Delete key, and dragging a row back to the inbox all actually mean: get rid of *this* row,
	 * not every copy of the unit it happens to reference. PR-3 of "Hierarchies per item": the one
	 * removal rule (`removeByRule`) decides what happens to what is under it, by the hierarchy the row
	 * shows. Returns what left the view and what lifted, so a caller can clear device-local state for
	 * every row that is gone (after its confirmation); `null` for a row that is not in the view (a
	 * repeat removal is a no-op). */
	unplaceNode(viewId: string, nodeId: string): RemovalResult | null {
		const view = this.getView(viewId);
		if (!view) return null;
		const found = this.findNode(view.root, nodeId);
		if (!found) return null;
		const result = this.removeByRule(view, found);
		this.save();
		return result;
	}

	/** The one removal rule, applied to a row found in `view` (`hier.planRemoval` says what lifts, what goes
	 * to the inbox and what is deleted). It changes the tree and nothing else: no save, no device-local state.
	 * A lifted row stays placed; a row sent to the inbox is simply no longer in the tree, so it is an
	 * ordinary unplaced inbox row unless the same unit is placed elsewhere in the view (`isPlaced`, which keys on
	 * the unit's ref, so it stays placed and never reaches the inbox). Nothing here writes to disk. */
	private removeByRule(view: View, found: FoundNode): RemovalResult {
		const { node } = found;
		const plan = this.planRemovalFor(view, found);
		const lifted = this.promotableChildren(node, plan.lifted);
		const droppedManaged = plan.lifted.filter((row) => !lifted.includes(row));
		const dropped = hier.subtreeOf([...droppedManaged, ...plan.sourceRows, ...plan.toInbox.flatMap((group) => group.rows)]);
		// Only the removed row itself is remembered on its owner's `removedRefs`. A managed row of another
		// Folder source that was hand-nested under it and now goes to the inbox is not: the user removed its
		// ancestor, not it, so it comes back to its own source as a fresh row on the next refresh.
		this.rememberFolderSourceRemoval(view, node);
		found.siblings.splice(found.index, 1, ...lifted);
		this.releaseManagedChildren(view, node);
		for (const row of dropped) if (hier.hasAnyFolderSource(row)) this.releaseManagedChildren(view, row);
		return { removedNodeIds: [node.id, ...dropped.map((row) => row.id)], liftedIds: lifted.map((row) => row.id), sentToInbox: this.inboxReport(view, plan.toInbox) };
	}

	/** PR-13: the units the removal just sent to the inbox, one entry per unit and hierarchy, in order. Run after
	 * the rows left the tree, so a unit still placed elsewhere in the view (`placed`, keyed on the unit's ref as
	 * `isPlaced` is) stays placed and is not reported, matching what the inbox then shows. */
	private inboxReport(view: View, groups: hier.RemovalPlan["toInbox"]): RemovalResult["sentToInbox"] {
		if (groups.length === 0) return [];
		const placed = new Set<string>();
		hier.walkTree(view.root, (row) => {
			if (row.type === "unit" && row.ref) placed.add(unitRefKey(row.ref));
		});
		const out: RemovalResult["sentToInbox"] = [];
		const seen = new Set<string>();
		for (const group of groups) {
			for (const row of hier.subtreeOf(group.rows)) {
				if (row.type !== "unit" || !row.ref) continue;
				const key = `${group.name}\u0000${unitRefKey(row.ref)}`;
				if (placed.has(unitRefKey(row.ref)) || seen.has(key)) continue;
				seen.add(key);
				out.push({ hierarchy: group.name, ref: row.ref, ...(row.label !== undefined ? { label: row.label } : {}) });
			}
		}
		return out;
	}

	/** PR-13: whether the row is a row of a data source (a Folder source's managed row, or any row sitting in a
	 * sourced hierarchy's list), which the UI never drags: the MCP `move_node` refuses it the same way. */
	isSourceRow(viewId: string, nodeId: string): boolean {
		const view = this.getView(viewId);
		const found = view ? this.findNode(view.root, nodeId) : null;
		return !!view && !!found && (found.node.folderSourceManaged === true || this.sourcedListOwner(view, found.siblings) !== undefined);
	}

	/** The row whose sourced hierarchy holds `siblings`, or `undefined` when `siblings` is not a sourced list (the
	 * view root, a Meta hierarchy, a row's own legacy list): a row in a sourced list cannot lift hand-placed rows
	 * into its slot. */
	private sourcedListOwner(view: View, siblings: ViewNode[]): ViewNode | undefined {
		let owner: ViewNode | undefined;
		hier.walkTree(view.root, (parent) => {
			const entry = hier.childListEntries(parent).find((candidate) => candidate.list === siblings);
			if (entry && hier.isSourceType((entry.holder as Hierarchy).type)) owner = parent;
			return entry !== undefined;
		});
		return owner;
	}

	/** `hier.planRemoval` for a row found in `view`, with one addition: a row that sits in a Folder source's list
	 * and carries Meta rows of its own sends them to the inbox, except a row that same source manages (one the
	 * user nested under it by hand). That one is a source row, not a hand-placed one, so it lifts into the removed
	 * row's slot in the source's list and stays managed, as it did before removal followed the hierarchy. */
	private planRemovalFor(view: View, found: FoundNode): hier.RemovalPlan {
		const owner = this.sourcedListOwner(view, found.siblings);
		const plan = hier.planRemoval(found.node, owner !== undefined);
		if (!owner) return plan;
		const managedHere = (row: ViewNode): boolean => row.folderSourceManaged === true && row.folderSourceOwnerId === owner.id;
		for (const group of plan.toInbox) {
			plan.lifted.push(...group.rows.filter(managedHere));
			group.rows = group.rows.filter((row) => !managedHere(row));
		}
		plan.toInbox = plan.toInbox.filter((group) => group.rows.length > 0);
		return plan;
	}

	/** What removing these rows would do, for the confirmation (nothing is changed): how many source rows are
	 * deleted and how many of those carry a status or a note, how many placed items and how many items of other
	 * hierarchies go back to the inbox (a unit that is also placed elsewhere in the view stays placed, so it is not
	 * counted), what lifts, and whether any row holds a live data source. `needsConfirm` is true only when
	 * something beyond a plain removal would happen: source rows deleted, or a non-empty Meta hierarchy that does
	 * not lift. Several rows are summed once each (a row selected twice, or under another selected row, counts once). */
	describeRemoval(viewId: string, nodeIds: string[]): RemovalImpact {
		const impact: RemovalImpact = {
			rows: 0,
			rowsWithStatus: 0,
			rowsWithNote: 0,
			placedItems: 0,
			inboxItems: 0,
			inboxFolders: 0,
			inboxHierarchyNames: [],
			lifted: 0,
			holdsLiveSource: false,
			needsConfirm: false,
		};
		const view = this.getView(viewId);
		if (!view) return impact;
		const selected = new Set<ViewNode>();
		const sourceRows = new Set<ViewNode>();
		const synthetic = new Set<ApiItemState>();
		const inboxRows = new Set<ViewNode>();
		const names = new Set<string>();
		const lifted = new Set<ViewNode>();
		for (const id of nodeIds) {
			const found = this.findNode(view.root, id);
			if (!found || selected.has(found.node)) continue;
			selected.add(found.node);
			const plan = this.planRemovalFor(view, found);
			if (hier.hasAnySource(found.node)) impact.holdsLiveSource = true;
			for (const row of this.promotableChildren(found.node, plan.lifted)) lifted.add(row);
			for (const row of plan.sourceRows) sourceRows.add(row);
			for (const state of plan.syntheticRows) synthetic.add(state);
			for (const group of plan.toInbox) {
				names.add(group.name);
				for (const row of group.rows) inboxRows.add(row);
			}
		}
		this.tallyRemoval(view, impact, { selected, sourceRows, synthetic, inboxRows, names, lifted });
		return impact;
	}

	/** The counting half of `describeRemoval`, shared with `describeHierarchyDelete`: fills `impact` for the rows
	 * that would leave `view` (`selected`, the source rows and everything under them, the rows going to the inbox). */
	private tallyRemoval(
		view: View,
		impact: RemovalImpact,
		parts: {
			selected: Set<ViewNode>;
			sourceRows: Set<ViewNode>;
			synthetic: Set<ApiItemState>;
			inboxRows: Set<ViewNode>;
			names: Set<string>;
			lifted: Set<ViewNode>;
		}
	): void {
		const { selected, sourceRows, synthetic, inboxRows, names, lifted } = parts;
		const sourceTops = hier.subtreeOf([...sourceRows]);
		const gone = new Set<ViewNode>([...selected, ...sourceTops, ...hier.subtreeOf([...inboxRows])]);
		// A unit still placed somewhere that stays is not sent to the inbox.
		const staying = new Set<string>();
		hier.walkTree(view.root, (row) => {
			if (!gone.has(row) && row.type === "unit" && row.ref) staying.add(unitRefKey(row.ref));
		});
		const countUnits = (rows: ViewNode[]): number => {
			const seen = new Set<string>();
			for (const row of rows) {
				if (row.type === "meta") impact.inboxFolders++;
				else if (row.ref) {
					const key = unitRefKey(row.ref);
					if (!staying.has(key)) seen.add(key);
				}
			}
			return seen.size;
		};
		impact.rows = synthetic.size;
		for (const row of sourceTops) {
			if (!sourceRows.has(row) && !row.folderSourceManaged) continue;
			impact.rows++;
			if (row.explicitStatusId !== undefined) impact.rowsWithStatus++;
		}
		for (const state of synthetic) {
			if (state.explicitStatusId !== undefined) impact.rowsWithStatus++;
			if (state.noteRef !== undefined) impact.rowsWithNote++;
		}
		// Items hand-placed under source rows (not the source rows themselves) go back to the inbox.
		const handPlaced = sourceTops.filter((row) => !sourceRows.has(row) && !row.folderSourceManaged);
		impact.placedItems = countUnits(handPlaced);
		impact.inboxItems = countUnits(hier.subtreeOf([...inboxRows]));
		impact.inboxHierarchyNames = [...names];
		impact.lifted = lifted.size;
		impact.needsConfirm = impact.rows > 0 || sourceRows.size > 0 || inboxRows.size > 0;
	}

	/** PR-11 (G4): what deleting the sourced hierarchy `hierarchyId` of a row would do, for its confirmation
	 * (nothing is changed): the rows deleted (a Folder source's managed rows plus the API, CSV and Markdown Table
	 * rows that have no node), how many carry a status or a note, and how many items placed under those rows go back
	 * to the inbox (an item that is also placed elsewhere in the view stays placed, so it is not counted). `null` for
	 * a hierarchy that is not a stored data-source hierarchy of the row. Always `needsConfirm` (it holds a source);
	 * `holdsLiveSource` says whether API headers or an Outside-Vault path on this device go with it. */
	describeHierarchyDelete(viewId: string, nodeId: string, hierarchyId: string): RemovalImpact | null {
		const host = this.hierarchyHost(viewId, nodeId);
		const holder = host ? (hier.storedHierarchyOf(host.node, hierarchyId) as Hierarchy | undefined) : undefined;
		if (!host || !holder || !hier.isSourceType(holder.type)) return null;
		const impact: RemovalImpact = {
			rows: 0,
			rowsWithStatus: 0,
			rowsWithNote: 0,
			placedItems: 0,
			inboxItems: 0,
			inboxFolders: 0,
			inboxHierarchyNames: [],
			lifted: 0,
			holdsLiveSource: holder.apiSource !== undefined || holder.folderSource?.location === "outside",
			needsConfirm: true,
		};
		this.tallyRemoval(host.view, impact, {
			selected: new Set(),
			sourceRows: new Set(holder.children),
			synthetic: new Set(Object.values(holder.apiItemState ?? {})),
			inboxRows: new Set(),
			names: new Set(),
			lifted: new Set(),
		});
		impact.needsConfirm = true;
		return impact;
	}

	/** R1 fix: when a Folder-source-managed row is removed from the view entirely (not moved or
	 * renested elsewhere, which `refreshFolderSource`'s whole-view search already tolerates without
	 * this), remembers its ref on the owning source's `removedRefs` so the next refresh treats it as
	 * "the user removed this," not "never resolved yet," and doesn't recreate it — the same permanence
	 * any other removal in this codebase already has. No-op for a node that isn't Folder-source-managed,
	 * or whose owning node no longer carries a Folder source. */
	private rememberFolderSourceRemoval(view: View, node: ViewNode): void {
		if (!node.folderSourceManaged || !node.ref || !node.folderSourceOwnerId) return;
		// PR-1.F2 (F4/G7): removing a "filtered out" row never blocks it. If it matches again, it returns as
		// a fresh row on the next refresh, so nothing is remembered.
		if (this.managedRowFilterState(view.id, node) === "filteredOut") return;
		const owner = this.findNode(view.root, node.folderSourceOwnerId);
		const source = owner ? hier.folderSourceOf(owner.node) : undefined;
		if (!source) return;
		const key = unitRefKey(node.ref);
		if (!source.removedRefs) source.removedRefs = [key];
		else if (!source.removedRefs.includes(key)) source.removedRefs.push(key);
	}

	/** PR-1.F2 (G5/G6/E11): the render-time state of one managed row under its Folder source's YAML rules,
	 * read from the metadata cache on every call and never stored (the owner lookup itself is cached by
	 * `getFolderSourceOwners`, R2 fix — only the match result is always fresh). Before the cache resolves,
	 * a row of a rule-filtered source is `hidden`, so no unfiltered row flashes (E10). A row whose file is
	 * gone keeps its normal look, since the existing delete rule owns that case. */
	managedRowFilterState(viewId: string, node: ViewNode): FolderRowFilterState {
		if (!node.folderSourceManaged || node.type !== "unit" || node.ref?.kind !== "file" || !node.folderSourceOwnerId) return "shown";
		const source = this.getFolderSourceOwners(viewId).get(node.folderSourceOwnerId);
		const rules = source && source.location === "inside" ? activeFolderRules(source) : [];
		if (!source || rules.length === 0) return "shown";
		if (!this.metadataResolved) return "hidden";
		const matches = this.rowMatches(node, rules);
		if (matches === undefined) return "shown";
		return folderRowFilterState(node, source.mode ?? "merge", matches);
	}

	/** PR-1.F2: whether a managed file row's file currently satisfies `rules`. `undefined` when the file is
	 * not in the vault (deleted or missing), so the caller leaves the row alone. Frontmatter comes from
	 * `metadataCache` only. */
	private rowMatches(node: ViewNode, rules: YamlFilterRule[]): boolean | undefined {
		const file = node.ref ? this.app.vault.getAbstractFileByPath(node.ref.path) : null;
		if (!(file instanceof TFile)) return undefined;
		return fileMatchesFolderRules(file, rules, (f) => this.app.metadataCache.getFileCache(f)?.frontmatter);
	}

	/** PR-1.F2 (G4): Save with changed rules sets or clears each managed row of this owner. A row that
	 * doesn't match is flagged hidden-at-save in merge and overwrite, and append never hides a row. A row
	 * that matches is unflagged, and every row is unflagged once no rules remain. Mode changes alone do
	 * not re-flag anything, so E11's render-time mode switch stays as it is. */
	private applyRulesToHiddenAtSave(view: View, ownerId: string, source: FolderSourceConfig | undefined): void {
		const rules = source && source.location === "inside" ? activeFolderRules(source) : [];
		const walk = (nodes: ViewNode[]): void => {
			for (const node of nodes) {
				if (node.folderSourceManaged && node.type === "unit" && node.ref?.kind === "file" && node.folderSourceOwnerId === ownerId) {
					const matches = rules.length === 0 ? true : this.rowMatches(node, rules);
					if (matches === true) delete node.folderSourceHiddenAtSave;
					else if (matches === false && source?.mode !== "append") node.folderSourceHiddenAtSave = true;
				}
				for (const list of hier.allChildLists(node)) walk(list);
			}
		};
		walk(view.root);
	}

	/** PR-1.F2 (G6): unflags every managed file row that matches again, in every view or in one owner's
	 * rows only. Returns whether anything changed, so a caller saves only when there is something to save. */
	private clearMatchedHiddenAtSave(views: View[], ownerId?: string): boolean {
		let changed = false;
		for (const view of views) {
			const owners = new Map<string, FolderSourceConfig>();
			const index = (nodes: ViewNode[]): void => {
				for (const node of nodes) {
					const folderSource = hier.folderSourceOf(node);
					if (folderSource?.location === "inside") owners.set(node.id, folderSource);
					for (const list of hier.allChildLists(node)) index(list);
				}
			};
			index(view.root);
			const walk = (nodes: ViewNode[]): void => {
				for (const node of nodes) {
					const source = node.folderSourceOwnerId ? owners.get(node.folderSourceOwnerId) : undefined;
					if (node.folderSourceHiddenAtSave && source && (ownerId === undefined || node.folderSourceOwnerId === ownerId)) {
						const rules = activeFolderRules(source);
						if (rules.length === 0 || this.rowMatches(node, rules) === true) {
							delete node.folderSourceHiddenAtSave;
							changed = true;
						}
					}
					for (const list of hier.allChildLists(node)) walk(list);
				}
			};
			walk(view.root);
		}
		return changed;
	}

	/** PR-1 (G10): a new Folder is "placed" into its parent (or the view root) the moment it's
	 * created, so it's stamped the same as any other new node. */
	addMetaFolder(viewId: string, parentId: string | null, label: string, hierarchyId?: string): ViewNode | null {
		const view = this.getView(viewId);
		if (!view) return null;
		const node: ViewNode = { id: generateNodeId(), type: "meta", label: label.trim() || "New folder", placedAt: Date.now() };
		const parent = parentId ? this.findNode(view.root, parentId) : null;
		const target = this.writeListOf(view, parent, hierarchyId);
		if (!target) return null;
		target.push(node);
		this.save();
		return node;
	}

	renameMetaFolder(viewId: string, nodeId: string, label: string): boolean {
		const trimmed = label.trim();
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!trimmed || !found || found.node.type !== "meta") return false;
		found.node.label = trimmed;
		this.save();
		return true;
	}

	/** Deleting a meta folder moves its children up one level, at the position it occupied — never
	 * deletes the children themselves, and never touches disk (they're labels, not folders).
	 * PR-1 T5: an Atlas folder can be a folder-source owner too, so it shares `unplaceNode`'s
	 * `promotableChildren` rule — its own managed children are dropped with it, not orphaned.
	 * PR-3 of "Hierarchies per item": it calls the same `removeByRule` as `unplaceNode`, so the two never
	 * drift; only the "is it an Atlas folder" guard differs. */
	deleteMetaFolder(viewId: string, nodeId: string): RemovalResult | null {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!view || !found || found.node.type !== "meta") return null;
		const result = this.removeByRule(view, found);
		this.save();
		return result;
	}

	/** PR-13 (G12): the list a write into `parent` (or the view root, when `parent` is null) lands in. With no
	 * `hierarchyId` that is the list the row shows, created as its Meta hierarchy when it has none, as a drop does.
	 * With one it is that stored Meta hierarchy, shown or not, and the shown hierarchy never changes; `null` when the
	 * row has no such Meta hierarchy (the caller has already checked the name, so this only guards a stale id). */
	private writeListOf(view: View, parent: FoundNode | null, hierarchyId?: string): ViewNode[] | null {
		if (!parent) return view.root;
		if (hierarchyId === undefined) return hier.mutableChildren(parent.node);
		return hier.metaChildrenOf(parent.node, hierarchyId) ?? null;
	}

	/** PR 13: deep-clones a node (unit or meta) — including its whole meta-nested subtree, if it
	 * has one — as a new sibling immediately after the original. New node ids throughout, but every
	 * clone still points at the same underlying unit (`ref`) or carries the same `label` as its
	 * original counterpart, and never touches disk. Grilled with Dan directly: no naming/numbering
	 * scheme — there's no non-fake way to give two siblings that reference the same disk path
	 * different display names, so duplicate labels are allowed outright rather than inventing a
	 * "meta name" override field just for this. */
	duplicateNode(viewId: string, nodeId: string): ViewNode | null {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found) return null;
		const clone = this.cloneNode(found.node);
		// PR-1 (G10/G16/E15): the clone's own root gets a fresh stamp (it's being newly placed as
		// a sibling, right now); its cloned subtree keeps each node's original stamp unchanged —
		// `cloneNode`'s `{ ...node }` spread already carried `placedAt` over for every descendant,
		// so only this top-level override is needed.
		clone.placedAt = Date.now();
		found.siblings.splice(found.index + 1, 0, clone);
		this.save();
		return clone;
	}

	/** PR 18: a duplicate keeps the same status assignment its original had at the moment of
	 * duplication (grilled default from TASKS.md, resolved during this PR's build — no reason for a
	 * clone to start "blank" when everything else about it, including its own children, is copied).
	 * The shallow `{ ...node }` spread is enough for every scalar `StatusGovernance` field
	 * (`statusEnabled`, `statusSetId`, `inheritToSubfolders`, `explicitStatusId`, the hide flags), but
	 * `applyTo`/`truncatedStatuses` are objects — spreading would leave the clone sharing the *same*
	 * object reference as the original. Every write site (`modals.ts`, `updateStatusGovernance`)
	 * happens to replace that reference wholesale rather than mutating in place, so this wouldn't
	 * currently cause a visible bug either way — but a clone silently entangled with its original is
	 * a landmine for the next person to touch this, so copy them explicitly rather than lean on that.
	 *
	 * G7: the same shallow-spread hazard applies to a Folder's API fields, and here it *was* live —
	 * `apiSource`/`apiItemState`/`apiItemOrder` would otherwise be the very same objects on both nodes,
	 * so editing one's mapping or an item's status would silently edit the other's too. A duplicate's
	 * source is deep-copied; its cache and rows are never carried over at all (G7: "copy starts with
	 * grey dot, no rows until first refresh") — a node with leftover static rows but no source (G4) still
	 * gets its own independent copy of those, for the same reference-sharing reason. */
	private cloneNode(node: ViewNode): ViewNode {
		const clone: ViewNode = {
			...node,
			id: generateNodeId(),
			applyTo: node.applyTo ? { ...node.applyTo } : node.applyTo,
			truncatedStatuses: node.truncatedStatuses ? { ...node.truncatedStatuses } : node.truncatedStatuses,
		};
		// Hierarchies: every hierarchy of the row is copied (new hierarchy ids, so a clone never shares an id with its
		// original), with its children cloned recursively and its source fields run through `cloneSourceFields`.
		hier.cloneHierarchyData(node, clone, (child) => this.cloneNode(child), cloneSourceFields);

		// Atlas-18 (G17/E7): the node's own Click action is carried over, as a new object, so editing
		// one copy's action never edits the other's (`{ ...node }` above shares the reference).
		if (node.clickAction) clone.clickAction = { ...node.clickAction };

		// PR-4: same reference-sharing hazard as `apiSource` above — a shallow `{...node}` spread
		// would leave both nodes' `folderSource` pointing at the very same object.
		// PR-3: per hierarchy, so a row holding more than one sourced hierarchy hands each one's managed rows to the clone.
		for (const { list, holder } of hier.childListEntries(clone)) {
			if (holder.folderSource) remapFolderSourceOwner(list, node.id, clone.id);
		}

		return clone;
	}

	private isSameOrDescendant(node: ViewNode, targetId: string): boolean {
		if (node.id === targetId) return true;
		return hier.allChildLists(node).some((list) => list.some((child) => this.isSameOrDescendant(child, targetId)));
	}

	/** Reparents/reorders any node (unit or meta) within the bucket. Refuses a node being dropped
	 * into its own descendant, or onto itself (Part 4 edge case / PR 12 — would disconnect the tree
	 * or self-reference). PR 12: any node can now be a parent, not just meta folders — meta-nesting
	 * via drop (issue 3) lets a module/file/block become an organizational parent the same way a
	 * meta folder already could, without a real disk move.
	 *
	 * PR-1 (G10): also restamps `placedAt` — but only when the target parent container is actually
	 * a *different* array from the one the node is moving out of (`sameParent`, captured before
	 * either splice touches either array). A same-parent reorder (drag within one list) leaves the
	 * stamp alone; moving to a different parent (including moving to/from the view root) always
	 * counts as a fresh placement, same as `placeUnit`.
	 *
	 * PR-3 (G1/E1): `index` is always read against the array as it stood *before* this call removes
	 * the node from it — the only state an edge-drop caller (`explorer-view.ts`'s `handleDrop`) can
	 * ever see when it reads the target's position to build the index it passes in. For a
	 * same-parent move, removing the node first closes a gap at its old slot; if that old slot sat
	 * *before* the requested index, every later slot shifts left by one, so the index is adjusted by
	 * one to compensate — otherwise a downward move lands one slot too far right (the bug the plan's
	 * handoff notes call out by name). E1: when the adjusted index resolves back to the node's own
	 * old slot (dropping on its own edge, or on the edge that already leaves it where it is), this
	 * is a no-op — the node is spliced back into the exact slot it just vacated, with no save. */
	moveNode(viewId: string, nodeId: string, newParentId: string | null, index: number, hierarchyId?: string): boolean {
		const view = this.getView(viewId);
		if (!view) return false;
		const found = this.findNode(view.root, nodeId);
		if (!found) return false;
		if (newParentId && this.isSameOrDescendant(found.node, newParentId)) return false;

		const newParent = newParentId ? this.findNode(view.root, newParentId) : null;
		if (newParentId && !newParent) return false;

		const targetChildren = this.writeListOf(view, newParent, hierarchyId);
		if (!targetChildren) return false;
		const sameParent = targetChildren === found.siblings;
		const oldIndex = found.index;
		let targetIndex = index;
		if (sameParent && oldIndex < targetIndex) targetIndex -= 1;

		found.siblings.splice(oldIndex, 1);
		const clampedIndex = Math.max(0, Math.min(targetIndex, targetChildren.length));
		if (sameParent && clampedIndex === oldIndex) {
			found.siblings.splice(oldIndex, 0, found.node); // E1: restores the exact pre-call array.
			return true;
		}
		if (!sameParent) found.node.placedAt = Date.now();
		targetChildren.splice(clampedIndex, 0, found.node);
		this.save();
		return true;
	}

	// --- hierarchies (PR-2 of "Hierarchies per item": switch, create, rename and delete Meta hierarchies) ---

	private hierarchyHost(viewId: string, nodeId: string): { view: View; node: ViewNode } | null {
		const view = this.getView(viewId);
		const found = view ? this.findNode(view.root, nodeId) : null;
		return view && found ? { view, node: found.node } : null;
	}

	/** The hierarchy popup's entries for a row, in popup order: Disk (modules only), then creation order. Empty
	 * for an unknown row. Reading never stores anything: a row with nothing under it still has no hierarchy. */
	getHierarchyEntries(viewId: string, nodeId: string): hier.HierarchyEntry[] {
		const host = this.hierarchyHost(viewId, nodeId);
		if (!host) return [];
		const entries = hier.hierarchyEntriesOf(host.node);
		return this.isDiskOffered(host.view, host.node) ? entries : entries.filter((entry) => entry.id !== hier.DISK_HIERARCHY_ID);
	}

	/** Whether this row can show a Disk hierarchy (PR-5, E11): a real on-disk folder of the vault. Never the vault root,
	 * and never a row an Outside-Vault Folder source manages (its ref is a name under a path outside the vault). */
	isDiskOffered(view: View, node: ViewNode): boolean {
		if (!hier.isModuleNode(node) || !node.ref) return false;
		const path = node.ref.path;
		if (path === "" || path === "/" || path === ".") return false;
		if (!node.folderSourceManaged || !node.folderSourceOwnerId) return true;
		const owner = this.findNode(view.root, node.folderSourceOwnerId)?.node;
		return (owner ? hier.folderSourceOf(owner) : undefined)?.location !== "outside";
	}

	/** The row for `nodeId` and whether it currently shows an offered Disk hierarchy, for the explorer's render. */
	showsDisk(viewId: string, node: ViewNode): boolean {
		const view = this.getView(viewId);
		return !!view && hier.isDiskShown(node) && this.isDiskOffered(view, node);
	}

	/** PR-10: a stored data-source hierarchy of a row, with the row (for Edit..., which pre-fills the modal and
	 * refreshes after a save). `undefined` for Meta, Disk or a hierarchy that is gone. */
	getSourceHierarchy(viewId: string, nodeId: string, hierarchyId: string): { node: ViewNode; holder: Hierarchy } | undefined {
		const host = this.hierarchyHost(viewId, nodeId);
		const holder = host ? (hier.storedHierarchyOf(host.node, hierarchyId) as Hierarchy | undefined) : undefined;
		return host && holder && hier.isSourceType(holder.type) ? { node: host.node, holder } : undefined;
	}

	/** The shared hierarchy-name rule for this row's current hierarchies. `selfId` is the hierarchy being renamed. */
	validateHierarchyName(viewId: string, nodeId: string, name: string, selfId?: string): NameValidation {
		const host = this.hierarchyHost(viewId, nodeId);
		if (!host) return { valid: false, code: "empty", message: "This item is no longer in the view" };
		const existing = hier.hierarchyEntriesOf(host.node).filter((entry) => !entry.locked);
		return validateHierarchyName(name, { existing, selfId, isModule: hier.isModuleNode(host.node) });
	}

	/** Makes a blank hierarchy. Only Meta can be made here (the other types come with their own PRs). The new one
	 * is not shown: the row keeps showing what it showed. Refuses with the name rule's message, and refuses a
	 * default-named "Meta" on a row with no hierarchy, because that is exactly the state "no hierarchy" already
	 * is (the first placement creates it, and save drops an empty one). */
	createHierarchy(viewId: string, nodeId: string, name: string, type: "meta"): { ok: true; id: string } | { ok: false; message: string } {
		const host = this.hierarchyHost(viewId, nodeId);
		if (!host || type !== "meta") return { ok: false, message: "This item is no longer in the view" };
		const check = this.validateHierarchyName(viewId, nodeId, name);
		if (!check.valid) return { ok: false, message: check.message };
		const trimmed = name.trim();
		if (trimmed === hier.META_HIERARCHY_NAME && hier.hierarchyEntriesOf(host.node).every((entry) => entry.locked)) {
			return { ok: false, message: `'${hier.META_HIERARCHY_NAME}' is created when you place the first item under this row. Pick another name` };
		}
		const created = hier.addMetaHierarchy(host.node, trimmed);
		if (!created) return { ok: false, message: "Hierarchies can't be added until the data backup succeeds" };
		this.save();
		return { ok: true, id: created.id };
	}

	/** PR-10: adds a data-source hierarchy to a row from a finished draft: its name, type, config and the rows
	 * already fetched into it. The new hierarchy is shown, so its rows appear. Nothing is stored unless it all
	 * passes: the same name rule as Meta (case-insensitive, "Disk" refused on a module), a row that can hold a
	 * source, and at most one Folder hierarchy per row (its managed rows are tied to the row's id). Plugin data
	 * only: no file or folder is read, made, moved or deleted here. `key` is the hierarchy's device-local key
	 * (see `sourceStoreKey`), for the caller's headers and path stores. */
	createSourcedHierarchy(viewId: string, nodeId: string, draft: Hierarchy): { ok: true; id: string; key: string } | { ok: false; message: string } {
		const host = this.hierarchyHost(viewId, nodeId);
		if (!host || !canHoldSource(host.node) || !hier.isSourceType(draft.type)) return { ok: false, message: "This item is no longer in the view" };
		const name = draft.name.trim();
		const check = this.validateHierarchyName(viewId, nodeId, name);
		if (!check.valid) return { ok: false, message: check.message };
		const folder = draft.folderSource;
		if (draft.type === "folder" && folder?.location === "inside") {
			const problem = folderPathProblem(folder.path);
			if (problem) return { ok: false, message: problem };
		}
		if (draft.type === "folder" && hier.folderSourceHierarchyOf(host.node)) return { ok: false, message: "This item already has a Folder hierarchy. Edit that one, or use another type" };
		draft.name = name;
		const created = hier.addSourcedHierarchy(host.node, draft);
		if (!created) return { ok: false, message: "Hierarchies can't be added until the data backup succeeds" };
		this.save();
		return { ok: true, id: created.id, key: hier.sourceStoreKey(host.node, created) };
	}

	/** Renames a stored hierarchy (never Disk), with the same rule as create; a change of case alone is allowed. */
	renameHierarchy(viewId: string, nodeId: string, hierarchyId: string, name: string): { ok: true } | { ok: false; message: string } {
		const host = this.hierarchyHost(viewId, nodeId);
		if (!host || !hier.storedHierarchyOf(host.node, hierarchyId)) return { ok: false, message: "This hierarchy no longer exists" };
		const check = this.validateHierarchyName(viewId, nodeId, name, hierarchyId);
		if (!check.valid) return { ok: false, message: check.message };
		hier.renameStoredHierarchy(host.node, hierarchyId, name.trim());
		this.save();
		return { ok: true };
	}

	/** Shows `hierarchyId` on this row of this view only (another view's copy of the item keeps its own). */
	switchHierarchy(viewId: string, nodeId: string, hierarchyId: string): boolean {
		const host = this.hierarchyHost(viewId, nodeId);
		if (!host || (hierarchyId === hier.DISK_HIERARCHY_ID && !this.isDiskOffered(host.view, host.node))) return false;
		if (!hier.showHierarchy(host.node, hierarchyId)) return false;
		this.save();
		return true;
	}

	/** PR-5 (G19): sets, or with `undefined` clears, the explicit status of one Disk row of a module. The row has no
	 * `ViewNode`, so its state is kept on the module under its file path, and only once it holds something. */
	setDiskRowStatus(viewId: string, nodeId: string, path: string, statusId: string | undefined, hierarchyId: string = hier.DISK_HIERARCHY_ID): void {
		this.patchDiskRow(viewId, nodeId, path, { explicitStatusId: statusId }, hierarchyId);
	}

	/** PR-5 (G19): attaches, or with `undefined` clears, the note a Disk row opens. */
	setDiskRowNoteRef(viewId: string, nodeId: string, path: string, noteRef: UnitRef | undefined, hierarchyId: string = hier.DISK_HIERARCHY_ID): void {
		this.patchDiskRow(viewId, nodeId, path, { noteRef }, hierarchyId);
	}

	/** PR-5 (G19): the fold state of a Disk row. Only a collapsed row is stored; unfolded is the default.
	 * PR-12: the rows a Folder hierarchy lists under a sub-folder keep their state the same way, under the hierarchy's
	 * id (`hierarchyId`), and go with it when it is deleted. */
	setDiskRowCollapsed(viewId: string, nodeId: string, path: string, collapsed: boolean, hierarchyId: string = hier.DISK_HIERARCHY_ID): void {
		this.patchDiskRow(viewId, nodeId, path, { collapsed }, hierarchyId);
	}

	private patchDiskRow(viewId: string, nodeId: string, path: string, patch: Parameters<typeof hier.patchDiskRowState>[2], hierarchyId: string): void {
		const host = this.hierarchyHost(viewId, nodeId);
		if (!host || this.depthRootOf(host, hierarchyId) === undefined) return;
		if (hier.patchDiskRowState(host.node, path, patch, hierarchyId)) this.save();
	}

	/** What the Disk row for `path` of a module holds (`undefined` while untouched). */
	getDiskRowState(viewId: string, nodeId: string, path: string, hierarchyId: string = hier.DISK_HIERARCHY_ID): DiskRowState | undefined {
		const host = this.hierarchyHost(viewId, nodeId);
		return host ? hier.diskRowStateOf(host.node, path, hierarchyId) : undefined;
	}

	/** PR-7/PR-12: the root key of the depth rule for hierarchy `hierarchyId` of a row, or `undefined` when the row has
	 * no such hierarchy to set a depth or a row state on. Disk: the module's own folder, and only while Disk is offered.
	 * A user-made Folder hierarchy: the source's normalised path (`outside:` for an Outside-Vault source), never the
	 * vault root (F6). Meta, API, CSV and Markdown Table have none. */
	private depthRootOf(host: { view: View; node: ViewNode }, hierarchyId: string): string | undefined {
		if (hierarchyId === hier.DISK_HIERARCHY_ID) {
			const root = host.node.ref?.path;
			return root !== undefined && this.isDiskOffered(host.view, host.node) ? root : undefined;
		}
		const holder = hier.storedHierarchyOf(host.node, hierarchyId) as Hierarchy | undefined;
		if (holder?.type !== "folder" || !holder.folderSource) return undefined;
		const root = folderRootKey(holder.folderSource);
		return root === "" ? undefined : root;
	}

	/** PR-7 (G7): the depth `rowPath` of a module's Disk resolves to, and whether the row has a setting of its own.
	 * `rowPath` is the module's own folder (its Disk) or a folder shown under it. Read live from the stored map on
	 * every call and never cached, so a change on an ancestor shows at once with nothing written to a descendant. An
	 * unknown row reads as Off. */
	getDiskDepth(viewId: string, nodeId: string, rowPath: string): { depth: HierarchyDepth; own: boolean } {
		const host = this.hierarchyHost(viewId, nodeId);
		const root = host?.node.ref?.path;
		if (!host || root === undefined || !hier.isModuleNode(host.node)) return { depth: "off", own: false };
		const map = hier.depthMapOf(host.node, hier.DISK_HIERARCHY_ID);
		return { depth: resolveDepth(map, root, rowPath), own: ownDepthOf(map, rowPath) !== undefined };
	}

	/** PR-7 (G7/G18): sets the depth of one row of a module's Disk, or with `undefined` removes the row's own setting
	 * (Reset: the key leaves the map, nothing is stored in its place). Only this row's entry is written: its
	 * descendants follow it by the live rule. Refused (`false`, nothing written) for a row that is not the module's
	 * folder or inside it, for Off on the module's own Disk (it offers One level or All levels), and for a module that
	 * cannot show Disk. `false` too when nothing changed, so a repeated choice neither saves nor repaints. Plugin data
	 * only: no file or folder is created, renamed, moved or deleted. */
	setDiskDepth(viewId: string, nodeId: string, rowPath: string, depth: HierarchyDepth | undefined): boolean {
		const host = this.hierarchyHost(viewId, nodeId);
		const root = host?.node.ref?.path;
		if (!host || root === undefined || !this.isDiskOffered(host.view, host.node)) return false;
		if (!isWithinRoot(root, rowPath)) return false;
		if (depth !== undefined && !isHierarchyDepth(depth)) return false;
		if (rowPath === root && depth === "off") return false;
		if (!hier.setStoredDepth(host.node, hier.DISK_HIERARCHY_ID, rowPath, depth)) return false;
		this.save();
		return true;
	}

	/** PR-12 (G8): the same for a user-made Folder hierarchy of a row: the depth `rowKey` resolves to under that
	 * hierarchy, and whether the row has a setting of its own. `rowKey` is the hierarchy's root key (`folderRootKey`) or a
	 * folder row under it (`folderRowKey`). Keyed by the hierarchy's id, so a Disk beside it, or another view's copy of the
	 * row, never shares it. A hierarchy that is not a Folder one reads as Off. */
	getFolderDepth(viewId: string, nodeId: string, hierarchyId: string, rowKey: string): { depth: HierarchyDepth; own: boolean } {
		const host = this.hierarchyHost(viewId, nodeId);
		const holder = host ? (hier.storedHierarchyOf(host.node, hierarchyId) as Hierarchy | undefined) : undefined;
		if (!host || holder?.type !== "folder" || !holder.folderSource) return { depth: "off", own: false };
		return folderDepthOf(hier.depthMapOf(host.node, hierarchyId), holder.folderSource, rowKey);
	}

	/** PR-12 (G8): sets, or with `undefined` removes (Reset), the depth of one row of a user-made Folder hierarchy. The
	 * same contract as `setDiskDepth`: one entry written under the hierarchy's id, descendants follow by the live rule,
	 * `false` (nothing written, no save) for a row outside the hierarchy, for Off on its root, for a hierarchy that is
	 * not a Folder one, for the vault root as a path (F6), and when nothing changed. Plugin data only. */
	setFolderDepth(viewId: string, nodeId: string, hierarchyId: string, rowKey: string, depth: HierarchyDepth | undefined): boolean {
		const host = this.hierarchyHost(viewId, nodeId);
		const holder = host ? (hier.storedHierarchyOf(host.node, hierarchyId) as Hierarchy | undefined) : undefined;
		if (!host || holder?.type !== "folder" || !holder.folderSource) return false;
		if (depth !== undefined && !isHierarchyDepth(depth)) return false;
		if (!canWriteFolderDepth(holder.folderSource, rowKey, depth)) return false;
		if (!hier.setStoredDepth(host.node, hierarchyId, rowKey, depth)) return false;
		this.save();
		return true;
	}

	/** PR-12: the user-made Folder hierarchy that governs a row a Folder source manages (its owner's), with the owner
	 * and the source: what the explorer needs to list the row's own children under it by depth. `undefined` for any other
	 * row, and for a row whose owner has no Folder hierarchy any more. */
	getFolderScopeOf(viewId: string, node: ViewNode): { host: ViewNode; hierarchyId: string; name: string; source: FolderSourceConfig } | undefined {
		if (!node.folderSourceManaged || !node.folderSourceOwnerId) return undefined;
		const view = this.getView(viewId);
		const host = view ? this.findNode(view.root, node.folderSourceOwnerId)?.node : undefined;
		const holder = host ? (hier.folderSourceHierarchyOf(host) as Partial<Hierarchy> | undefined) : undefined;
		// A row still in the pre-hierarchies shape has no hierarchy id to key a depth under.
		if (!host || !holder?.folderSource || holder.id === undefined) return undefined;
		return { host, hierarchyId: holder.id, name: holder.name ?? "", source: holder.folderSource };
	}

	/** PR-5: the ids of the rows in `viewId` that show Disk and whose folder is one of `folderPaths`, so the
	 * live-refresh path can repaint them when a child is created, deleted or renamed. */
	getDiskShownNodeIds(viewId: string, folderPaths: Set<string>): string[] {
		const view = this.getView(viewId);
		if (!view) return [];
		const ids: string[] = [];
		const walk = (nodes: ViewNode[]): void => {
			for (const node of nodes) {
				if (node.ref?.kind === "folder" && folderPaths.has(node.ref.path) && hier.isDiskShown(node) && this.isDiskOffered(view, node)) ids.push(node.id);
				for (const list of hier.allChildLists(node)) walk(list);
			}
		};
		walk(view.root);
		return ids;
	}

	/** What deleting a stored hierarchy would take out of the view: the unit rows (they return to the inbox) and
	 * the Atlas Folder rows (arrangement only, lost with it). `null` for a hierarchy that is not stored. */
	hierarchyDeleteImpact(viewId: string, nodeId: string, hierarchyId: string): { items: number; folders: number } | null {
		const host = this.hierarchyHost(viewId, nodeId);
		const target = host ? hier.storedHierarchyOf(host.node, hierarchyId) : undefined;
		if (!target) return null;
		const { items, folders } = hier.hierarchyContents(target);
		return { items, folders };
	}

	/** Deletes a stored hierarchy with everything under it: a Meta one (its items are then placed nowhere, so they
	 * are back in the inbox unless placed elsewhere too) or, as of PR-11, a data-source one (Folder, API, CSV,
	 * Markdown Table), whose rows, statuses and notes go with it and whose placed items go back to the inbox. There
	 * is no way to keep a sourced hierarchy's rows as plain rows. The row then shows the first remaining hierarchy;
	 * with none left it has no hierarchy again. Disk is never stored, so it cannot be deleted here. Returns the ids
	 * of every row that left the view and, for a sourced hierarchy, the device-local keys its data source used (API
	 * headers, Outside-Vault path), so the caller can drop that state. A refresh already in flight for the deleted
	 * hierarchy finds no source on it afterwards (its source fields are cleared) and writes nothing back. */
	deleteHierarchy(viewId: string, nodeId: string, hierarchyId: string): { removedNodeIds: string[]; headersKey?: string; pathKey?: string } | null {
		const host = this.hierarchyHost(viewId, nodeId);
		const target = host ? hier.storedHierarchyOf(host.node, hierarchyId) : undefined;
		const type = host ? hier.storedTypeOf(host.node, hierarchyId) : undefined;
		if (!host || !target || !type || type === "disk") return null;
		const sourced = hier.isSourceType(type);
		// Read before the hierarchy leaves the row: the key depends on where it sits.
		const headersKey = sourced && (target as Hierarchy).apiSource ? hier.sourceStoreKey(host.node, target) : undefined;
		const pathKey = sourced && (target as Hierarchy).folderSource?.location === "outside" ? host.node.id : undefined;
		const { nodes } = hier.hierarchyContents(target);
		// Same bookkeeping as removing each row from the view: a Folder-source row is remembered as removed so a
		// refresh does not bring it back, and rows the removed ones managed lose their managed marks.
		for (const removed of nodes) this.rememberFolderSourceRemoval(host.view, removed);
		const removedHierarchy = hier.removeStoredHierarchy(host.node, hierarchyId);
		for (const removed of nodes) this.releaseManagedChildren(host.view, removed);
		// A sourced hierarchy's own managed rows were just deleted with it; any other row that still names the row as
		// its Folder-source owner is released too, so nothing is left managed by a source that is gone.
		if (type === "folder") this.releaseManagedChildren(host.view, host.node);
		if (sourced && removedHierarchy) hier.stripSourceFields(removedHierarchy);
		this.save();
		return { removedNodeIds: nodes.map((n) => n.id), headersKey, pathKey };
	}

	/** PR-4 (G4/G5): `unitIndex` is optional only so existing callers/tests that predate dismiss state
	 * keep compiling unchanged — every real caller passes it. A row is excluded once dismissed per the
	 * OR-check `UnitIndex.isDismissed` already implements: global mode only ever reads the global
	 * dismiss set (so a non-Global dismiss never hides a row from Global, per G4's "no over-broad
	 * write"), while view mode reads that view's own set OR'd with the global set (so a Global-view
	 * dismiss cascades here without this method needing to enumerate views itself).
	 * PR-1 (G1): link-only promoted units are also left out whenever `UnitIndex.isSuppressedFromInbox`
	 * says so, which is every one of them while `settings.autoPromotion` is off. Manual promotions,
	 * "added" items and placed units are unaffected. */
	getInboxUnits(allUnits: Unit[], viewId: string, mode: "view" | "global", unitIndex?: UnitIndex): Unit[] {
		let placed: Unit[];
		if (mode === "global") {
			const placedKeys = this.placedRefKeys();
			placed = allUnits.filter((u) => !placedKeys.has(unitRefKey(unitToRef(u))));
		} else {
			placed = allUnits.filter((u) => !this.isPlaced(viewId, unitToRef(u)));
		}
		if (!unitIndex) return placed;
		return placed.filter((u) => {
			const ref = unitToRef(u);
			if (unitIndex.isSuppressedFromInbox(u)) return false;
			return mode === "global" ? !unitIndex.isDismissed(ref, "global") : !unitIndex.isDismissed(ref, "view", viewId);
		});
	}

	/** PR-5 (G8): the complement of `getInboxUnits` — same placed-filter, but returns only units
	 * dismissed for this scope, so "Show Dismissed" can reveal exactly the rows the plain inbox
	 * excludes. Shares the same mode semantics as `getInboxUnits` (global reads only the global
	 * dismiss set; view reads that view's own set OR'd with global), so toggling never reveals a row
	 * that `getInboxUnits` wouldn't otherwise have hidden for the same `(viewId, mode)`. Link-only units
	 * `UnitIndex.isSuppressedFromInbox` keeps out of the inbox are left out here too. */
	getDismissedInboxUnits(allUnits: Unit[], viewId: string, mode: "view" | "global", unitIndex: UnitIndex): Unit[] {
		let placed: Unit[];
		if (mode === "global") {
			const placedKeys = this.placedRefKeys();
			placed = allUnits.filter((u) => !placedKeys.has(unitRefKey(unitToRef(u))));
		} else {
			placed = allUnits.filter((u) => !this.isPlaced(viewId, unitToRef(u)));
		}
		return placed.filter((u) => {
			const ref = unitToRef(u);
			if (unitIndex.isSuppressedFromInbox(u)) return false;
			return mode === "global" ? unitIndex.isDismissed(ref, "global") : unitIndex.isDismissed(ref, "view", viewId);
		});
	}

	setNodeCollapsed(viewId: string, nodeId: string, collapsed: boolean): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found) return;
		found.node.collapsed = collapsed;
		this.save();
	}

	/** PR 15: this node's minimal status assignment (master toggle + which set) governing its own
	 * *direct children* — never this node's own displayed status (Dan's spec: "the statuses apply
	 * to the first direct children under that item"). `statusSetId: null` clears the assignment's
	 * set without necessarily disabling it (the "Statuses" modal keeps the toggle's state
	 * independent of whether a set has been chosen yet, matching PR 17's later "greyed out until
	 * master toggle on" framing). */
	setNodeStatus(viewId: string, nodeId: string, enabled: boolean, statusSetId: string | null): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found) return;
		found.node.statusEnabled = enabled;
		found.node.statusSetId = statusSetId ?? undefined;
		this.save();
	}

	/** PR 16: which status within its *governor's* set this exact node currently shows — set from
	 * the status-picker popup opened by clicking the node's own dot. No "clear" path (grilled: the
	 * reference plugin's own equivalent is dead code, never wired to any UI) — reverting to the
	 * governor's default is just picking that status from the same popup like any other choice. */
	setExplicitStatus(viewId: string, nodeId: string, statusId: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found) return;
		found.node.explicitStatusId = statusId;
		this.save();
	}

	getNode(viewId: string, nodeId: string): ViewNode | null {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		return found ? found.node : null;
	}

	/** PR 17: a governor is either a specific node (`nodeId` set — right-clicked from the bucket) or
	 * the view root itself (`nodeId: null` — right-clicked from the view-name selector). Both are
	 * `StatusGovernance` and behave identically to `resolveNodeStatus`'s own ancestor walk; these two
	 * methods are just the read/write side, generic over which kind of governor is being edited so
	 * the "Statuses" modal doesn't need two parallel code paths for what's otherwise the same UI. */
	getStatusGovernance(viewId: string, nodeId: string | null): StatusGovernance | null {
		if (nodeId === null) return this.getView(viewId) ?? null;
		const node = this.getNode(viewId, nodeId);
		// PR-3 of "Hierarchies per item": a row's sort is the sort of the hierarchy it shows, so the copy the Statuses
		// modal edits carries that one (everything else is the row's own).
		return node ? hier.governanceSnapshot(node) : null;
	}

	/** Writes governance fields. PR-3 of "Hierarchies per item": `sortMode` and `sortReverse` on a row go to the
	 * hierarchy the row shows (`hier.setSortFields`), never to the row and never to another hierarchy; every other
	 * field is the row's own, and the view root keeps its own sort. */
	updateStatusGovernance(viewId: string, nodeId: string | null, patch: Partial<StatusGovernance>): void {
		const view = this.getView(viewId);
		const node = nodeId === null ? null : this.getNode(viewId, nodeId);
		const target: StatusGovernance | null = nodeId === null ? view ?? null : node;
		if (!target) return;
		if (node) {
			const rest: Partial<StatusGovernance> = { ...patch };
			const sort: hier.SortFieldsPatch = {};
			for (const key of ["sortMode", "sortReverse"] as const) {
				if (!(key in patch)) continue;
				(sort as Record<string, unknown>)[key] = patch[key];
				delete rest[key];
			}
			Object.assign(node, rest);
			if (Object.keys(sort).length > 0) hier.setSortFields(node, sort);
		} else {
			Object.assign(target, patch);
		}
		this.save();
	}

	/** PR 12: also collapses unit nodes that have gained meta-nested children — meta folders always
	 * collapse here regardless of child count (existing behavior, a folder is always a foldable
	 * concept even empty), but a unit only ever shows a chevron once it actually has a child (Q5),
	 * so collapsing a childless one would be a no-op with nothing to reflect it visually anyway.
	 * PR-1 R5: a unit with source rows but no children also shows a chevron (renderFoldableChildren's
	 * G11c gate), so it's collapsed here too. */
	collapseAll(viewId: string): void {
		const view = this.getView(viewId);
		if (!view) return;
		const walk = (nodes: ViewNode[]) => {
			for (const node of nodes) {
				if (node.type === "meta" || hier.childrenOf(node).length > 0 || nodeHasApiRows(node)) {
					node.collapsed = true;
					for (const list of hier.allChildLists(node)) walk(list);
				}
			}
		};
		walk(view.root);
		this.save();
	}

	setInboxMode(viewId: string, mode: "view" | "global"): void {
		const view = this.getView(viewId);
		if (!view || view.inboxMode === mode) return;
		view.inboxMode = mode;
		this.save();
	}

	/** Create Module on a root file: every node (every view, every duplicate) referencing the file
	 * becomes a module node, keeping id, position, fold state, status settings and children. Also
	 * matches `<folder>/<folder>.md`, so it gives the same result before or after the rename hook.
	 * With `unitIndex`, manual promotions are converted too. Data-only (never touches disk); saves
	 * and notifies once, and not at all when nothing matched. Block refs are left to the rename hook. */
	convertFileNodesToModule(filePath: string, folderPath: string, unitIndex?: UnitIndex): { nodes: number; manualPromotions: number } {
		const interfacePath = `${folderPath}/${folderPath.split("/").pop()}.md`;
		let nodes = 0;
		const walk = (list: ViewNode[]) => {
			for (const node of list) {
				const ref = node.ref;
				if (node.type === "unit" && ref?.kind === "file" && (ref.path === filePath || ref.path === interfacePath)) {
					node.ref = { kind: "folder", path: folderPath };
					nodes++;
				}
				for (const list of hier.allChildLists(node)) walk(list);
			}
		};
		for (const view of this.views) walk(view.root);
		const manualPromotions = unitIndex?.convertManualPromotionToModule(filePath, folderPath) ?? 0;
		if (nodes > 0 || manualPromotions > 0) this.save();
		return { nodes, manualPromotions };
	}

	/** Create on a meta folder: the meta node becomes a unit node in place. Same id, position, fold
	 * state, status settings and children (all left as they are); only `type`/`ref` change and the
	 * label goes. Returns false, changing nothing, unless `nodeId` is a meta node in `viewId`. */
	replaceMetaNodeWithUnit(viewId: string, nodeId: string, ref: UnitRef): boolean {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found || found.node.type !== "meta") return false;
		found.node.type = "unit";
		found.node.ref = ref;
		delete found.node.label;
		this.save();
		return true;
	}

	/** PR-2 (G8/G9/G10/G5): swaps the spot `nodeId` in place to point at `ref`. Same id, position, nested
	 * children, `explicitStatusId`, and data source; only `type`/`ref` change and any old label goes. Works
	 * on the one spot only, so other placements of the old or new item are untouched. Never goes through
	 * `placeUnit`/`findUnitNode`, which move the first copy they find. Returns false, changing nothing, for
	 * a missing view or node, a `folderSourceManaged` node (G2), or a swap to the node's own current ref. */
	swapNodeWithUnit(viewId: string, nodeId: string, ref: UnitRef): boolean {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found || found.node.folderSourceManaged) return false;
		if (found.node.type === "unit" && found.node.ref && unitRefsEqual(found.node.ref, ref)) return false;
		found.node.type = "unit";
		found.node.ref = ref;
		delete found.node.label;
		this.save();
		return true;
	}

	/** PR-2 (G4/G9/G10): turns the spot `nodeId` into an Atlas folder called `label`, in place. Same id,
	 * position, nested children, `explicitStatusId`, and data source as `swapNodeWithUnit`; the old ref goes.
	 * Returns false, changing nothing, for a missing view or node, a `folderSourceManaged` node, a node that
	 * is already an Atlas folder, or an empty label. */
	swapNodeForAtlasFolder(viewId: string, nodeId: string, label: string): boolean {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		const trimmed = label.trim();
		if (!found || found.node.folderSourceManaged || found.node.type !== "unit" || !trimmed) return false;
		found.node.type = "meta";
		found.node.label = trimmed;
		delete found.node.ref;
		this.save();
		return true;
	}

	/** G1/E6: sets a Folder's API data source. There is no removal here: a data source is a hierarchy, and it goes
	 * only with its hierarchy (`deleteHierarchy`), which deletes its rows too. The device-local headers entry is a
	 * separate store the caller owns (see `ApiHeadersStore`); this method only ever touches the synced view data.
	 *
	 * R1 fix: `apiSource`, `csvSource`, and (PR-8) `markdownTableSource` share the same `apiCache`/
	 * `apiAwaitingConfirmation` fields (all three produce the same kind of placeholder row), so setting
	 * one live must clear the other two — otherwise they'd all keep refreshing into the same state and
	 * stomp each other's rows.
	 *
	 * PR-4 R3 fix: a live source is also mutually exclusive with `folderSource` — without this, a
	 * Folder the user switches from "Folder" to "API" kept reconciling its old folderSource children
	 * alongside the new API placeholder rows, and the modal's own `initial ? "api" : ...` precedence in
	 * its constructor would misread the stale `apiSource` as still current on next open. */
	setApiSource(viewId: string, nodeId: string, source: ApiSourceConfig, hierarchyId?: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found || !canHoldSource(found.node)) return;
		const target = this.sourceTarget(found.node, "api", hierarchyId);
		if (!target) return;
		const fields = target;
		const hadOtherSource = fields.csvSource !== undefined || fields.markdownTableSource !== undefined;
		fields.apiSource = source;
		fields.csvSource = undefined;
		fields.markdownTableSource = undefined;
		fields.folderSource = undefined;
		if (hadOtherSource) {
			fields.apiCache = undefined;
			fields.apiAwaitingConfirmation = undefined;
		}
		this.save();
	}

	/** PR-7 (G17-G19/G22-G23): sets a Folder's CSV data source — exact mirror of `setApiSource` (a CSV source produces
	 * the same kind of placeholder rows), and like it never removes one: the source goes only with its hierarchy.
	 *
	 * R1 fix: mirrors `setApiSource`'s clearing of the other source types — see its doc comment.
	 * PR-4 R3 fix: also mirrors its clearing of `folderSource` — see `setApiSource`'s doc comment. */
	setCsvSource(viewId: string, nodeId: string, source: CsvSourceConfig, hierarchyId?: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found || !canHoldSource(found.node)) return;
		const fields = this.sourceTarget(found.node, "csv", hierarchyId);
		if (!fields) return;
		const hadOtherSource = fields.apiSource !== undefined || fields.markdownTableSource !== undefined;
		fields.csvSource = source;
		fields.apiSource = undefined;
		fields.markdownTableSource = undefined;
		fields.folderSource = undefined;
		if (hadOtherSource) {
			fields.apiCache = undefined;
			fields.apiAwaitingConfirmation = undefined;
		}
		this.save();
	}

	/** PR-8 (G17-G20/G22-G24): sets a Folder's Markdown Table data source — exact mirror of `setApiSource`/`setCsvSource`
	 * (the same kind of placeholder rows), and like them never removes one: the source goes only with its hierarchy.
	 *
	 * R1 fix: mirrors `setApiSource`'s clearing of the other source types — see its doc comment.
	 * PR-4 R3 fix: also mirrors its clearing of `folderSource` — see `setApiSource`'s doc comment. */
	setMarkdownTableSource(viewId: string, nodeId: string, source: MarkdownTableSourceConfig, hierarchyId?: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found || !canHoldSource(found.node)) return;
		const fields = this.sourceTarget(found.node, "markdown-table", hierarchyId);
		if (!fields) return;
		const hadOtherSource = fields.apiSource !== undefined || fields.csvSource !== undefined;
		fields.markdownTableSource = source;
		fields.apiSource = undefined;
		fields.csvSource = undefined;
		fields.folderSource = undefined;
		if (hadOtherSource) {
			fields.apiCache = undefined;
			fields.apiAwaitingConfirmation = undefined;
		}
		this.save();
	}

	/** PR-10: where a source setter writes. With `hierarchyId` it is that stored data-source hierarchy and only that
	 * one (Edit… on the popup entry), and it only ever changes the config of a hierarchy that already holds a source of
	 * this `kind`: the type is fixed. Without it, the row's one source hierarchy, made when absent. `undefined` when the
	 * target is refused. */
	private sourceTarget(node: ViewNode, kind: hier.SourceKind, hierarchyId: string | undefined): SourceFields | undefined {
		if (hierarchyId === undefined) return hier.ensureSourceFields(node, kind);
		const holder = hier.storedHierarchyOf(node, hierarchyId) as Hierarchy | undefined;
		return holder && holder.type === kind ? holder : undefined;
	}

	/** PR-4 (G4/G5/G10): sets a Folder's Folder data source. It never removes one: the source goes only with its
	 * hierarchy (`deleteHierarchy`), which deletes the rows it manages too, so no managed row is ever left behind
	 * by a source that is gone.
	 *
	 * PR-4 R3 fix: mirrors `setApiSource`'s mutual exclusion the other direction — a live Folder source
	 * clears `apiSource`/`csvSource`/`markdownTableSource` (and their shared cache/confirmation fields)
	 * the same way setting one of those already clears `folderSource`. Without this, a Folder the user
	 * switched from "API" to "Folder" kept fetching and rendering its old API placeholder rows next to
	 * the new real children. */
	setFolderSource(viewId: string, nodeId: string, source: FolderSourceConfig, hierarchyId?: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		if (!found || !canHoldSource(found.node)) return;
		// PR-12 (F6): the vault root is never a Folder source's path, however the save got here (the + modal and Edit
		// refuse it first; this keeps a stray caller from storing it). Nothing is written.
		if (source.location !== "outside" && isVaultRootPath(source.path)) return;
		// PR-10: a row has one Folder source (its managed rows are tied to the row's id), so a save never turns
		// another source hierarchy into a Folder one beside an existing Folder hierarchy.
		const existingFolder = hier.folderSourceHierarchyOf(found.node);
		const writesTo = hierarchyId !== undefined ? hier.storedHierarchyOf(found.node, hierarchyId) : hier.sourceHierarchyOf(found.node);
		if (existingFolder && existingFolder !== writesTo) return;
		const fields = this.sourceTarget(found.node, "folder", hierarchyId);
		if (!fields) return;
		// PR-1.F2 (G4): only a change to the rules is a definition that flags rows. An unchanged save, or a
		// mode change alone, leaves every flag as it was.
		const rulesBefore = JSON.stringify(hier.folderSourceOf(found.node)?.filters ?? null);
		// PR-4 R11 fix: `removedRefs` keys only make sense within the target this source was pointed at
		// when they were recorded — retargeting to a different folder, or switching Inside/Outside
		// (an entirely different ref namespace, PR-4 R8), makes the old keys meaningless. Without this,
		// a user who removed a row from one folder and later repoints the same source elsewhere would
		// find rows silently missing there too, with no way back short of deleting and recreating the
		// source.
		const previous = fields.folderSource;
		const retargeted = !!previous && (previous.path !== source.path || previous.location !== source.location);
		fields.folderSource = retargeted ? { ...source, removedRefs: undefined } : source;
		fields.apiSource = undefined;
		fields.csvSource = undefined;
		fields.markdownTableSource = undefined;
		fields.apiCache = undefined;
		fields.apiAwaitingConfirmation = undefined;
		if (view && rulesBefore !== JSON.stringify(source.filters ?? null)) this.applyRulesToHiddenAtSave(view, nodeId, source);
		this.save();
	}

	/** PR-4 (G3/G5/G10/G16): resolves the Folder source's target and reconciles this node's children
	 * against it (adds newly-appeared children, drops any whose kind got toggled off, leaves
	 * everything else — including a since-deleted managed child's now-missing ref — exactly as it
	 * is; see `buildFolderSourceChildren`'s own doc comment for the full reconciliation contract). A
	 * no-op if the node isn't a meta node with a Folder source. Read-only against the vault: this
	 * never creates/moves/deletes anything on disk (F5).
	 *
	 * PR-1.S1 R3 fix: `deferSave` skips this call's own save/notify and just reports whether anything
	 * changed, so a caller reconciling many sources in one pass (`onMetadataResolved`'s first resolve)
	 * can do one save and one render notification for the whole batch instead of one per source. */
	refreshFolderSource(viewId: string, nodeId: string, outsidePath?: string, opts?: { deferSave?: boolean }): boolean {
		const view = this.getView(viewId);
		if (!view) return false;
		const found = this.findNode(view.root, nodeId);
		if (!found || !canHoldSource(found.node)) return false;
		// The Folder source lives on the row's one source hierarchy; a refresh reconciles into that hierarchy's
		// children and never creates another one.
		const holder = hier.folderSourceHierarchyOf(found.node);
		const folderSource = holder?.folderSource;
		if (!holder || !folderSource) return false;
		const ownerId = found.node.id;
		// PR-2 R2 fix: `reconcileOutsideChildChanges` below can rename or demote a managed row the user
		// re-nested anywhere else in the view (`collectManagedMatches` walks the whole `view.root`, not
		// just this owner's own children) — snapshotting only `found.node`'s own subtree missed those
		// writes, so the save-vs-notify decision below could choose notifyChange() (render only) for a
		// refresh that actually mutated a differently-nested node. Snapshotting the whole view root
		// covers every node the reconcile can touch.
		const before = JSON.stringify(view.root);
		// PR-2 (R2-Q2): an Outside-Vault source's deletes and renames are reconciled before the add pass,
		// so a renamed row keeps its node and a deleted one is demoted per mode. An unresolved path is
		// left alone, as it always was.
		if (folderSource.location === "outside" && outsidePath && resolveOutsidePath(outsidePath)) {
			this.reconcileOutsideChildChanges(view.root, found.node, folderSource, listOutsideChildren(outsidePath, folderSource));
		}
		holder.children = buildFolderSourceChildren(
			this.app.vault,
			folderSource,
			holder.children,
			(ref) => ({
				id: generateNodeId(),
				type: "unit",
				ref,
				folderSourceManaged: true,
				folderSourceOwnerId: ownerId,
				// PR-1 (G10/E15): a new Folder-source row is placed the moment it's discovered,
				// same stamping rule as any other new node.
				placedAt: Date.now(),
			}),
			{
				sourceNodeId: ownerId,
				viewRoot: view.root,
				// PR-1.S1: frontmatter comes from the metadata cache only (never file content).
				filter: { metadataResolved: this.metadataResolved, frontmatterOf: (file) => this.app.metadataCache.getFileCache(file)?.frontmatter },
			},
			outsidePath
		);
		this.sweepFolderSourceDeletedPlaceholders(holder);
		// PR-1.S1 R1 -> PR-2 (S3): an Outside-Vault drive being unplugged or reconnected changes what the
		// explorer shows without changing any stored data, so a flip in whether the path resolves counts
		// as a change. A refresh that finds the same contents and the same connection state is not one.
		const resolvedNow = folderSource.location === "outside" && outsidePath ? !!resolveOutsidePath(outsidePath) : null;
		let connectionChanged = false;
		if (resolvedNow !== null) {
			const was = this.outsideConnection.get(ownerId);
			// First sight of an unresolved path counts: the pane has not been told it is unplugged yet.
			connectionChanged = was === undefined ? !resolvedNow : was !== resolvedNow;
			this.outsideConnection.set(ownerId, resolvedNow);
		}
		// PR-1.F2 (G6): unflag this owner's rows that match the rules again before deciding whether to save.
		const unflagged = this.clearMatchedHiddenAtSave([view], ownerId);
		// PR-1 (F2): a refresh that finds nothing new writes nothing — every view load and every live
		// folder event runs through here, so an unchanged source must not cost a `data.json` write.
		// PR-2 (S3): and it does not notify either, unless the Outside-Vault connection state flipped
		// (above): the explorer repaints only when something it shows could have changed.
		const changed = unflagged || JSON.stringify(view.root) !== before;
		if (opts?.deferSave) return changed;
		if (changed) this.save();
		else if (connectionChanged) this.notifyChange();
		return changed;
	}

	/** PR-1 (G5): the ids of this view's Inside-Vault Folder sources whose target folder is one of
	 * `folderPaths`. Exact, case-sensitive path match (the same rule `isExcluded` uses). Outside-Vault
	 * sources never match: their `path` is meaningless and they refresh on load/focus instead. Scoped
	 * to a single view, so the live trigger follows the same active-view-only rule as every other
	 * refresh. */
	getInsideFolderSourceNodeIds(viewId: string, folderPaths: Set<string>): string[] {
		const view = this.getView(viewId);
		if (!view) return [];
		const ids: string[] = [];
		const walk = (nodes: ViewNode[]): void => {
			for (const node of nodes) {
				const folderSource = hier.folderSourceOf(node);
				if (node.type === "meta" && folderSource?.location === "inside" && folderPaths.has(folderSource.path)) {
					ids.push(node.id);
				}
				for (const list of hier.allChildLists(node)) walk(list);
			}
		};
		walk(view.root);
		return ids;
	}

	/** PR-1.F2 R3 fix: whether any Inside-vault Folder source anywhere has active YAML rules. Gates
	 * `onMetadataResolved`'s later-resolve notify, so a vault with no rule-filtered source doesn't get a
	 * full explorer re-render after every note edit for a flag that never applies to it. */
	private hasActiveFolderSourceRules(): boolean {
		const walk = (nodes: ViewNode[]): boolean => {
			for (const node of nodes) {
				const folderSource = hier.folderSourceOf(node);
				if (folderSource && folderSource.location === "inside" && activeFolderRules(folderSource).length > 0) return true;
				if (hier.allChildLists(node).some((list) => walk(list))) return true;
			}
			return false;
		};
		return this.views.some((view) => walk(view.root));
	}

	/** PR-1.S1 (E10): called from `main.ts`'s existing `metadataCache "resolved"` listener, before
	 * `UnitIndex.onMetadataResolved`. On the first resolve only, it flips the held-back flag and
	 * re-reconciles every rule-filtered Folder source, so files held back at startup appear now.
	 * Later resolves do nothing: new files join only on a refresh (G8/F7), and re-saving on every
	 * metadata event would be wasted work. `refreshFolderSource` saves, which notifies the explorer
	 * through the existing change path, so no second listener is needed. */
	onMetadataResolved(): void {
		if (this.metadataResolved) {
			// PR-1.F2 (G5/G6): a later resolve re-evaluates rows only. It unflags rows that match again, and
			// the render reads drop-outs from the cache. It never adds a file, so new files still join only
			// on a refresh (F7). Notify even without a save, so a live drop-out repaints — but only when some
			// Inside-vault source actually has active rules (R3 fix): otherwise there is nothing for this
			// event to have changed, and notifying anyway would re-render on every note edit for nothing.
			if (this.clearMatchedHiddenAtSave(this.views)) this.save();
			else if (this.hasActiveFolderSourceRules()) this.notifyChange();
			return;
		}
		this.metadataResolved = true;
		const filtered: { viewId: string; nodeId: string }[] = [];
		const walk = (viewId: string, nodes: ViewNode[]): void => {
			for (const node of nodes) {
				// PR-1.S1 R3 fix: only Inside-vault sources ever add files here (buildFolderSourceChildren's
				// inside path is the only one `metadataResolved` gates) — an Outside-vault source with rules
				// has no `outsidePath` to reconcile against from this listener, so including it bought nothing
				// but a wasted no-op reconcile.
				const folderSource = hier.folderSourceOf(node);
				if (node.type === "meta" && folderSource?.location === "inside" && folderSource.filters) filtered.push({ viewId, nodeId: node.id });
				for (const list of hier.allChildLists(node)) walk(viewId, list);
			}
		};
		for (const view of this.views) walk(view.id, view.root);
		// PR-1.S1 R3 fix: one save (or one notify) for the whole batch instead of one per filtered source —
		// `refreshFolderSource`'s own save/notify is deferred and the results combined here.
		let changed = false;
		for (const { viewId, nodeId } of filtered) {
			if (this.refreshFolderSource(viewId, nodeId, undefined, { deferSave: true })) changed = true;
		}
		if (changed) this.save();
		else if (filtered.length > 0) this.notifyChange();
	}

	/** PR-6: the "next reconciliation pass" half of the mode-switch edge cases — re-applies
	 * `reconcileFolderSourceChildDelete` to every placeholder this Folder source previously demoted a
	 * deleted child into, using the source's *current* `mode` rather than whatever mode was active at
	 * the moment each one was created. Switching to "overwrite" sweeps every one of them away with no
	 * warning (G14, read at reconciliation time); switching between "merge"/"append" reshapes them in
	 * place.
	 *
	 * R2 fix: only ever touches an entry already marked `folderSourceDeleted` — a node can carry
	 * `apiItemState` rows that did NOT come from this demotion (e.g. it still has leftover entries
	 * from when it was an `apiSource`, with `setApiSource`/`setFolderSource` each leaving the other's
	 * state alone), and this sweep must never fold one of those into "not found"/append-link limbo
	 * just because it happens to share the same node.
	 *
	 * R1 fix: passes every existing field (`secondary`, `noteRef`, `position`) through as `base`, not
	 * just four of them, so a `noteRef`/`secondary` attached since the original delete (e.g. via "Add
	 * note") survives this and every later sweep instead of being silently dropped. */
	private sweepFolderSourceDeletedPlaceholders(fields: SourceFields): void {
		if (!fields.folderSource || !fields.apiItemState) return;
		const mode = fields.folderSource.mode ?? "merge";
		for (const [id, item] of Object.entries(fields.apiItemState)) {
			if (!item.folderSourceDeleted) continue;
			const base = {
				id: item.id,
				label: item.label,
				lastSeenAt: item.lastSeenAt ?? new Date().toISOString(),
				explicitStatusId: item.explicitStatusId,
				secondary: item.secondary,
				noteRef: item.noteRef,
				position: item.position,
			};
			const reconciled = reconcileFolderSourceChildDelete(mode, base);
			if (!reconciled) {
				delete fields.apiItemState[id];
				if (fields.apiItemOrder) fields.apiItemOrder = fields.apiItemOrder.filter((x) => x !== id);
			} else {
				fields.apiItemState[id] = reconciled;
			}
		}
	}

	/** T1 fix: every ref currently managed by an Inside-Vault Folder source, across every view.
	 * `main.ts` feeds this straight into `UnitIndex.setFolderSourceRefs` after every change
	 * (`onChange`) so Folder-source children resolve through `ExplorerView.resolveRef`'s normal
	 * `unitsByRefKey` lookup as real units (G3), instead of only existing as `ViewNode`s the index
	 * never knew about and falling through to the generic missing-ref fallback. Walks every view (not
	 * just the active one) since the index is shared/global, not per-view.
	 *
	 * R4 fix: an Outside-Vault-managed child's `ref.path` is now just an entry name relative to its
	 * source's root (never the absolute device path — see `listOutsideChildrenWith`'s own doc
	 * comment), which makes it exactly the kind of short, ordinary-looking string a real vault path
	 * could also be, or that two different Outside sources could each produce. `UnitIndex`'s global
	 * `unitsByRefKey`-shaped map has no notion of "which source owns this," so folding these in here
	 * would risk colliding with a real vault unit, or with another Outside source's same-named child.
	 * `ExplorerView.resolveOutsideManagedRowInfo` already bypasses the index entirely for these rows
	 * (G8's own doc comment), so excluding them here costs nothing — they were never looked up through
	 * this path. */
	getFolderSourceManagedRefs(): UnitRef[] {
		const refs: UnitRef[] = [];
		for (const view of this.views) {
			const byId = new Map<string, ViewNode>();
			const index = (nodes: ViewNode[]): void => {
				for (const node of nodes) {
					byId.set(node.id, node);
					for (const list of hier.allChildLists(node)) index(list);
				}
			};
			index(view.root);
			const walk = (nodes: ViewNode[]): void => {
				for (const node of nodes) {
					if (node.type === "unit" && node.folderSourceManaged && node.ref) {
						const owner = node.folderSourceOwnerId ? byId.get(node.folderSourceOwnerId) : undefined;
						if (!owner || hier.folderSourceOf(owner)?.location !== "outside") refs.push(node.ref);
					}
					for (const list of hier.allChildLists(node)) walk(list);
				}
			};
			walk(view.root);
		}
		return refs;
	}

	/** G8: sets one API item's own explicit status — the item has no real `ViewNode`, so
	 * `setExplicitStatus` (which addresses a node by id) can't be reused directly. */
	setApiItemStatus(viewId: string, nodeId: string, itemId: string, statusId: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		const item = found ? hier.itemHolderOf(found.node, itemId)?.apiItemState?.[itemId] : undefined;
		if (!item) return;
		item.explicitStatusId = statusId;
		this.save();
	}

	/** G9: attaches (or replaces) the one note a given API item opens by default. */
	setApiItemNoteRef(viewId: string, nodeId: string, itemId: string, noteRef: UnitRef): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		const item = found ? hier.itemHolderOf(found.node, itemId)?.apiItemState?.[itemId] : undefined;
		if (!item) return;
		item.noteRef = noteRef;
		this.save();
	}

	/** Atlas-18 (G1/G2): sets or clears a module's or Folder's Click action from the Click action… modal.
	 * `undefined` clears it (the key is deleted, so the node stores nothing: absent = today's behaviour).
	 * Only a Folder (`meta`) or a module (`unit` whose ref is a folder) can hold one; any other node, and
	 * an action the load-time sanitiser would drop, is refused (`false`) and changes nothing. Saving the
	 * stored value again is a no-op that neither persists nor notifies. Storage only: nothing runs. */
	setClickAction(viewId: string, nodeId: string, action: ClickAction | undefined): boolean {
		const view = this.getView(viewId);
		const node = view && this.findNode(view.root, nodeId)?.node;
		if (!node) return false;
		if (node.type !== "meta" && !(node.type === "unit" && node.ref?.kind === "folder")) return false;
		const next = action === undefined ? undefined : sanitizeClickAction(action);
		if (action !== undefined && !next) return false;
		if (sameClickAction(node.clickAction, next)) return true;
		if (next) node.clickAction = next;
		else delete node.clickAction;
		this.save();
		return true;
	}

	/** Atlas-18 (G10 storage half): sets or clears one API item's own Click action (the Item override). Same
	 * rules as `setClickAction`: `undefined` deletes the key, an unsaveable action is refused, an unchanged
	 * value is a no-op. `{ kind: "none" }` is stored as is, distinct from absent. Storage only: nothing runs. */
	setApiItemClickAction(viewId: string, nodeId: string, itemId: string, action: ApiItemClickAction | undefined): boolean {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		const item = found ? hier.itemHolderOf(found.node, itemId)?.apiItemState?.[itemId] : undefined;
		if (!item) return false;
		const next = action === undefined ? undefined : sanitizeApiItemClickAction(action);
		if (action !== undefined && !next) return false;
		if (sameClickAction(item.clickAction, next)) return true;
		if (next) item.clickAction = next;
		else delete item.clickAction;
		this.save();
		return true;
	}

	/** G26/G29: removes a placeholder row's `apiItemState` entry outright — gated by the caller on
	 * the row's shared placeholder tag plus `notFound` (E6: removal still proceeds even if the row
	 * flipped back to found between menu-open and click, since this method itself never re-checks
	 * `notFound`). No bulk variant exists (F3) and there is no undo (F4) — this is the only way an
	 * entry is deleted here. */
	removeApiItem(viewId: string, nodeId: string, itemId: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		const holder = found ? hier.itemHolderOf(found.node, itemId) : undefined;
		if (!holder?.apiItemState) return;
		delete holder.apiItemState[itemId];
		if (holder.apiItemOrder) {
			holder.apiItemOrder = holder.apiItemOrder.filter((id) => id !== itemId);
		}
		this.save();
	}

	/** G28/G29: manual backstop that clears only a placeholder row's stale `noteRef`, independent of
	 * whether G27's vault-delete auto-clear already ran (or ever could) — usable for any reason the
	 * reference went stale. The row's other fields (`notFound`/`lastSeenAt` included) are untouched.
	 * A no-op, safely, if `noteRef` is already unset. */
	clearApiItemNoteRef(viewId: string, nodeId: string, itemId: string): void {
		const view = this.getView(viewId);
		const found = view && this.findNode(view.root, nodeId);
		const item = found ? hier.itemHolderOf(found.node, itemId)?.apiItemState?.[itemId] : undefined;
		if (!item?.noteRef) return;
		item.noteRef = undefined;
		this.save();
	}

	/** G1/G6/G11: for callers (`ApiSourceController`) that mutate a node's `apiCache`/`apiItemState`
	 * fields directly rather than through a dedicated setter — persists and notifies the same as any
	 * other change here. */
	notifyExternalMutation(): void {
		this.save();
	}

	/** F9 rename integrity: rewrite every matching ref (exact + prefix) across every view. */
	onVaultRename(oldPath: string, newPath: string): void {
		let changed = false;
		const nowIso = new Date().toISOString();
		// PR-1 (R2-Q1): a managed child renamed or moved out of its source folder leaves that source per
		// the source's mode, exactly as a delete does. Checked before the rewrite below, so the owner
		// folder's path is first rewritten here (a renamed source folder still counts as "still inside").
		const leftSource = (owner: ViewNode | undefined): boolean => {
			// R3 fix: an owner that cannot be found at all (its id is stale/missing) is not the same as an
			// owner that exists but no longer carries a folderSource — only rewrite the ref, same as before
			// this detach rule existed, rather than silently splicing the row out of the tree.
			if (!owner) return false;
			const ownerSource = hier.folderSourceOf(owner);
			if (!ownerSource) return true;
			const sourcePath = ownerSource.path;
			// R2: a renamed parent folder's child can arrive before the folder's own rename event, so the
			// source path is still the old one here. A source folder that no longer exists at its old path
			// means its parent was renamed — the child is still inside, so it must not be detached.
			if (parentFolderPath(oldPath) === sourcePath && !this.app.vault.getAbstractFileByPath(sourcePath)) return false;
			return parentFolderPath(newPath) !== rewritePathString(sourcePath, oldPath, newPath);
		};
		for (const view of this.views) {
			if (this.reconcileFolderSourceDeletesForPath(view.root, oldPath, nowIso, leftSource, false)) changed = true;
		}
		for (const view of this.views) {
			if (this.rewriteTree(view.root, oldPath, newPath, view.root)) changed = true;
		}
		if (changed) this.save();
	}

	/**
	 * PR-11 (G4, R3-4): a Tephra source was renamed, so everything under `oldPath` (`Sources/<old>`) now lives under
	 * `newPath` (`Sources/<new>`). Rewrites every view's unit refs, API item `noteRef`s and folder/CSV/Markdown-table
	 * source paths with the same `rewriteTree` helpers `onVaultRename` uses, then saves once for all views. Unlike
	 * `onVaultRename` it never detaches a Folder source's managed child: the files didn't move out of anything, the
	 * source's link just has a new name, so no placeholder is made and no row is demoted. Returns whether anything changed.
	 */
	remapPathPrefix(oldPath: string, newPath: string): boolean {
		let changed = false;
		for (const view of this.views) {
			if (this.rewriteTree(view.root, oldPath, newPath, view.root)) changed = true;
		}
		if (changed) this.save();
		return changed;
	}

	private rewriteTree(nodes: ViewNode[], oldPath: string, newPath: string, root: ViewNode[]): boolean {
		let changed = false;
		for (const node of nodes) {
			// R9(a): an Outside-Vault-managed child's `ref.path` is a bare name relative to its source's
			// root, not a vault path — it must never be rewritten just because it happens to collide
			// with a renamed vault-root path (see `isOutsideOwned`'s own doc comment).
			if (node.type === "unit" && node.ref && !this.isOutsideOwned(root, node)) {
				const rewritten = rewriteRefPath(node.ref, oldPath, newPath);
				if (rewritten !== node.ref) {
					node.ref = rewritten;
					changed = true;
				}
			}
			// R12: an API item's attached note/block/module (`setApiItemNoteRef`) is a `UnitRef` just
			// like a unit node's own `ref` — it goes stale on the same renames and needs the same
			// rewrite, or the default click (G9) silently does nothing once the target moves.
			// Every hierarchy of the row is rewritten, shown or not: refs inside a hierarchy that is not currently
			// shown go stale on the same renames.
			// PR-5 (E10): a Disk row's stored state is keyed by its file path, so it moves with the rename. The module's
			// own folder rename is covered too: every key under the old folder is under it by prefix.
			if (hier.rewriteDiskRowPaths(node, oldPath, newPath)) changed = true;
			// PR-7 (E2): a depth setting is keyed by the same vault paths, in every hierarchy's slice.
			if (hier.rewriteDepthPaths(node, oldPath, newPath)) changed = true;
			for (const holder of hier.hierarchyListOf(node)) {
				if (holder.apiItemState) {
					for (const item of Object.values(holder.apiItemState)) {
						if (!item.noteRef) continue;
						const rewritten = rewriteRefPath(item.noteRef, oldPath, newPath);
						if (rewritten !== item.noteRef) {
							item.noteRef = rewritten;
							changed = true;
						}
					}
				}
				// PR-4 (G5): `folderSource.path` is a plain vault-relative string, not a `UnitRef` — same
				// rename-integrity rule, via the same shared helper `rewriteRefPath` itself now delegates to.
				// PR-4 (R8): `folderSource.removedRefs` is a set of `unitRefKey` strings, each embedding a
				// path of its own — they go stale on the same rename unless rewritten the same way, or a
				// removed row's key stops matching and the row comes back on the next refresh.
				// R9(a): both fields are meaningless while `location` is "outside" (the device-local path
				// lives in `FolderSourcePathStore`, and `removedRefs` keys are root-relative Outside names,
				// never vault paths) — rewriting either on a rename would corrupt them for no reason.
				if (holder.folderSource && holder.folderSource.location !== "outside") {
					const rewrittenPath = rewritePathString(holder.folderSource.path, oldPath, newPath);
					const removedRefs = holder.folderSource.removedRefs;
					const rewrittenRemovedRefs = removedRefs?.map((key) => rewriteRefKeyPath(key, oldPath, newPath));
					const removedRefsChanged =
						!!removedRefs && !!rewrittenRemovedRefs && removedRefs.some((key, i) => key !== rewrittenRemovedRefs[i]);
					if (rewrittenPath !== holder.folderSource.path || removedRefsChanged) {
						holder.folderSource = { ...holder.folderSource, path: rewrittenPath, removedRefs: rewrittenRemovedRefs };
						changed = true;
					}
				}
				// PR-7 (G18): `csvSource.path` is the same kind of plain vault-relative string as
				// `folderSource.path` — same rename-integrity rule via the same shared helper.
				if (holder.csvSource) {
					const rewrittenCsvPath = rewritePathString(holder.csvSource.path, oldPath, newPath);
					if (rewrittenCsvPath !== holder.csvSource.path) {
						holder.csvSource = { ...holder.csvSource, path: rewrittenCsvPath };
						changed = true;
					}
				}
				// PR-8 (G18): `markdownTableSource.path` is the same kind of plain vault-relative string as
				// `csvSource.path` — same rename-integrity rule via the same shared helper.
				if (holder.markdownTableSource) {
					const rewrittenMdPath = rewritePathString(holder.markdownTableSource.path, oldPath, newPath);
					if (rewrittenMdPath !== holder.markdownTableSource.path) {
						holder.markdownTableSource = { ...holder.markdownTableSource, path: rewrittenMdPath };
						changed = true;
					}
				}
			}
			for (const list of hier.allChildLists(node)) {
				if (this.rewriteTree(list, oldPath, newPath, root)) changed = true;
			}
		}
		return changed;
	}

	/** G27: a vault `delete` event clears any placeholder row's `noteRef` that pointed at the
	 * deleted path (or a path under it, for a folder delete) — additive alongside
	 * `unitIndex.onVaultDelete`/`graduation.handleDelete` (`main.ts`), independent of
	 * `onVaultRename`'s path-rewrite logic above (rename rewrites; delete clears, since there is no
	 * new path to rewrite to). Only the `noteRef` field is cleared; the `apiItemState` entry itself
	 * survives untouched (E5: a path matching nothing is a no-op; clears every matching entry across
	 * every node/view, not just the first). This runs synchronously on the vault's `delete` event, so
	 * there is no race to guard against: a path deleted and then recreated is two separate events,
	 * each handled as it arrives (this one clearing stale refs, a later `create` re-indexing). */
	onVaultDelete(path: string): void {
		let changed = false;
		const nowIso = new Date().toISOString();
		// PR-6 (G12-G14): demote any Folder-source-managed child at `path` into a placeholder on its
		// owning Folder node *before* the clear sweep below, so an append-mode placeholder's freshly
		// attached `noteRef` (deliberately pointed at the just-deleted path so G27's existing clear
		// mechanism picks it up) is cleared within this same call — genuine reuse of that mechanism,
		// not a second copy of it.
		for (const view of this.views) {
			if (this.reconcileFolderSourceDeletesForPath(view.root, path, nowIso)) changed = true;
		}
		for (const view of this.views) {
			if (this.clearNoteRefsForPath(view.root, path)) changed = true;
		}
		if (changed) this.save();
	}

	/** PR-6 (G12-G14): the delete-time half of the mode-reconciliation rule — finds every real
	 * `ViewNode` this view's Folder sources manage whose `ref.path` is the just-deleted `path`, lifts
	 * its own children up one level (same contract as any other removal here), and demotes it per its
	 * owning source's *current* `mode` via `reconcileFolderSourceChildDelete` (shared with the later
	 * reconciliation-time sweep in `sweepFolderSourceDeletedPlaceholders`, so this stays the one
	 * parameterized rule rather than its own ad-hoc branch). An Outside-Vault-owned child is skipped
	 * outright — its `ref.path` is a bare root-relative name, never a real vault path, and Outside
	 * deletions are PR-5's own unresolved-path contract, not a vault `delete` event. */
	private reconcileFolderSourceDeletesForPath(
		root: ViewNode[],
		path: string,
		nowIso: string,
		detaches: (owner: ViewNode | undefined) => boolean = () => true,
		deleted = true
	): boolean {
		const matches = this.collectManagedMatches(root, (node) => node.type === "unit" && node.ref?.path === path);
		if (matches.length === 0) return false;
		const byId = this.indexNodesById(root);
		// Outside-Vault-owned rows are skipped: their refs are root-relative names, never vault paths.
		const applicable = matches.filter(({ node }) => {
			const owner = node.folderSourceOwnerId ? byId.get(node.folderSourceOwnerId) : undefined;
			return (!owner || hier.folderSourceOf(owner)?.location !== "outside") && detaches(owner);
		});
		this.demoteManagedMatches(applicable, byId, nowIso, deleted);
		return true;
	}

	/** PR-2 (R2-Q2): the Outside-Vault half of delete and rename reconciliation, run by `refreshFolderSource`
	 * before its ordinary add pass. An outside source's refs are bare root-relative names, so only this
	 * owner's own managed rows are considered. A rename keeps the same node, with its children, status
	 * and position, and changes only its ref. A delete is demoted per the source's current mode, with no
	 * `noteRef`, since there is no vault file for it to link to. */
	private reconcileOutsideChildChanges(root: ViewNode[], owner: ViewNode, source: FolderSourceConfig, listed: UnitRef[]): void {
		const shown = (ref: UnitRef): boolean => (ref.kind === "folder" ? source.showFolders : source.showFiles);
		const matches = this.collectManagedMatches(root, (node) => node.folderSourceOwnerId === owner.id && !!node.ref && shown(node.ref));
		if (matches.length === 0) return;
		const managedRefs = matches.map(({ node }) => node.ref as UnitRef);
		const { renamed, gone } = diffOutsideChildren(managedRefs, listed, new Set(source.removedRefs ?? []));
		const byKey = new Map(matches.map((match) => [unitRefKey(match.node.ref as UnitRef), match]));
		for (const { from, to } of renamed) {
			const match = byKey.get(unitRefKey(from));
			if (match) match.node.ref = to;
		}
		const goneKeys = new Set(gone.map(unitRefKey));
		const goneMatches = matches.filter(({ node }) => goneKeys.has(unitRefKey(node.ref as UnitRef)));
		this.demoteManagedMatches(goneMatches, this.indexNodesById(root), new Date().toISOString(), false);
	}

	/** Every managed `unit` node under `root` that `isMatch` accepts, with the list it sits in, its slot
	 * there, and its depth. Recurses into each match's own children too, since a managed row can be
	 * nested anywhere in the view. */
	private collectManagedMatches(root: ViewNode[], isMatch: (node: ViewNode) => boolean): ManagedMatch[] {
		const matches: ManagedMatch[] = [];
		const collect = (list: ViewNode[], parent: ViewNode | undefined, holder: hier.HierarchyLike | undefined, depth: number): void => {
			for (let i = 0; i < list.length; i++) {
				const node = list[i];
				if (node.folderSourceManaged && isMatch(node)) matches.push({ list, parent, holder, index: i, node, depth });
				for (const entry of hier.childListEntries(node)) collect(entry.list, node, entry.holder, depth + 1);
			}
		};
		collect(root, undefined, undefined, 0);
		return matches;
	}

	private indexNodesById(root: ViewNode[]): Map<string, ViewNode> {
		const byId = new Map<string, ViewNode>();
		const indexIds = (nodes: ViewNode[]): void => {
			for (const node of nodes) {
				byId.set(node.id, node);
				for (const list of hier.allChildLists(node)) indexIds(list);
			}
		};
		indexIds(root);
		return byId;
	}

	/** Demotes each match in turn. Deepest first, then highest index first within a depth: a nested match
	 * is spliced out of its parent's children before the parent lifts them, so no splice ever works on a
	 * stale list, and no splice shifts another match's index. */
	private demoteManagedMatches(matches: ManagedMatch[], byId: Map<string, ViewNode>, nowIso: string, deleted: boolean): void {
		const ordered = [...matches].sort((a, b) => b.depth - a.depth || b.index - a.index);
		for (const { list, parent, holder, index, node } of ordered) {
			const owner = node.folderSourceOwnerId ? byId.get(node.folderSourceOwnerId) : undefined;
			const ref = node.ref as UnitRef;
			const mode = (owner ? hier.folderSourceOf(owner)?.mode : undefined) ?? "merge";
			// R3 fix: strip the extension off a file's basename (matching what the row displayed while
			// the file still existed), rather than the raw last path segment — "a.md" showing where "a"
			// used to be was the bug.
			const label = basenameForDeletedRef(ref);
			// R3 fix: `index` is this node's slot in the list it's actually sitting in right now,
			// before the splice below removes it — `renderNodeList` uses it to put the resulting row
			// back in (approximately) that same slot instead of always appending it after every real
			// child.
			const base = { id: unitRefKey(ref), label, lastSeenAt: nowIso, explicitStatusId: node.explicitStatusId, position: index };
			// A move-out is not a delete: the append placeholder gets no `noteRef` (nothing to clear), and
			// the file's new location is never shown as a stale link.
			const placeholder = reconcileFolderSourceChildDelete(mode, base, deleted ? ref : undefined);
			list.splice(index, 1, ...hier.flatChildren(node));
			// R6 fix: host the placeholder on the node the managed row is actually sitting under right
			// now (`parent`), not always its Folder source's `owner`. A child the user renested
			// elsewhere in the view (`managedElsewhere`, folder-source.ts) must stay in that list on
			// delete too — attaching to `owner` instead would both jump the placeholder back under a
			// node the user deliberately moved it out of, and record `position` against a list it was
			// never a slot in. `parent` is only ever `undefined` for a row moved to the view's own top
			// level, which has no `ViewNode` of its own to host a placeholder on — `owner` is the only
			// reasonable fallback there, same as before this fix.
			// The placeholder is hosted by the hierarchy whose child list the row was sitting in; a row at the view's
			// own top level has no row to host it, so it goes on its owner's source hierarchy.
			const host = parent ? holder : owner ? hier.folderSourceHierarchyOf(owner) : undefined;
			if (placeholder && host) {
				if (!host.apiItemState) host.apiItemState = {};
				if (!host.apiItemOrder) host.apiItemOrder = [];
				host.apiItemState[placeholder.id] = placeholder;
				if (!host.apiItemOrder.includes(placeholder.id)) host.apiItemOrder.push(placeholder.id);
			}
		}
	}

	/** PR-2 (G9): the active view's Outside-Vault Folder source node ids, for the watcher registry. */
	getOutsideFolderSourceNodeIds(viewId: string): string[] {
		const view = this.getView(viewId);
		if (!view) return [];
		const ids: string[] = [];
		const walk = (nodes: ViewNode[]): void => {
			for (const node of nodes) {
				if (node.type === "meta" && hier.folderSourceOf(node)?.location === "outside") ids.push(node.id);
				for (const list of hier.allChildLists(node)) walk(list);
			}
		};
		walk(view.root);
		return ids;
	}

	private clearNoteRefsForPath(nodes: ViewNode[], path: string): boolean {
		// PR-2 R1: Obsidian can fire a single `delete` for a folder rather than one per child file —
		// match the same `${path}/` subtree prefix `unitIndex.onVaultDelete` already does, not only an
		// exact path, or a noteRef to a file inside the deleted folder survives stale.
		const prefix = `${path}/`;
		let changed = false;
		for (const node of nodes) {
			for (const holder of hier.hierarchyListOf(node)) {
				if (!holder.apiItemState) continue;
				for (const item of Object.values(holder.apiItemState)) {
					if (item.noteRef && (item.noteRef.path === path || item.noteRef.path.startsWith(prefix))) {
						item.noteRef = undefined;
						changed = true;
					}
				}
			}
			for (const list of hier.allChildLists(node)) {
				if (this.clearNoteRefsForPath(list, path)) changed = true;
			}
		}
		return changed;
	}
}
