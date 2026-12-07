import type { TephraSource } from "./tephra-client";
import type { RemoteKind } from "./remote-model";
import { sourceLinkPath } from "./sources-path";

/** Where Tephra keeps a remote source's cache: `<data dir>/remote/<source>/`, with a GitHub source's files under
 * `clone/`. This is also what `Sources/<name>` links to. Atlas only reads this path; it never writes there. */
export function remoteCacheRoot(dataDir: string, name: string, kind: RemoteKind): string {
	const base = `${dataDir.replace(/\/+$/, "")}/remote/${name}`;
	return kind === "github" ? `${base}/clone` : base;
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
		const root = remoteCacheRoot(dataDir, source.name, source.remote.kind);
		if (isFolder(root)) out.push({ ...source, path: root });
	}
	return out;
}
