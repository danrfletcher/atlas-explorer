import { App, SuggestModal } from "obsidian";
import type { RemoteKind } from "./remote-model";
import type { RemoteCaller } from "./remote-client";
import type { RemoteOpenTarget } from "./remote-open";

export interface RemoteSearchHit {
	target: RemoteOpenTarget;
	title: string;
	/** Where the file lives, for the second line: `github-atlas/docs/Guide.md`. */
	where: string;
	offline: boolean;
}

/**
 * Reads a `unit.search` answer (`{query, scope:"names"}`: an array, each hit `{id, source, title, kind, score, offline}`,
 * best first) into the hits that belong to a GitHub or Drive source. A hit of a local source or the vault, a folder
 * and anything whose id isn't `@<source>:<path>` is left out: those open the way they always did.
 */
export function remoteSearchHits(result: unknown, remoteKinds: ReadonlyMap<string, RemoteKind>): RemoteSearchHit[] {
	const rows = result; // Tephra answers a `names` search with the bare array of hits
	if (!Array.isArray(rows)) return [];
	const hits: RemoteSearchHit[] = [];
	for (const row of rows) {
		if (typeof row !== "object" || row === null) continue;
		const { id, source, title, kind, offline } = row as Record<string, unknown>;
		if (typeof id !== "string" || typeof source !== "string") continue;
		const sourceKind = remoteKinds.get(source);
		const prefix = `@${source}:`;
		if (sourceKind === undefined || !id.startsWith(prefix) || kind === "folder") continue;
		const relPath = id.slice(prefix.length);
		if (relPath === "" || relPath.endsWith("/")) continue;
		const name = relPath.split("/").pop() ?? relPath;
		hits.push({
			target: { source, kind: sourceKind, relPath, name },
			title: typeof title === "string" && title !== "" ? title : name,
			where: `${source}/${relPath}`,
			offline: offline === true,
		});
	}
	return hits;
}

export interface RemoteSwitcherDeps {
	caller: RemoteCaller;
	remoteKinds: () => ReadonlyMap<string, RemoteKind>;
	open: (target: RemoteOpenTarget) => void;
}

/**
 * "Atlas: Open remote file…": a Quick Switcher style picker over `unit.search` for the files of GitHub and Drive
 * sources, including ones that aren't downloaded and so aren't in Obsidian's own switcher. Choosing one opens it
 * through the same `unit.fetch` path as a click in the Inbox: "downloading…", then Obsidian's normal open.
 */
export class RemoteSwitcherModal extends SuggestModal<RemoteSearchHit> {
	constructor(app: App, private readonly deps: RemoteSwitcherDeps) {
		super(app);
		this.setPlaceholder("Open a file of a GitHub or Google Drive source…");
	}

	async getSuggestions(query: string): Promise<RemoteSearchHit[]> {
		const kinds = this.deps.remoteKinds();
		if (kinds.size === 0 || query.trim() === "" || /^[#^]/.test(query.trim())) return [];
		try {
			const answer = await this.deps.caller.call("unit.search", { query: query.trim(), scope: "names", limit: 50 });
			return answer.ok ? remoteSearchHits(answer.result, kinds) : [];
		} catch {
			return [];
		}
	}

	renderSuggestion(hit: RemoteSearchHit, el: HTMLElement): void {
		el.createDiv({ cls: "suggestion-title", text: hit.title });
		el.createDiv({ cls: "suggestion-note", text: hit.where });
	}

	onChooseSuggestion(hit: RemoteSearchHit): void {
		this.deps.open(hit.target);
	}
}
