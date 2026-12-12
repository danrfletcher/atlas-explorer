import { setTooltip } from "obsidian";
import { attachElementTooltip } from "./menu-item-tooltip";
import { remoteHeaderBadges, remoteRowLabel, remoteStatusLine } from "./remote-badges";
import type { RemoteEntry, RemoteKind, RemoteSourceInfo } from "./remote-model";
import type { RemoteServices } from "./remote-services";
import type { InboxSection } from "./inbox-sections";
import * as os from "os";
import { isInSourcesFolder, isSameOrUnder, sourceLinkPath } from "./sources-path";
import { resolveTephraDataDir, type TephraSource } from "./tephra-client";
import { promotedRemoteTarget } from "./remote-paths";
import { getPromotedRoots, type PromotedRootLike } from "./source-links";

/** A vault path (`Sources/<name>/<rest>`) read as a file or folder of a remote source. */
export interface RemotePathTarget {
	source: string;
	kind: RemoteKind;
	/** The path inside the source; `""` for the source's own folder. */
	relPath: string;
}

/** What a row knows of its remote file. `entry` is null when only the path is known (a cached file reached through
 * Module Contents of the vault, say): it still opens through `unit.fetch`. */
export interface RowRemote extends RemotePathTarget {
	entry: RemoteEntry | null;
}

/** The part of the plugin the explorer's remote glue reads. */
export interface ExplorerRemotePlugin {
	tephraConnection: { getSnapshot(): { state: string; sources: TephraSource[] }; getLastSources?: () => TephraSource[] | null } | null;
	remote?: RemoteServices;
	/** `tephraLinks`: source name -> the folder its `Sources/<name>` link points at (read live). */
	settings?: { tephraLinks?: Record<string, string> };
	/** PR-2: the promoted roots (`getPromotedRoots()` by default; a test passes its own). */
	promotedRoots?: () => readonly PromotedRootLike[];
}

/**
 * PR-13: the explorer's side of remote sources (G14). Holds, in memory only (F1), the top-level `unit.list` entries
 * last read for each remote source, so a row can show its state and "Keep downloaded" and an offline pane can keep
 * its rows. The explorer asks it three things: is this vault path a remote source's, what is this row's state, what
 * goes on this header. None of it reaches the disk.
 */
export class ExplorerRemote {
	private readonly entries = new Map<string, Map<string, RemoteEntry>>();

	constructor(private readonly plugin: ExplorerRemotePlugin) {}

	services(): RemoteServices | null {
		return this.plugin?.remote ?? null;
	}

	isOnline(): boolean {
		return this.plugin?.tephraConnection?.getSnapshot().state === "online";
	}

	private sources(): TephraSource[] {
		const connection = this.plugin?.tephraConnection;
		if (connection === null || connection === undefined) return [];
		const snapshot = connection.getSnapshot();
		return snapshot.sources.length > 0 ? snapshot.sources : (connection.getLastSources?.() ?? []);
	}

	remoteInfo(name: string): RemoteSourceInfo | undefined {
		return this.sources().find((source) => source.name === name)?.remote;
	}

	record(source: string, entries: RemoteEntry[]): void {
		this.entries.set(source, new Map(entries.map((entry) => [entry.relPath, entry])));
	}

	forget(source: string): void {
		this.entries.delete(source);
	}

	private promotedRoots(): readonly PromotedRootLike[] {
		return this.plugin?.promotedRoots?.() ?? getPromotedRoots();
	}

	/**
	 * The remote source that owns `path`, with the path inside it; null for anything else. A path inside a PROMOTED
	 * remote source's root (`Sources/github/danrfletcher/atlas/…`) belongs to that promoted source (PR-2, F3): its own
	 * name, kind and cache, with the path relative to its root, whichever source it was promoted out of. Any other
	 * path is `Sources/<name>/…` of a remote source, as before.
	 */
	targetForPath(path: string): RemotePathTarget | null {
		const promoted = promotedRemoteTarget(path, this.promotedRoots(), (name) => this.remoteInfo(name)?.kind);
		if (promoted !== null) return promoted;
		if (!isInSourcesFolder(path)) return null;
		for (const source of this.sources()) {
			if (!source.remote) continue;
			const root = sourceLinkPath(source.name);
			if (path === root) return { source: source.name, kind: source.remote.kind, relPath: "" };
			if (path.startsWith(`${root}/`)) return { source: source.name, kind: source.remote.kind, relPath: path.slice(root.length + 1) };
		}
		return null;
	}

	/**
	 * `path` is `Sources/<name>` or under it, and that source's folder is Tephra's cache (F3). Unlike `targetForPath`
	 * this needs no live answer: with Tephra down since Obsidian started there is no source list, but the
	 * `Sources/<name>` link made last session is recorded in `settings.tephraLinks`, and a link whose target is under
	 * `<data dir>/remote/` is a remote source's cache or clone however the daemon is doing now.
	 */
	isCachePath(path: string): boolean {
		if (this.targetForPath(path) !== null) return true;
		// A promoted remote root has no folder on disk to probe: with no `absRoot` it can only be a remote source's, and
		// the roots are kept while Tephra is down (R5), so this holds then too.
		if (this.promotedRoots().some((root) => root.absRoot === undefined && (path === root.vaultPath || path.startsWith(`${root.vaultPath}/`)))) return true;
		if (!isInSourcesFolder(path)) return false;
		const links = this.plugin?.settings?.tephraLinks;
		if (links === undefined || links === null) return false;
		const remoteDir = `${this.dataDir().replace(/\/+$/, "")}/remote/`;
		for (const [name, target] of Object.entries(links)) {
			if (typeof target !== "string" || !target.startsWith(remoteDir) || target.split("/").includes("..")) continue;
			if (isSameOrUnder(path, sourceLinkPath(name))) return true;
		}
		return false;
	}

	private dataDir(): string {
		return this.services()?.dataDir() ?? resolveTephraDataDir(process.env, os.homedir());
	}

	metaForPath(path: string): RowRemote | null {
		const target = this.targetForPath(path);
		if (target === null) return null;
		return { ...target, entry: this.entries.get(target.source)?.get(target.relPath) ?? null };
	}

	/** Draws the state and "kept downloaded" labels on an Inbox row. Offline there are none: the last state is stale. */
	drawRowLabels(row: HTMLElement, remote: RowRemote): void {
		const entry = remote.entry;
		if (entry === null || !this.isOnline()) return;
		row.dataset.remoteState = entry.isFolder ? "folder" : (entry.state ?? "unknown");
		const downloading = !entry.isFolder && (this.services()?.opener.isDownloading(entry.id) ?? false);
		const label = downloading ? { text: "downloading…", tooltip: null, attention: false } : entry.isFolder ? null : remoteRowLabel(entry.state === "pinned" ? "cached" : entry.state, entry.reason);
		if (entry.pinned) setTooltip(row.createSpan({ cls: "atlas-badge atlas-remote-kept", text: "kept downloaded" }), "Tephra keeps this downloaded");
		if (label === null) return;
		const el = row.createSpan({ cls: `atlas-badge atlas-remote-state${label.attention ? " is-attention" : ""}`, text: label.text });
		if (label.tooltip) setTooltip(el, label.tooltip);
	}

	/** What the row's drawing depends on, for the Inbox's redraw signature: a state change redraws the row. */
	rowKey(remote: RowRemote | null): string | null {
		if (remote === null) return null;
		const entry = remote.entry;
		const downloading = entry !== null && (this.services()?.opener.isDownloading(entry.id) ?? false);
		return entry === null ? "" : `${entry.state}|${entry.pinned}|${entry.reason ?? ""}|${downloading}|${this.isOnline()}`;
	}

	/** Counts and status on a remote source's header; none while Tephra isn't answering. On a narrow sidebar the badge
	 * and the status line may ellipsize (G6), so each carries its full text as a hover/focus tooltip: an Atlas-owned
	 * element (`attachElementTooltip`), which Obsidian's own popover can't close. */
	drawHeader(header: HTMLElement, section: InboxSection): void {
		const info = section.remote;
		if (!info) return;
		const online = this.isOnline() && !section.offline && !section.missing;
		header.dataset.remoteKind = info.kind;
		for (const badge of remoteHeaderBadges(info, online)) {
			const el = header.createSpan({ cls: `atlas-badge atlas-remote-badge is-${badge.key}`, text: badge.text });
			attachElementTooltip(el, badge.text);
		}
		const line = remoteStatusLine(info, online);
		if (line !== null) {
			const el = header.createSpan({ cls: `atlas-section-remote-status is-${info.status ?? "unknown"}`, text: line });
			attachElementTooltip(el, info.statusReason && !line.includes(info.statusReason) ? `${line} (${info.statusReason})` : line);
		}
	}

	headerKey(section: InboxSection): string {
		const info = section.remote;
		if (!info) return "";
		const online = this.isOnline() && !section.offline && !section.missing;
		return JSON.stringify([online, info.status, info.statusReason, info.notPushed, info.behind, info.pendingUpload, info.needsAttention, info.indexDone, info.indexTotal, info.cache]);
	}
}
