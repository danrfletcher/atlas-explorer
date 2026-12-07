import type { TephraCallResult, TephraError } from "./tephra-client";
import { authCommandFor } from "./remote-badges";
import { parseRemoteEntry, type RemoteEntry, type RemoteKind } from "./remote-model";

/** The part of the Tephra connection the remote calls need. */
export interface RemoteCaller {
	call(method: string, params?: unknown, options?: { timeoutMs?: number }): Promise<TephraCallResult>;
}

/** A download can take a while (a large Drive file); every other remote call is a short database or API step. */
export const REMOTE_FETCH_TIMEOUT_MS = 120_000;
export const REMOTE_CALL_TIMEOUT_MS = 30_000;

/** A call Tephra refused or never answered. `reason` is part 3's `data.reason`; `transport` means Tephra itself
 * could not be reached (no refusal at all). */
export interface RemoteFailure {
	ok: false;
	reason: string | null;
	/** Tephra's own message for a refusal, or Atlas's short line for a transport failure. Safe to show. */
	message: string;
	transport: boolean;
	url: string | null;
	kind: string | null;
	data: Record<string, string | number | boolean>;
}

export type RemoteResult<T> = ({ ok: true } & T) | RemoteFailure;

const PREFIX = /^Tephra error: /;

export function toFailure(error: TephraError): RemoteFailure {
	const data = error.data ?? {};
	const rpc = error.kind === "rpc";
	return {
		ok: false,
		reason: rpc && typeof data.reason === "string" ? data.reason : null,
		message: rpc ? error.message.replace(PREFIX, "") : error.message,
		transport: !rpc,
		url: typeof data.url === "string" ? data.url : null,
		kind: typeof data.kind === "string" ? data.kind : null,
		data,
	};
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

async function run<T>(caller: RemoteCaller, method: string, params: unknown, read: (result: Record<string, unknown>) => T | null): Promise<RemoteResult<T>> {
	let answer: TephraCallResult;
	try {
		answer = await caller.call(method, params, { timeoutMs: method === "unit.fetch" ? REMOTE_FETCH_TIMEOUT_MS : REMOTE_CALL_TIMEOUT_MS });
	} catch {
		return toFailure({ kind: "network", message: "Tephra is unreachable" });
	}
	if (!answer.ok) return toFailure(answer.error);
	const record = asRecord(answer.result);
	const value = record === null ? null : read(record);
	if (value === null) return toFailure({ kind: "bad-response", message: `Tephra's answer to ${method} was not what Atlas expects` });
	return { ok: true, ...value };
}

export interface FetchedFile {
	path: string;
	size: number;
	state: string;
}

/** `unit.fetch {unit}`: the only call that downloads a file. Answers the absolute path in Tephra's cache. */
export function fetchUnit(caller: RemoteCaller, unit: string): Promise<RemoteResult<FetchedFile>> {
	return run(caller, "unit.fetch", { unit }, (r) => (typeof r.path === "string" && r.path.startsWith("/") ? { path: r.path, size: typeof r.size === "number" ? r.size : 0, state: typeof r.state === "string" ? r.state : "cached" } : null));
}

export interface PinAnswer {
	status: "pinned" | "already_pinned" | "needs_confirm";
	files: number;
	totalBytes: number;
	capBytes: number;
	skipped: Record<string, number>;
	/** Tephra's note that the pins now take more than the cache limit. Nothing is refused. */
	warning: string | null;
}

/** `unit.pin {unit, confirm?}`: past a fifth of the cache limit Tephra answers `needs_confirm` and writes nothing. */
export function pinUnit(caller: RemoteCaller, unit: string, confirm?: true): Promise<RemoteResult<PinAnswer>> {
	return run(caller, "unit.pin", confirm ? { unit, confirm: true } : { unit }, (r) => {
		if (r.status !== "pinned" && r.status !== "already_pinned" && r.status !== "needs_confirm") return null;
		const skipped: Record<string, number> = {};
		for (const [key, n] of Object.entries(asRecord(r.skipped) ?? {})) if (typeof n === "number") skipped[key] = n;
		return {
			status: r.status,
			files: typeof r.files === "number" ? r.files : 0,
			totalBytes: typeof r.total_bytes === "number" ? r.total_bytes : 0,
			capBytes: typeof r.cap_bytes === "number" ? r.cap_bytes : 0,
			skipped,
			warning: typeof r.warning === "string" && r.warning.length > 0 ? r.warning : null,
		};
	});
}

/** `unit.unpin {unit}`: removes the pin and leaves the files cached. `not_pinned` is an answer, not a refusal;
 * `coveredBy` (then) is the folder whose pin keeps this file, so Dan has to unpin that folder. */
export function unpinUnit(caller: RemoteCaller, unit: string): Promise<RemoteResult<{ status: "unpinned" | "not_pinned"; coveredBy: string | null }>> {
	return run(caller, "unit.unpin", { unit }, (r) =>
		r.status === "unpinned" || r.status === "not_pinned" ? { status: r.status, coveredBy: typeof r.covered_by === "string" && r.covered_by.length > 0 ? r.covered_by : null } : null
	);
}

export interface RemoteListing {
	/** Tephra answered from its index because the remote can't be reached (`offline: true`); the rows are the last known. */
	offline: boolean;
	entries: RemoteEntry[];
}

/** `unit.list {source, folder?}` for one level of a remote source: only the direct children of `folder`. */
export function listRemoteFolder(caller: RemoteCaller, source: string, folder: string): Promise<RemoteResult<RemoteListing>> {
	const params = folder === "" ? { source } : { source, folder };
	const prefix = folder === "" ? "" : `${folder.replace(/\/+$/, "")}/`;
	return run(caller, "unit.list", params, (r) => {
		if (!Array.isArray(r.entries)) return null;
		const seen = new Set<string>();
		const entries: RemoteEntry[] = [];
		for (const raw of r.entries) {
			const entry = parseRemoteEntry(source, raw);
			if (entry === null || seen.has(entry.relPath)) continue;
			// A direct child only, and never a dotfile (`.git` and the like): Tephra sends neither, this is the belt.
			if (!entry.relPath.startsWith(prefix) || entry.relPath.slice(prefix.length).includes("/") || entry.name.startsWith(".")) continue;
			seen.add(entry.relPath);
			entries.push(entry);
		}
		return { offline: r.offline === true, entries };
	});
}

/** `source.set_cache {name, cache}`: the per-source "cache downloaded files" flag. */
export function setSourceCache(caller: RemoteCaller, name: string, cache: boolean): Promise<RemoteResult<{ cache: boolean; was: boolean }>> {
	return run(caller, "source.set_cache", { name, cache }, (r) => (typeof r.cache === "boolean" ? { cache: r.cache, was: r.was === true } : null));
}

export interface CacheStatus {
	limit: string;
	limitBytes: number;
	cacheBytes: number;
	overLimit: boolean;
	warning: string | null;
}

function readCache(r: Record<string, unknown>): CacheStatus | null {
	if (typeof r.limit !== "string" || typeof r.limit_bytes !== "number" || typeof r.cache_bytes !== "number") return null;
	return { limit: r.limit, limitBytes: r.limit_bytes, cacheBytes: r.cache_bytes, overLimit: r.over_limit === true, warning: typeof r.warning === "string" ? r.warning : null };
}

export function cacheStatus(caller: RemoteCaller): Promise<RemoteResult<CacheStatus>> {
	return run(caller, "cache.status", {}, readCache);
}

/** `cache.set_limit {limit}` (`"5 GB"`): refused with `bad_limit` for anything that isn't a number and a unit. */
export function setCacheLimit(caller: RemoteCaller, limit: string): Promise<RemoteResult<CacheStatus>> {
	return run(caller, "cache.set_limit", { limit }, readCache);
}

/** `source.add_github {name, repo, branch?}`. */
export function addGithubSource(caller: RemoteCaller, params: { name: string; repo: string; branch?: string }): Promise<RemoteResult<{ name: string }>> {
	const body: Record<string, string> = { name: params.name, repo: params.repo };
	if (params.branch) body.branch = params.branch;
	return run(caller, "source.add_github", body, (r) => (typeof r.name === "string" ? { name: r.name } : null));
}

/** `source.add_drive {name, folder}`. */
export function addDriveSource(caller: RemoteCaller, params: { name: string; folder: string }): Promise<RemoteResult<{ name: string }>> {
	return run(caller, "source.add_drive", { name: params.name, folder: params.folder }, (r) => (typeof r.name === "string" ? { name: r.name } : null));
}

/** `source.unregister {name, force?}`: `unsent_work` refuses it with the three counts unless `force` is `true`.
 * Its success answer is `null`, which `run` cannot read as a record, so it is read here. */
export async function unregisterRemoteSource(caller: RemoteCaller, name: string, force?: true): Promise<RemoteResult<{ removed: true }>> {
	let answer: TephraCallResult;
	try {
		answer = await caller.call("source.unregister", force ? { name, force: true } : { name }, { timeoutMs: REMOTE_CALL_TIMEOUT_MS });
	} catch {
		return toFailure({ kind: "network", message: "Tephra is unreachable" });
	}
	return answer.ok ? { ok: true, removed: true } : toFailure(answer.error);
}

export interface UnsentWork {
	notPushed: number;
	pendingUpload: number;
	needsAttention: number;
}

export function unsentWorkOf(failure: RemoteFailure): UnsentWork | null {
	if (failure.reason !== "unsent_work") return null;
	const n = (v: unknown): number => (typeof v === "number" && v > 0 ? v : 0);
	return { notPushed: n(failure.data.not_pushed), pendingUpload: n(failure.data.pending_upload), needsAttention: n(failure.data.needs_attention) };
}

const WORDS: Record<string, string> = {
	permission_denied: "the remote refused access",
	remote_missing: "the file is no longer on the remote",
	server_error: "the remote had an error",
	rate_limited: "the remote is rate limiting Tephra; try again in a few minutes",
	offline: "Tephra can't reach the remote",
	connection_dropped: "the connection dropped",
	corrupt_body: "the download arrived damaged",
	disk_full: "the disk is full",
	disk_error: "Tephra couldn't write to its cache",
	unsafe_path: "the file's name can't be stored safely",
	in_the_way: "something is in the way in Tephra's cache",
	not_remote: "this file isn't from a remote source",
	unknown_unit: "Tephra doesn't know this file",
	unknown_branch: "that branch doesn't exist",
	repo_moved: "that repository has moved",
	bad_limit: "that isn't a usable cache limit",
};

/** Reasons whose own Tephra message says more than a fixed line can (what a name may not contain, which repo). */
const USE_TEPHRA_MESSAGE = new Set(["invalid_name", "name_taken", "not_found", "pick_one_repo", "bad_limit", "unknown_branch", "repo_moved", "shared_drive", "not_a_folder", "invalid_folder", "ambiguous_folder", "whole_drive"]);

/**
 * A refusal in plain words. `auth_required` names the `tephractl auth` command for the source's kind; a reason
 * whose own message is the useful part shows Tephra's message; Tephra unreachable says so.
 */
export function failureInWords(failure: RemoteFailure, kind: RemoteKind): string {
	if (failure.transport) return failure.message;
	if (failure.reason === "auth_required") return `sign in first: run ${authCommandFor(kind)}`;
	if (failure.reason !== null && USE_TEPHRA_MESSAGE.has(failure.reason)) return failure.message;
	if (failure.reason !== null && WORDS[failure.reason] !== undefined) return WORDS[failure.reason];
	return failure.message;
}
