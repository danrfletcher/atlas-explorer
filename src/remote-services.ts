import { KeepDownloaded } from "./remote-keep";
import { RemoteOpener, type RemoteOpenTarget } from "./remote-open";
import { remoteCacheRoot } from "./remote-paths";
import type { RemoteCaller } from "./remote-client";
import type { TephraCallResult } from "./tephra-client";

export interface RemoteServicesDeps {
	/** The live connection, or null while the Tephra toggle is off. */
	getConnection: () => (RemoteCaller & { getSnapshot(): { state: string } }) | null;
	/** Tephra's data dir (`$XDG_DATA_HOME/tephra`, else `~/.local/share/tephra`). */
	dataDir: () => string;
	/** Whether Tephra lists this source as a folder of a repo (no `clone/` slot): its cache is `remote/<name>/` itself. */
	noCloneSlot: (source: string) => boolean;
	vaultHasFile: (vaultPath: string) => boolean;
	ensureLinks: () => Promise<void>;
	openVaultFile: (vaultPath: string, newTab: boolean) => Promise<boolean>;
	openUrl: (url: string) => void;
	notify: (message: string, sticky?: boolean) => () => void;
	confirm: (message: string, confirmLabel: string) => Promise<boolean>;
	sleep: (ms: number) => Promise<void>;
	/** Re-reads the lists and redraws every open Atlas pane. */
	refresh: () => void;
}

/**
 * PR-13 (G14, G15): everything the explorer, the settings tab and the commands share for remote sources, built once
 * by `main.ts`. It owns the opener (one fetch per file at a time, the "downloading…" notice) and "Keep
 * downloaded". Nothing here writes a file or runs git: it asks Tephra and reads what it answers (F3, F4).
 */
export class RemoteServices {
	readonly opener: RemoteOpener;
	readonly keep: KeepDownloaded;
	readonly caller: RemoteCaller;

	constructor(private readonly deps: RemoteServicesDeps) {
		this.caller = {
			call: (method, params, options): Promise<TephraCallResult> => {
				const connection = deps.getConnection();
				if (connection === null) return Promise.resolve({ ok: false, error: { kind: "network", message: "Tephra is not connected" } });
				return connection.call(method, params, options);
			},
		};
		this.opener = new RemoteOpener({
			caller: this.caller,
			isOnline: () => this.isOnline(),
			cacheRoot: (target) => this.cacheRoot(target.source, target.kind),
			vaultHasFile: deps.vaultHasFile,
			ensureLinks: deps.ensureLinks,
			openVaultFile: deps.openVaultFile,
			openUrl: deps.openUrl,
			notify: deps.notify,
			sleep: deps.sleep,
			onDownloadingChange: () => deps.refresh(),
		});
		this.keep = new KeepDownloaded({
			caller: this.caller,
			confirm: deps.confirm,
			notify: (message) => void deps.notify(message),
			onChanged: () => deps.refresh(),
			markUnfetchable: (id) => void this.opener.unfetchable.add(id),
		});
	}

	isOnline(): boolean {
		return this.deps.getConnection()?.getSnapshot().state === "online";
	}

	/** Tephra's data dir; a remote source's cache is `<this>/remote/<source>/`. */
	dataDir(): string {
		return this.deps.dataDir();
	}

	cacheRoot(source: string, kind: RemoteOpenTarget["kind"]): string {
		return remoteCacheRoot(this.deps.dataDir(), source, kind, this.deps.noCloneSlot(source));
	}

	refresh(): void {
		this.deps.refresh();
	}
}
