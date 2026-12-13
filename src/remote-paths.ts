import type { TephraSource } from "./tephra-client";
import type { RemoteKind } from "./remote-model";
import { sourceLinkPath } from "./sources-path";
import type { PromotedRootLike } from "./source-links";

/** Where Tephra keeps a remote source's cache: `<data dir>/remote/<source>/`, with a GitHub source's files under
 * `clone/`, except a GitHub source that is a folder of a repo (`noCloneSlot`), which has no clone slot and caches
 * directly in `remote/<source>/` like Drive does (Tephra's `content_root`). This is also what `Sources/<name>` links
 * to. Atlas only reads this path; it never writes there. */
export function remoteCacheRoot(dataDir: string, name: string, kind: RemoteKind, noCloneSlot = false): string {
	const base = `${dataDir.replace(/\/+$/, "")}/remote/${name}`;
	return kind === "github" && !noCloneSlot ? `${base}/clone` : base;
}

/**
 * The vault path of a file Tephra fetched: `Sources/<name>/<rest>` when `absPath` is inside the source's cache
 * root, else null (a path Atlas can't place in the vault is never opened). No `..` segment is accepted.
 */
export function vaultPathOfCachedFile(name: string, cacheRoot: string, absPath: string): string | null {
	const prefix = `${cacheRoot.replace(/\/+$/, "")}/`;
	if (!absPath.startsWith(prefix)) return null;
	const rest = absPath.slice(prefix.length);
	if (rest.length === 0 || rest.split("/").some((part) => part === "" || part === "..")) return null;
	return `${sourceLinkPath(name)}/${rest}`;
}

/**
 * The source list as the Sources-folder link code should see it. A remote source's `path` in `source.list` is
 * `github:owner/repo` or `drive:<id>`, never a folder, so it is given its cache folder instead once that folder
 * exists (after the first fetch or pin); until then it has no link and is left out. Local sources pass through
 * untouched. This feeds PR-5's one link code: there is no second symlink path.
 */
export function withRemoteLinkRoots(sources: readonly TephraSource[], dataDir: string, isFolder: (path: string) => boolean): TephraSource[] {
	const out: TephraSource[] = [];
	for (const source of sources) {
		if (!source.remote) {
			out.push(source);
			continue;
		}
		const root = remoteCacheRoot(dataDir, source.name, source.remote.kind, source.remote.noCloneSlot);
		if (isFolder(root)) out.push({ ...source, path: root });
	}
	return out;
}

/**
 * PR-2 (F3): a vault path read against the PROMOTED remote sources. A promoted GitHub repo or Drive folder is shown
 * at its folder inside its parent (`Sources/github/danrfletcher/atlas/…`), but its files are Tephra's own cache of
 * the promoted source (`<data dir>/remote/atlas/clone/…`), not the parent's: so a path inside the root belongs to the
 * promoted source (its own name and kind, the path relative to its root), never to the parent that happens to hold
 * the same prefix. The longest matching root wins, whole path segments only. Null when `path` is in no promoted
 * remote root. `kindOf` answers for a name only while Tephra lists it as a remote source.
 */
export function promotedRemoteTarget(
	path: string,
	promoted: readonly PromotedRootLike[],
	kindOf: (name: string) => RemoteKind | undefined
): { source: string; kind: RemoteKind; relPath: string } | null {
	let best: { source: string; kind: RemoteKind; root: string } | null = null;
	for (const root of promoted) {
		const kind = kindOf(root.name);
		if (kind === undefined || root.vaultPath === "") continue;
		if (path !== root.vaultPath && !path.startsWith(`${root.vaultPath}/`)) continue;
		if (best === null || root.vaultPath.length > best.root.length) best = { source: root.name, kind, root: root.vaultPath };
	}
	if (best === null) return null;
	return { source: best.source, kind: best.kind, relPath: path === best.root ? "" : path.slice(best.root.length + 1) };
}
