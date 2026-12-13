import { isUsableSourceName, type TephraSource } from "./tephra-client";
import type { RemoteKind } from "./remote-model";
import { normalizeRoot, selectTopLevelSources, VAULT_SOURCE_NAME } from "./sources-links";
import { sourceLinkPath } from "./sources-path";

/**
 * PR-12 (G6): where each listed Tephra source sits in the vault's path space.
 *
 * A top-level source is the target of one `Sources/<name>` folder link. A PROMOTED source (a folder made its own
 * source) gets no link of its own: it is a label for a folder inside its parent, at the parent's own path
 * (`Sources/tephra/crates/tephrad`, or `Projects/Atlas` for a vault folder). So its vault path is derived from
 * Tephra's absolute paths: the parent's vault path plus the folder's path relative to the parent's root.
 *
 * Tephra's `source.list` says nothing about "promoted"; Atlas reads it from the roots. Tephra refuses to register
 * a source nested in another, so a root inside another source's root (or the vault's) only ever comes from a
 * promote. Held in memory (F1: never in the views' data); the plugin also keeps the last list in `settings.tephraPromotedRoots` so a start with Tephra down still knows them.
 */
export interface SourceRootInfo {
	name: string;
	/** Tephra's absolute root for the source, trailing slashes dropped. */
	absRoot: string;
	/** The source's root as a vault path: `Sources/<name>` for a top-level source, the parent's folder for a promoted one. */
	vaultPath: string;
	/** The name of the source this one was promoted out of (`notes` for the vault), or null for a top-level source. */
	parent: string | null;
	status: TephraSource["status"];
	/** PR-2 (F3): set for a GitHub or Drive source. Its `absRoot` is then Tephra's opaque `github:owner/repo` /
	 * `drive:<id>` target, never a folder on disk, so nothing resolves it as one (`absolutePathOf` gives null). */
	remote?: RemoteKind;
	/** PR-2 (F3): for a promoted remote source, the folder's path inside its parent source (Tephra's `rel_path`, e.g.
	 * `owner/repo` or `My Drive/Notes/2026`); `vaultPath` is the parent's vault path plus this. */
	folder?: string;
}

/** A promoted source's root: the part the resolver and the Inbox need. */
export interface PromotedRoot {
	name: string;
	vaultPath: string;
	/** Tephra's absolute root for the folder: what a delete under it is probed against (R3-4, E5). Left out for a
	 * remote source: it has no folder on disk to probe, and a delete is never classified against it. */
	absRoot?: string;
}

/**
 * PR-2 (F3): where a PROMOTED remote source was promoted from: the source it left and the folder's path inside it
 * (`owner/repo`, `owner/repo/docs`, `My Drive/Notes/2026`).
 *
 * Tephra's `source.list` row for a remote source carries no parent (read from its `dev` docs and code: only `kind`,
 * `repo`, `path` `github:…`/`drive:…`, counts and `status`), and a promoted repo's `path` is the same
 * `github:owner/repo` a single-repo source has. So Atlas keeps the link itself: it is written when Atlas's own
 * promote succeeds and read here, never sent to Tephra. A source promoted with `tephractl` has no link and shows as a
 * top-level source until Tephra lists a parent. A local promoted folder needs none: its parent is read from the roots.
 */
export interface RemoteParentLink {
	parent: string;
	folder: string;
}

export type RemoteParentLinks = Readonly<Record<string, RemoteParentLink>>;

function isInsideOrSame(path: string, root: string): boolean {
	return root === "/" || path === root || path.startsWith(`${root}/`);
}

/** `path` relative to `root` (both normalized, `path` strictly inside `root`). */
function relativeTo(path: string, root: string): string {
	return root === "/" ? path.slice(1) : path.slice(root.length + 1);
}

/**
 * Every listed source (the vault's `notes` aside) with its vault-path root. Pure. A source that can't be placed
 * is left out: an unusable name, a relative path, a root that holds the vault, or a second source on a root an
 * earlier name already has (the same tie rule as the `Sources/` links).
 *
 * `vaultPath` is the vault's absolute path ('' / null when unknown: a vault folder can't be recognised as
 * promoted then, and only sources nested in another listed source are).
 */
export function computeSourceRoots(sources: readonly TephraSource[], vaultPath: string | null, remoteParents: RemoteParentLinks = {}): SourceRootInfo[] {
	const vaultRoot = vaultPath === null || vaultPath === "" ? null : normalizeRoot(vaultPath);
	// A GitHub or Drive source's `path` is `github:…`/`drive:…`, not a folder: it takes no part in the disk-root passes
	// below and is placed on its own (`placeRemoteRoots`).
	const remoteSources = sources.filter((s) => s.remote !== undefined);
	sources = sources.filter((s) => s.remote === undefined);
	const top = selectTopLevelSources([...sources], vaultRoot);
	const result: SourceRootInfo[] = [];
	const byName = new Map<string, SourceRootInfo>();
	const statusOf = new Map(sources.map((s) => [s.name, s.status] as const));
	for (const linked of top.linked) {
		const info: SourceRootInfo = { name: linked.name, absRoot: linked.root, vaultPath: sourceLinkPath(linked.name), parent: null, status: statusOf.get(linked.name) ?? "offline" };
		result.push(info);
		byName.set(info.name, info);
	}

	// The rest, shallowest root first so a parent is placed before its child. A same-root twin of a placed source
	// (or a source the top-level pass skipped for a reason other than nesting) never gets an entry.
	const placed = new Set(top.linked.map((s) => s.name));
	const skipped = new Set(top.skipped.map((s) => s.name));
	const placedRoots = new Set(top.linked.map((s) => s.root));
	const candidates = [...sources]
		.filter((s) => s.name !== VAULT_SOURCE_NAME && !placed.has(s.name) && !skipped.has(s.name) && isUsableSourceName(s.name))
		.map((s) => ({ source: s, root: normalizeRoot(s.path) }))
		.filter((c): c is { source: TephraSource; root: string } => c.root !== null)
		.filter((c) => !placedRoots.has(c.root))
		.sort((a, b) => a.root.split("/").length - b.root.split("/").length || (a.source.name < b.source.name ? -1 : a.source.name > b.source.name ? 1 : 0));
	const notes = sources.find((s) => s.name === VAULT_SOURCE_NAME);
	const vaultRoots = [notes ? normalizeRoot(notes.path) : null, vaultRoot].filter((root): root is string => root !== null);
	const takenRoots = new Set(placedRoots);
	for (const { source, root } of candidates) {
		if (takenRoots.has(root)) continue; // a same-root twin: the first name keeps it
		// The longest root that holds this one, among the placed sources and the vault.
		let parent: SourceRootInfo | null = null;
		for (const other of byName.values()) {
			if (other.absRoot !== root && isInsideOrSame(root, other.absRoot) && (parent === null || other.absRoot.length > parent.absRoot.length)) parent = other;
		}
		const vaultHolder = vaultRoots.filter((v) => v !== root && isInsideOrSame(root, v)).sort((a, b) => b.length - a.length)[0] ?? null;
		let info: SourceRootInfo | null = null;
		if (parent !== null && (vaultHolder === null || parent.absRoot.length >= vaultHolder.length)) {
			info = { name: source.name, absRoot: root, vaultPath: `${parent.vaultPath}/${relativeTo(root, parent.absRoot)}`, parent: parent.name, status: source.status };
		} else if (vaultHolder !== null) {
			info = { name: source.name, absRoot: root, vaultPath: relativeTo(root, vaultHolder), parent: VAULT_SOURCE_NAME, status: source.status };
		}
		if (info === null) continue; // nested in something Atlas couldn't place: no vault path to give it
		takenRoots.add(root);
		byName.set(info.name, info);
		result.push(info);
	}
	result.push(...placeRemoteRoots(remoteSources, remoteParents));
	return result.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** A folder path Tephra could have named inside a source: relative, no empty, `.` or `..` segment, no control
 * character or backslash. A stored link with anything else is ignored (its source is then top-level). */
function usableFolder(folder: string): string | null {
	const trimmed = folder.replace(/\/+$/, "");
	if (trimmed === "" || trimmed.startsWith("/") || trimmed.includes("\\") || /[\u0000-\u001f]/.test(trimmed)) return null;
	return trimmed.split("/").some((segment) => segment === "" || segment === "." || segment === "..") ? null : trimmed;
}

/**
 * PR-2 (F3): the vault-path roots of the GitHub and Drive sources. A top-level one sits at `Sources/<name>`, like any
 * linked source. A promoted one (it has a link in `links` whose parent is a listed remote source) sits at its folder
 * inside the parent, `<parent's vault path>/<folder>`, exactly as a promoted local folder does, so the one rule "own
 * source = longest matching root" covers both and a promoted remote folder is hidden in its parent. Pure, and
 * independent of the order of `sources` and of the keys of `links`:
 * - a link naming a source that isn't listed (the parent was removed: Tephra makes its children top-level), itself,
 *   or an unusable folder is ignored; in a loop of links the alphabetically first source in it is the top;
 * - the parent is the longest placed root that holds the folder, so a source promoted out of a promoted source is
 *   nested in it whichever of the two names the link;
 * - two sources that would sit on one path: the first by name keeps it.
 */
function placeRemoteRoots(remoteSources: readonly TephraSource[], links: RemoteParentLinks): SourceRootInfo[] {
	const listed = new Map<string, TephraSource>();
	for (const source of remoteSources) {
		if (source.name !== VAULT_SOURCE_NAME && isUsableSourceName(source.name) && !listed.has(source.name)) listed.set(source.name, source);
	}
	const names = [...listed.keys()].sort();
	const wantedLinks = new Map<string, { parent: string; folder: string }>();
	const cut = new Set<string>(); // a link cut to break a loop: the loop's alphabetically first member is a top-level source
	const link = { get: (name: string) => (cut.has(name) ? undefined : wantedLinks.get(name)), has: (name: string) => !cut.has(name) && wantedLinks.has(name) };
	for (const name of names) {
		const entry = Object.prototype.hasOwnProperty.call(links, name) ? links[name] : undefined;
		if (entry === undefined || entry === null || typeof entry.parent !== "string" || typeof entry.folder !== "string") continue;
		const folder = usableFolder(entry.folder);
		if (folder !== null && entry.parent !== name && listed.has(entry.parent)) wantedLinks.set(name, { parent: entry.parent, folder });
	}
	for (const name of names) {
		// Walk up the links; a loop is cut at its alphabetically first member.
		const walked: string[] = [];
		let at: string | undefined = name;
		while (at !== undefined && !walked.includes(at)) {
			walked.push(at);
			at = link.get(at)?.parent;
		}
		if (at !== undefined) cut.add(walked.slice(walked.indexOf(at)).sort()[0]);
	}
	const vaultPathOf = (name: string): string => {
		const entry = link.get(name);
		return entry === undefined ? sourceLinkPath(name) : `${vaultPathOf(entry.parent)}/${entry.folder}`;
	};
	const wanted = names
		.map((name) => ({ name, path: vaultPathOf(name), promoted: link.has(name) }))
		.sort((a, b) => a.path.split("/").length - b.path.split("/").length || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	const placed: SourceRootInfo[] = [];
	for (const { name, path, promoted } of wanted) {
		if (placed.some((root) => root.vaultPath === path)) continue;
		const source = listed.get(name) as TephraSource;
		const base: SourceRootInfo = { name, absRoot: source.path, vaultPath: path, parent: null, status: source.status, remote: (source.remote as { kind: RemoteKind }).kind };
		let holder: SourceRootInfo | null = null;
		if (promoted) {
			for (const root of placed) {
				if (root.remote !== undefined && path.startsWith(`${root.vaultPath}/`) && (holder === null || root.vaultPath.length > holder.vaultPath.length)) holder = root;
			}
		}
		placed.push(holder === null ? base : { ...base, parent: holder.name, folder: path.slice(holder.vaultPath.length + 1) });
	}
	return placed;
}

/** The promoted sources among `roots`, in the shape the resolver takes. */
export function promotedRootsOf(roots: readonly SourceRootInfo[]): PromotedRoot[] {
	return roots.filter((r) => r.parent !== null).map((r) => (r.remote === undefined ? { name: r.name, vaultPath: r.vaultPath, absRoot: r.absRoot } : { name: r.name, vaultPath: r.vaultPath }));
}

/**
 * The deepest root (a source, promoted or top-level) holding `path` — the "own source = longest matching root"
 * rule — or null when no listed source does (the vault). Whole path segments only: `crates/tephrad2` is not
 * inside `crates/tephrad`.
 */
export function owningRoot(path: string, roots: readonly SourceRootInfo[]): SourceRootInfo | null {
	let best: SourceRootInfo | null = null;
	for (const root of roots) {
		if (path !== root.vaultPath && !path.startsWith(`${root.vaultPath}/`)) continue;
		if (best === null || root.vaultPath.length > best.vaultPath.length) best = root;
	}
	return best;
}

/** The vault path of a path inside a promoted-or-not source, as the folder's absolute path on disk: the owning
 * source's absolute root plus the rest. Null when no listed source owns `path`, or `path` is the vault's own. */
export function absolutePathOf(path: string, roots: readonly SourceRootInfo[]): string | null {
	const owner = owningRoot(path, roots);
	if (owner === null || owner.remote !== undefined) return null; // a remote source has no folder on disk
	if (path === owner.vaultPath) return owner.absRoot;
	return `${owner.absRoot === "/" ? "" : owner.absRoot}/${path.slice(owner.vaultPath.length + 1)}`;
}

/** Whether `a` is the folder `b` or inside it, by whole segments. */
export function isInsideFolder(a: string, b: string): boolean {
	return a === b || a.startsWith(`${b}/`);
}

/** The promoted roots among `roots` whose folder is exactly `path`'s own top: used to hide a promoted folder in
 * its parent. True when `path` is a promoted source's root. */
export function isPromotedRootPath(path: string, roots: readonly SourceRootInfo[]): SourceRootInfo | null {
	return roots.find((r) => r.parent !== null && r.vaultPath === path) ?? null;
}
