/**
 * PR-13 (G14/G15): what Atlas reads of Tephra part 3's remote sources (GitHub and Google Drive). Every name here
 * (field, state, status, refusal reason) comes from `docs/ARCHITECTURE.md`, "Remote sources", at Tephra's
 * `origin/dev`. Pure: nothing here calls Tephra, reads the vault or draws anything.
 */

export type RemoteKind = "github" | "drive";

/** The statuses `source.list` gives a remote source. `needs_attention` is a GitHub source whose history was
 * rewritten while Dan has a clone. All of them still list and still answer: they are display only. */
export type RemoteSourceStatus = "indexing" | "active" | "syncing" | "offline" | "auth_required" | "needs_attention";

const REMOTE_STATUSES: readonly string[] = ["indexing", "active", "syncing", "offline", "auth_required", "needs_attention"];

/** One remote row of `source.list`, in Atlas's words. Counts are 0 when Tephra left the field out. */
export interface RemoteSourceInfo {
	kind: RemoteKind;
	repo: string | null;
	branch: string | null;
	/** `null` for a status Atlas doesn't know: no line is shown for it. */
	status: RemoteSourceStatus | null;
	statusReason: string | null;
	/** The per-source "cache downloaded files" flag (`source.set_cache`); Tephra's default is on. */
	cache: boolean;
	/** A GitHub source that is a folder of a repo (a promoted `owner/repo/docs`): Tephra lists it with no `git_bytes`
	 * because it has no `clone/` slot, and caches its files directly in `remote/<name>/`. Always false for Drive. */
	noCloneSlot: boolean;
	cacheBytes: number;
	gitBytes: number;
	indexDone: number;
	indexTotal: number;
	notPushed: number;
	behind: number;
	pendingUpload: number;
	needsAttention: number;
	/** Epoch seconds of the last good sync. Kept so a sync that changed the listing but no count still redraws. */
	lastScannedAt: number;
}

function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

/** The remote part of a `source.list` row, or null for a local source (no `kind` of `github` or `drive`). */
export function parseRemoteSourceRow(row: Record<string, unknown>): RemoteSourceInfo | null {
	const kind = row.kind;
	if (kind !== "github" && kind !== "drive") return null;
	const status = typeof row.status === "string" && REMOTE_STATUSES.includes(row.status) ? (row.status as RemoteSourceStatus) : null;
	return {
		kind,
		repo: text(row.repo),
		branch: text(row.branch),
		status,
		statusReason: text(row.status_reason),
		cache: row.cache !== false, // Tephra's default is on
		noCloneSlot: kind === "github" && row.git_bytes === undefined,
		cacheBytes: count(row.cache_bytes),
		gitBytes: count(row.git_bytes),
		indexDone: count(row.index_done),
		indexTotal: count(row.index_total),
		notPushed: count(row.not_pushed),
		behind: count(row.behind),
		pendingUpload: count(row.pending_upload),
		needsAttention: count(row.needs_attention),
		lastScannedAt: count(row.last_scanned_at),
	};
}

export function remoteInfoEqual(a: RemoteSourceInfo | undefined, b: RemoteSourceInfo | undefined): boolean {
	if (a === undefined || b === undefined) return a === b;
	return (Object.keys(a) as (keyof RemoteSourceInfo)[]).every((key) => a[key] === b[key]);
}

/** The eight states of a file in `unit.list`. */
export type RemoteFileState = "remote" | "downloading" | "cached" | "pinned" | "pending_upload" | "not_pushed" | "needs_attention" | "missing";

const FILE_STATES: readonly string[] = ["remote", "downloading", "cached", "pinned", "pending_upload", "not_pushed", "needs_attention", "missing"];

/** One `unit.list` entry of a remote source, the fields Atlas reads. */
export interface RemoteEntry {
	/** `@<source>:<rel_path>` as Tephra gave it. */
	id: string;
	name: string;
	relPath: string;
	isFolder: boolean;
	/** A folder has no state. */
	state: RemoteFileState | null;
	pinned: boolean;
	reason: string | null;
	size: number | null;
}

/** Reads one `unit.list` entry; null when it has no usable `name` and `rel_path`. */
export function parseRemoteEntry(source: string, raw: unknown): RemoteEntry | null {
	if (typeof raw !== "object" || raw === null) return null;
	const entry = raw as Record<string, unknown>;
	if (typeof entry.name !== "string" || typeof entry.rel_path !== "string" || entry.rel_path.length === 0) return null;
	const isFolder = entry.kind === "folder";
	const state = typeof entry.state === "string" && FILE_STATES.includes(entry.state) ? (entry.state as RemoteFileState) : null;
	return {
		id: remoteUnitId(source, entry.rel_path, isFolder),
		name: entry.name,
		relPath: entry.rel_path,
		isFolder,
		state: isFolder ? null : state,
		pinned: entry.pinned === true,
		reason: text(entry.reason),
		size: typeof entry.size === "number" && Number.isFinite(entry.size) ? entry.size : null,
	};
}

/** `@source:path`; a folder takes a trailing `/` (Tephra's mark for a folder in `unit.pin`). */
export function remoteUnitId(source: string, relPath: string, isFolder: boolean): string {
	const trimmed = relPath.replace(/\/+$/, "");
	return `@${source}:${trimmed}${isFolder ? "/" : ""}`;
}
