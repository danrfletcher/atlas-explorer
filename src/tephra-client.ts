import * as fs from "fs";
import * as os from "os";
import { join as joinPath } from "path";
import type { RequestResult, ScheduleTimeout } from "./api-http";
import { parseRemoteSourceRow, type RemoteSourceInfo } from "./remote-model";

/** Tephra's daemon, local only. G16: nothing in Atlas builds a client unless the Tephra toggle is on. */
export const TEPHRA_RPC_URL = "http://127.0.0.1:4812/rpc";

/**
 * The RPC URL to use: the saved `tephraUrl` override when it is a loopback `http://` address with an explicit
 * port, otherwise Tephra's default. The bearer token goes to whatever this returns, so the override is
 * accepted only for `127.0.0.1`, `localhost` or `[::1]`, with no credentials, no query and no path other than
 * `/` or `/rpc`; anything else (a remote host, `https:`, `127.0.0.1@evil.example`, a look-alike such as
 * `127.0.0.1.evil.example`) falls back to the default. It exists so a second Tephra can run on a scratch
 * port next to the real one; it has no UI and is set by hand in `data.json`.
 */
export function resolveTephraRpcUrl(raw: unknown): string {
	if (typeof raw !== "string" || raw.trim() === "") return TEPHRA_RPC_URL;
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return TEPHRA_RPC_URL;
	}
	const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
	const plainPath = url.pathname === "/" || url.pathname === "/rpc";
	const port = Number(url.port);
	const portOk = url.port !== "" && Number.isInteger(port) && port >= 1 && port <= 65535;
	if (url.protocol !== "http:" || !loopback || !portOk || !plainPath) return TEPHRA_RPC_URL;
	if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return TEPHRA_RPC_URL;
	return `http://${url.hostname}:${url.port}/rpc`;
}

/** Each request attempt gives up after this long; `requestUrl` can't be aborted, so the client races it. */
export const TEPHRA_CALL_TIMEOUT_MS = 5000;

/** What the user can run to install the daemon. Atlas only ever shows this command; it never runs it (F7). */
export const TEPHRA_INSTALL_COMMAND = "tephractl daemon install";
export const TEPHRA_REPO_URL = "https://github.com/danrfletcher/Tephra";

const TOKEN_PATTERN = /^[0-9a-fA-F]{64}$/;
const MAX_RPC_MESSAGE_LENGTH = 200;

/** One POST of a JSON-RPC body. Mirrors `RequestParams` in `api-http.ts` but sends a body, which that one
 * (GET-only, by the API-source fence) deliberately can't. `requestUrl` backs it in production. */
export interface TephraRequestParams {
	url: string;
	method: "POST";
	headers: Record<string, string>;
	body: string;
}

/** Resolves with the status and body, rejects only on a genuine network failure; never throws for a
 * non-2xx status (same contract as `RequestFn` in `api-http.ts`). */
export type TephraRequestFn = (params: TephraRequestParams) => Promise<RequestResult>;

/** What a socket reports back to its owner: text messages and, once, that it closed. */
export interface TephraSocketParams {
	/** The `http://` URL of the endpoint; the socket upgrades it. */
	url: string;
	/** Sent on the handshake only. Includes the bearer credential: never log or store it. */
	headers: Record<string, string>;
	onText: (text: string) => void;
	/** Called once when the connection ends for any reason except the owner's own `close()`. */
	onClose: () => void;
}

export interface TephraSocketHandle {
	close(): void;
}

/** `rejected`: the server answered the handshake with a plain HTTP status (401 for a bad token). */
export type TephraSocketResult = { kind: "open"; handle: TephraSocketHandle } | { kind: "rejected"; status: number } | { kind: "error" };

/** Opens Tephra's push channel. `openNodeWebSocket` backs it in production; tests pass a fake. */
export type TephraSocketFn = (params: TephraSocketParams) => Promise<TephraSocketResult>;

export interface TephraPushHandlers {
	onText: (text: string) => void;
	onClose: () => void;
}

export type TephraPushResult = { ok: true; handle: TephraSocketHandle } | { ok: false; error: TephraError };

export type TephraErrorKind = "no-token" | "unauthorized" | "timeout" | "network" | "http" | "non-json" | "rpc" | "bad-response";

export interface TephraError {
	kind: TephraErrorKind;
	/** Short and safe to show: never contains the token or a response body. */
	message: string;
	status?: number;
	code?: number;
	/** PR-13: the JSON-RPC `error.data` of a refusal (`reason`, `url`, `kind`, the `unsent_work` counts), reduced to
	 * strings, numbers and booleans. Part 3 puts its machine-readable reason here; nothing in it is a credential. */
	data?: Record<string, string | number | boolean>;
}

export type TephraCallResult<T = unknown> = { ok: true; result: T } | { ok: false; error: TephraError };

export type TephraSourceStatus = "online" | "missing" | "offline";

export interface TephraSource {
	name: string;
	path: string;
	status: TephraSourceStatus;
	/** PR-13: set for a GitHub or Google Drive source (part 3). Its `status` here is `online` whatever Tephra says
	 * (the index, `unit.list` and links keep answering in every remote status); the real one is `remote.status`. */
	remote?: RemoteSourceInfo;
}

export type TephraSourcesResult = { ok: true; sources: TephraSource[] } | { ok: false; error: TephraError };

/** Where Tephra writes its token: `$XDG_DATA_HOME/tephra/token`, else `~/.local/share/tephra/token`. An
 * empty or relative `XDG_DATA_HOME` is ignored, as the XDG spec says. */
export function resolveTephraTokenPath(env: { XDG_DATA_HOME?: string | undefined }, home: string): string {
	return joinPath(resolveTephraDataDir(env, home), "token");
}

/** PR-13: Tephra's data dir, the folder the token is read from: `$XDG_DATA_HOME/tephra`, else
 * `~/.local/share/tephra`. A remote source's cache is `<this>/remote/<source>/`. */
export function resolveTephraDataDir(env: { XDG_DATA_HOME?: string | undefined }, home: string): string {
	const xdg = env.XDG_DATA_HOME;
	const base = typeof xdg === "string" && xdg.startsWith("/") ? xdg : joinPath(home, ".local", "share");
	return joinPath(base, "tephra");
}

/** Tephra's token is 64 hex characters; surrounding whitespace (a trailing newline) is not part of it. */
export function parseTephraToken(raw: string): string | null {
	const trimmed = raw.trim();
	return TOKEN_PATTERN.test(trimmed) ? trimmed : null;
}

/** A source name is one path segment under `Sources/`. Tephra's own rules are stricter; this only stops
 * a name from reaching outside that segment (and so from building an exclude entry that covers more). */
export function isUsableSourceName(name: string): boolean {
	return name.length > 0 && name !== "." && name !== ".." && name !== "__proto__" && !/[\\/\u0000-\u001f]/.test(name);
}

/**
 * What Tephra's `source.list` says about one source, in Atlas's words. Tephra itself (read from its code, not
 * assumed) reports `active`, `stale`, `offline` or `permission_denied`; its `offline` is a source whose
 * folder is gone or unplugged, which is Atlas's "missing" (the E5 case), never "Tephra is unreachable" (that
 * is the connection's own `offline` state). `online` and `missing` are also accepted, as an earlier stand-in
 * server sent them. `stale` and `permission_denied` still list from the cache, so they count as online. A
 * value Atlas doesn't know is `offline`: neither shown as missing nor treated as gone.
 */
function mapSourceStatus(raw: unknown): TephraSourceStatus {
	const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
	if (value === "online" || value === "active" || value === "stale" || value === "permission_denied") return "online";
	if (value === "missing" || value === "offline") return "missing";
	return "offline";
}

/** Rows without a usable `name` and `path` are skipped; a repeated name keeps its first row. */
export function parseTephraSources(rows: unknown[]): TephraSource[] {
	const sources: TephraSource[] = [];
	const seen = new Set<string>();
	for (const row of rows) {
		if (typeof row !== "object" || row === null) continue;
		const { name, path, status } = row as Record<string, unknown>;
		if (typeof name !== "string" || typeof path !== "string") continue;
		if (!isUsableSourceName(name) || path.length === 0 || seen.has(name)) continue;
		seen.add(name);
		const remote = parseRemoteSourceRow(row as Record<string, unknown>);
		sources.push(remote ? { name, path, status: "online", remote } : { name, path, status: mapSourceStatus(status) });
	}
	return sources;
}

export interface TephraClientOptions {
	request: TephraRequestFn;
	/** Where to read the token from, looked up each time the file is read. */
	tokenPath?: () => string;
	/** Reads the token file as text (throws if it can't). Defaults to Node's `fs`. */
	readFile?: (path: string) => Promise<string>;
	url?: string;
	/** Opens the push channel (`graph:changed`). Without one, `openPush` reports it isn't available. */
	openSocket?: TephraSocketFn;
	timeoutMs?: number;
	scheduleTimeout?: ScheduleTimeout;
}

type Attempt = { kind: "response"; status: number; text: string } | { kind: "error"; error: TephraError };

const defaultScheduleTimeout: ScheduleTimeout = (ms, onTimeout) => {
	const timer = setTimeout(onTimeout, ms);
	return () => clearTimeout(timer);
};

/**
 * Tephra's JSON-RPC client. The token lives only in this object's memory: it is read from Tephra's own
 * token file, never written to `data.json` or localStorage, and never logged or put in an error message.
 * Tephra rotates the token, so a 401 re-reads the file once and retries once; a second 401 is an error,
 * not a loop. Every request attempt has its own timeout. Nothing here throws: failures come back as
 * `{ ok: false, error }`.
 */
export class TephraClient {
	private token: string | null = null;
	private nextId = 1;
	private readonly url: string;
	private readonly timeoutMs: number;
	private readonly scheduleTimeout: ScheduleTimeout;
	private readonly tokenPath: () => string;
	private readonly readFile: (path: string) => Promise<string>;

	constructor(private readonly options: TephraClientOptions) {
		this.url = options.url ?? TEPHRA_RPC_URL;
		this.timeoutMs = options.timeoutMs ?? TEPHRA_CALL_TIMEOUT_MS;
		this.scheduleTimeout = options.scheduleTimeout ?? defaultScheduleTimeout;
		this.tokenPath = options.tokenPath ?? (() => resolveTephraTokenPath(process.env, os.homedir()));
		this.readFile = options.readFile ?? ((path) => fs.promises.readFile(path, "utf8"));
	}

	/** `options.timeoutMs` replaces the per-attempt timeout for one call: a download (`unit.fetch`) takes longer than
	 * the 5 s a listing gets. */
	async call(method: string, params?: unknown, options?: { timeoutMs?: number }): Promise<TephraCallResult> {
		const timeoutMs = options?.timeoutMs ?? this.timeoutMs;
		let attempt = await this.attempt(method, params, false, timeoutMs);
		if (attempt.kind === "response" && attempt.status === 401) {
			// Tephra rotates its token: read the file again once, and send once more.
			attempt = await this.attempt(method, params, true, timeoutMs);
			if (attempt.kind === "response" && attempt.status === 401) {
				return { ok: false, error: { kind: "unauthorized", message: "Tephra rejected the token", status: 401 } };
			}
		}
		if (attempt.kind === "error") return { ok: false, error: attempt.error };
		return interpretResponse(attempt.status, attempt.text);
	}

	async listSources(): Promise<TephraSourcesResult> {
		const result = await this.call("source.list");
		if (!result.ok) return result;
		if (!Array.isArray(result.result)) {
			return { ok: false, error: { kind: "bad-response", message: "source.list did not return a list" } };
		}
		return { ok: true, sources: parseTephraSources(result.result) };
	}

	/**
	 * Opens the push channel with the same token and the same one-reread-on-401 rule as `call`. The token
	 * goes to the socket as a header and stays out of the result. Nothing throws.
	 */
	async openPush(handlers: TephraPushHandlers): Promise<TephraPushResult> {
		const openSocket = this.options.openSocket;
		if (!openSocket) return { ok: false, error: { kind: "network", message: "Tephra's push channel isn't available here" } };
		for (const reread of [false, true]) {
			const token = await this.getToken(reread);
			if (token === null) {
				return { ok: false, error: { kind: "no-token", message: "Tephra's token file is missing, empty or unreadable" } };
			}
			let result: TephraSocketResult;
			try {
				result = await openSocket({ url: this.url, headers: { Authorization: `Bearer ${token}` }, ...handlers });
			} catch {
				return { ok: false, error: { kind: "network", message: "Tephra is unreachable" } };
			}
			if (result.kind === "open") return { ok: true, handle: result.handle };
			if (result.kind === "error") return { ok: false, error: { kind: "network", message: "Tephra is unreachable" } };
			if (result.status !== 401) return { ok: false, error: { kind: "http", message: `Tephra answered HTTP ${result.status}`, status: result.status } };
			// 401: Tephra rotated its token. Read the file again once, then give up.
		}
		return { ok: false, error: { kind: "unauthorized", message: "Tephra rejected the token", status: 401 } };
	}

	private async attempt(method: string, params: unknown, rereadToken: boolean, timeoutMs: number): Promise<Attempt> {
		const token = await this.getToken(rereadToken);
		if (token === null) {
			return { kind: "error", error: { kind: "no-token", message: "Tephra's token file is missing, empty or unreadable" } };
		}
		const body = JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, ...(params === undefined ? {} : { params }) });
		const request = this.options
			.request({
				url: this.url,
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
				body,
			})
			.then(
				(response): Attempt => ({ kind: "response", status: response.status, text: response.text }),
				(): Attempt => ({ kind: "error", error: { kind: "network", message: "Tephra is unreachable" } })
			);

		let cancel: () => void = () => {};
		const timeout = new Promise<Attempt>((resolve) => {
			cancel = this.scheduleTimeout(timeoutMs, () => resolve({ kind: "error", error: { kind: "timeout", message: "Tephra did not answer in time" } }));
		});
		try {
			return await Promise.race([request, timeout]);
		} finally {
			cancel();
		}
	}

	private async getToken(reread: boolean): Promise<string | null> {
		if (!reread && this.token !== null) return this.token;
		this.token = null;
		try {
			this.token = parseTephraToken(await this.readFile(this.tokenPath()));
		} catch {
			this.token = null; // missing or unreadable: the same answer as an empty file
		}
		return this.token;
	}
}

function interpretResponse(status: number, text: string): TephraCallResult {
	if (status < 200 || status >= 300) {
		return { ok: false, error: { kind: "http", message: `Tephra answered HTTP ${status}`, status } };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return { ok: false, error: { kind: "non-json", message: "Tephra's answer is not valid JSON" } };
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return { ok: false, error: { kind: "bad-response", message: "Tephra's answer is not a JSON-RPC response" } };
	}
	const response = parsed as Record<string, unknown>;
	if (response.error !== undefined && response.error !== null) {
		const err = response.error as Record<string, unknown> | string;
		const detail = typeof err === "string" ? err : typeof err === "object" && typeof err.message === "string" ? err.message : "";
		const code = typeof err === "object" && typeof err.code === "number" ? err.code : undefined;
		const message = detail.length > 0 ? `Tephra error: ${detail.slice(0, MAX_RPC_MESSAGE_LENGTH)}` : "Tephra returned an error";
		const data = typeof err === "object" ? errorData(err.data) : undefined;
		return { ok: false, error: { kind: "rpc", message, ...(code === undefined ? {} : { code }), ...(data === undefined ? {} : { data }) } };
	}
	if (!("result" in response)) {
		return { ok: false, error: { kind: "bad-response", message: "Tephra's answer has no result" } };
	}
	return { ok: true, result: response.result };
}

/** `error.data` reduced to its plain values (strings cut to 500 characters); undefined when there is none. */
function errorData(raw: unknown): Record<string, string | number | boolean> | undefined {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
	const data: Record<string, string | number | boolean> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (typeof value === "string") data[key] = value.slice(0, 500);
		else if (typeof value === "number" || typeof value === "boolean") data[key] = value;
	}
	return Object.keys(data).length > 0 ? data : undefined;
}
