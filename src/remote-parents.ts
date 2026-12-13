import type { RemoteParentLink, RemoteParentLinks } from "./source-roots";

/**
 * PR-2 (F3): edits of the record of where promoted remote sources came from (`settings.tephraRemoteParents`, read by
 * `computeSourceRoots`). Pure: each returns a new object and never changes its input; `null` means no change.
 */

/** `name` was promoted out of `link.parent`, from `link.folder`. */
export function withRemoteParent(links: RemoteParentLinks, name: string, link: RemoteParentLink): Record<string, RemoteParentLink> {
	return { ...links, [name]: { parent: link.parent, folder: link.folder } };
}

/**
 * `name` was returned to its parent (`source.unpromote`): its link goes. A source that was promoted out of `name`
 * stays promoted and becomes a child of `name`'s parent (Tephra's rule), so its link moves up one level: the folder
 * is now `<name's folder>/<its folder>` in `name`'s parent. Null when `name` has no link.
 */
export function withoutRemoteParent(links: RemoteParentLinks, name: string): Record<string, RemoteParentLink> | null {
	const own = Object.prototype.hasOwnProperty.call(links, name) ? links[name] : undefined;
	if (own === undefined) return null;
	const next: Record<string, RemoteParentLink> = {};
	for (const [child, link] of Object.entries(links)) {
		if (child === name) continue;
		next[child] = link.parent === name ? { parent: own.parent, folder: `${own.folder}/${link.folder}` } : link;
	}
	return next;
}

/**
 * Drops the links of sources Tephra no longer lists, and of sources whose parent it no longer lists (Tephra makes
 * those top-level). Only for a real answer: the caller must not prune against an offline, empty or not-yet-checked
 * list. Null when nothing is dropped.
 */
export function prunedRemoteParents(links: RemoteParentLinks, listedNames: readonly string[]): Record<string, RemoteParentLink> | null {
	const listed = new Set(listedNames);
	const next: Record<string, RemoteParentLink> = {};
	let dropped = false;
	for (const [name, link] of Object.entries(links)) {
		if (listed.has(name) && listed.has(link.parent)) next[name] = link;
		else dropped = true;
	}
	return dropped ? next : null;
}
