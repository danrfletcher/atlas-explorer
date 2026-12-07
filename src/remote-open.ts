import { failureInWords, fetchUnit, type RemoteCaller, type RemoteFailure } from "./remote-client";
import { remoteUnitId, type RemoteKind } from "./remote-model";
import { vaultPathOfCachedFile } from "./remote-paths";

/** One remote file Atlas is asked to open. `relPath` is Tephra's `rel_path` inside the source. */
export interface RemoteOpenTarget {
	source: string;
	kind: RemoteKind;
	relPath: string;
	/** The file's name, for the notice. */
	name: string;
}

export interface RemoteOpenDeps {
	caller: RemoteCaller;
	/** Tephra is answering right now (the connection's state). When it is not, nothing is fetched. */
	isOnline: () => boolean;
	/** `<data dir>/remote/<name>[/clone]`: where `unit.fetch` puts this source's files. */
	cacheRoot: (target: RemoteOpenTarget) => string;
	/** Whether Obsidian already has the file (a cached or pinned file under `Sources/<name>/`). */
	vaultHasFile: (vaultPath: string) => boolean;
	/** Makes `Sources/<name>` exist for a cache folder that has just been created. Resolves when the link job is done. */
	ensureLinks: () => Promise<void>;
	/** Opens an indexed vault file through Obsidian's normal open path. Resolves false when the open failed. */
	openVaultFile: (vaultPath: string, newTab: boolean) => Promise<boolean>;
	openUrl: (url: string) => void;
	/** A message for Dan; returns a function that hides it (for the "downloading…" notice). */
	notify: (message: string, sticky?: boolean) => () => void;
	/** Waits `ms` (injected so tests use fake timers). */
	sleep: (ms: number) => Promise<void>;
	/** The set of units mid-download changed (rows redraw their "downloading…" label). */
	onDownloadingChange?: () => void;
}

/** After `unit.fetch` answers, Obsidian still has to see the file under the link: wait this long, in steps. */
export const INDEX_WAIT_STEP_MS = 250;
export const INDEX_WAIT_STEPS = 20;

function isGoogleUrl(url: string | null): url is string {
	if (url === null) return false;
	try {
		const parsed = new URL(url);
		return parsed.protocol === "https:" && (parsed.hostname === "google.com" || parsed.hostname.endsWith(".google.com"));
	} catch {
		return false;
	}
}

type FetchShared = { ok: true; path: string } | RemoteFailure;

/**
 * PR-13 (G14): opens a remote file. Online, it calls `unit.fetch` on every open (E5: also for a file already open
 * or already cached, so a file Tephra evicted comes back), shows "downloading…" while it runs, then opens the path
 * Tephra returned, through the vault path of the `Sources/<name>` link. Two opens of one file at once share one
 * fetch and each opens its own tab. A `not_fetchable` refusal of a Google file opens the URL Tephra gave in the
 * browser; any other refusal is a notice. Atlas never writes the file and never starts Tephra (F3, F7).
 */
export class RemoteOpener {
	private readonly inFlight = new Map<string, Promise<FetchShared>>();
	/** Ids Tephra refused as `not_fetchable`: they get no "Keep downloaded". Kept for the session only. */
	readonly unfetchable = new Set<string>();

	constructor(private readonly deps: RemoteOpenDeps) {}

	isDownloading(id: string): boolean {
		return this.inFlight.has(id);
	}

	async open(target: RemoteOpenTarget, newTab: boolean): Promise<void> {
		const id = remoteUnitId(target.source, target.relPath, false);
		const root = this.deps.cacheRoot(target);
		if (!this.deps.isOnline()) {
			// Tephra isn't answering: a file that is already under `Sources/<name>/` still opens, nothing else can.
			const cached = vaultPathOfCachedFile(target.source, root, `${root}/${target.relPath}`);
			if (cached !== null && this.deps.vaultHasFile(cached)) {
				await this.deps.openVaultFile(cached, newTab);
				return;
			}
			this.deps.notify(this.failureText(target, "Tephra isn't running"));
			return;
		}
		let shared = this.inFlight.get(id);
		if (shared === undefined) {
			shared = this.startFetch(target, id);
			this.inFlight.set(id, shared);
			this.deps.onDownloadingChange?.();
		}
		const outcome = await shared;
		if (!outcome.ok) {
			this.afterFailure(target, id, outcome);
			return;
		}
		await this.openFetched(target, root, outcome.path, newTab);
	}

	private async startFetch(target: RemoteOpenTarget, id: string): Promise<FetchShared> {
		const hide = this.deps.notify(`Downloading ${target.name}…`, true);
		try {
			const answer = await fetchUnit(this.deps.caller, id);
			return answer.ok ? { ok: true, path: answer.path } : answer;
		} finally {
			hide();
			this.inFlight.delete(id);
			this.deps.onDownloadingChange?.();
		}
	}

	private afterFailure(target: RemoteOpenTarget, id: string, failure: RemoteFailure): void {
		if (failure.reason === "not_fetchable") {
			this.unfetchable.add(id);
			if (isGoogleUrl(failure.url)) {
				this.deps.openUrl(failure.url);
				return;
			}
			this.deps.notify(`${target.name} can't be downloaded${failure.kind ? ` (it is a ${failure.kind})` : ""}, so Atlas can't open it.`);
			return;
		}
		this.deps.notify(this.failureText(target, failureInWords(failure, target.kind)));
	}

	private failureText(target: RemoteOpenTarget, reason: string): string {
		return `Couldn't download ${target.name} from ${target.source}: ${reason}`;
	}

	private async openFetched(target: RemoteOpenTarget, root: string, absPath: string, newTab: boolean): Promise<void> {
		const vaultPath = vaultPathOfCachedFile(target.source, root, absPath);
		if (vaultPath === null) {
			this.deps.notify(`Downloaded ${target.name}, but it is outside ${target.source}'s cache folder, so Atlas didn't open it.`);
			return;
		}
		if (!this.deps.vaultHasFile(vaultPath)) {
			await this.deps.ensureLinks(); // the first fetch creates the cache folder: Sources/<name> can exist now
			for (let step = 0; step < INDEX_WAIT_STEPS && !this.deps.vaultHasFile(vaultPath); step += 1) await this.deps.sleep(INDEX_WAIT_STEP_MS);
		}
		if (!this.deps.vaultHasFile(vaultPath)) {
			this.deps.notify(`Downloaded ${target.name}, but Obsidian hasn't picked it up yet. Try opening it again.`);
			return;
		}
		await this.deps.openVaultFile(vaultPath, newTab);
	}
}
