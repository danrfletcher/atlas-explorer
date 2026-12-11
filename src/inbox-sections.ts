import { TEPHRA_VAULT_SOURCE_NAME } from "./settings";
import { isUsableSourceName, type TephraSource } from "./tephra-client";
import { getPromotedRoots, vaultRootOfSource, type PromotedRootLike } from "./source-links";
import { isInSourcesFolder, isSameOrUnder, sourceLinkPath, SOURCES_FOLDER } from "./sources-path";
import { parseRemoteEntry, type RemoteEntry, type RemoteSourceInfo } from "./remote-model";
import { Unit, unitRefKey, unitToRef } from "./types";

/** The vault's group of units in the Inbox. With Tephra on it is one root source row among the others (its fold key is
 * `notes`, its label the vault's name); with Tephra off it is the Inbox's whole flat list. */
export const VAULT_SECTION_KEY = "inbox";

export interface InboxSection {
	/** `inbox` for the vault section, `source:<name>` for a Tephra source. Stable across renders. */
	key: string;
	kind: "vault" | "source";
	/** The Tephra source name; `null` for the vault section. */
	name: string | null;
	/** What the source's root row says: the vault's name for the vault, `source.name` for a Tephra source. */
	displayName: string;
	/** What the persisted fold state (`expandedInboxSources`) is keyed by: `notes` for the vault (Tephra's own name for
	 * it, never the vault's display name, which can change), `source.name` for a Tephra source. */
	foldKey: string;
	/** Tephra reports the source's folder gone (E5). The header says so and the section has no rows. */
	missing: boolean;
	/** PR-9 (G13/E1): Tephra isn't answering, so this source's list is the last one held in memory. The header says
	 * "(Tephra offline)" and the rows stay. Never set on the vault section, and never together with `missing`. */
	offline: boolean;
	/** PR-13: set for a GitHub or Google Drive source (its counts, status and cache flag as `source.list` last gave them). */
	remote?: RemoteSourceInfo;
	units: Unit[];
}

export function sourceSectionKey(name: string): string {
	return `source:${name}`;
}

export interface GroupInboxSectionsInput {
	/** The Tephra toggle is on and this isn't mobile. Off gives exactly one vault section holding every unit. */
	enabled: boolean;
	/** What the last `source.list` returned; while Tephra is offline, the last list it returned (or the names Atlas
	 * already linked under `Sources/`), with `offline` set. */
	sources: TephraSource[];
	/** PR-9 (G13/E1): Tephra isn't answering. Every source section is then `offline` (never `missing`: a folder
	 * can't be told gone without asking Tephra) and keeps the units it is given. Ignored while `enabled` is false. */
	offline?: boolean;
	/** What the vault's root row is called: `app.vault.getName()`. Defaults to `notes`, Tephra's name for the vault. */
	vaultDisplayName?: string;
	/** Every unit the explorer knows: the vault's (index) plus what `unit.list` returned for each source. */
	units: Unit[];
	/** PR-12 (G6): the promoted sources' roots (a folder made its own source). Defaults to the roots the plugin
	 * last read from Tephra's source list. */
	promoted?: readonly PromotedRootLike[];
}

/** Case-insensitive A–Z, with the raw names breaking a tie so the order never depends on input order. */
function compareSourceNames(a: string, b: string): number {
	const lower = a.toLowerCase().localeCompare(b.toLowerCase());
	return lower !== 0 ? lower : a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Which listed source owns `path`, or null. The longest source root wins and the match is on whole path segments,
 * so `Sources/whoopx/a.md` belongs to `whoopx`, never to `whoop` (the same exact-prefix rule as R3-4). A root is
 * `Sources/<name>` for a top-level source and the folder itself for a promoted one (G6), so
 * `Sources/tephra/crates/tephrad/x.rs` belongs to `tephrad` and `Sources/tephra/crates/tephrad2/x.rs` to `tephra`.
 * A path in no listed source's root (the vault's own, or an unlisted `Sources/<name>`) is null.
 */
export function owningSourceName(path: string, sourceNames: readonly string[], promoted: readonly PromotedRootLike[] = getPromotedRoots()): string | null {
	let best: { name: string; length: number } | null = null;
	for (const root of promoted) {
		if (!sourceNames.includes(root.name) || !isSameOrUnder(path, root.vaultPath)) continue;
		if (best === null || root.vaultPath.length > best.length) best = { name: root.name, length: root.vaultPath.length };
	}
	if (isInSourcesFolder(path) && path !== SOURCES_FOLDER) {
		for (const name of sourceNames) {
			if (promoted.some((root) => root.name === name)) continue; // a promoted source has no `Sources/<name>` of its own
			const root = sourceLinkPath(name);
			if (!isSameOrUnder(path, root)) continue;
			if (best === null || root.length > best.length || (root.length === best.length && name.length > best.name.length)) best = { name, length: root.length };
		}
	}
	return best === null ? null : best.name;
}

/**
 * The Inbox's groups of units, in the order their root rows show (G1, G3). Pure: it reads nothing from the vault,
 * Tephra or the DOM.
 *
 * Off: one vault section with every unit (a real user folder called `Sources` is an ordinary module then).
 * On: one section per root source row, the vault (labelled `vaultDisplayName`, holding every unit not under
 * `Sources/`) and every Tephra source (holding the units under its own `Sources/<name>/…`), sorted A–Z by label,
 * case-insensitive, raw labels breaking a tie, and the vault first when a source has exactly the vault's label.
 * The order never depends on the Inbox sort mode. The source Tephra calls `notes` (any case) is the vault itself and
 * gets no section of its own. A source whose folder is gone is `missing` and holds no rows; its data (placed refs,
 * added items) is untouched elsewhere. A unit under `Sources/` that no listed source owns appears in no section.
 * With `offline` every source section is `offline` instead (rows kept, no `missing`: PR-9). A unit whose ref is seen
 * twice keeps its first occurrence, so the caller puts the `unit.list` units ahead of the index's.
 */
export function groupInboxSections(input: GroupInboxSectionsInput): InboxSection[] {
	const seen = new Set<string>();
	const promoted = input.promoted ?? getPromotedRoots();
	const vaultDisplayName = input.vaultDisplayName ?? TEPHRA_VAULT_SOURCE_NAME;
	const units = input.units.filter((unit) => {
		// A promoted folder is the root of its own source: hidden in its parent's section, and not a row of its own
		// either (its section's rows are what is inside it).
		if (input.enabled && promoted.some((root) => root.vaultPath === unit.path && unit.type !== "promoted-block")) return false;
		const key = unitRefKey(unitToRef(unit)); // by ref, never by bare path: a promoted block shares its file's path
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	const vaultSection = (vaultUnits: Unit[]): InboxSection => ({
		key: VAULT_SECTION_KEY,
		kind: "vault",
		name: null,
		displayName: vaultDisplayName,
		foldKey: TEPHRA_VAULT_SOURCE_NAME,
		missing: false,
		offline: false,
		units: vaultUnits,
	});
	if (!input.enabled) return [vaultSection(units)];

	const seenNames = new Set<string>();
	const sources = input.sources.filter((source) => {
		// `notes` is the vault, whatever its case (the same comparison `link-suggest` and `source-actions` make).
		if (source.name.toLowerCase() === TEPHRA_VAULT_SOURCE_NAME || !isUsableSourceName(source.name) || seenNames.has(source.name)) return false;
		seenNames.add(source.name);
		return true;
	});
	const names = sources.map((source) => source.name);

	const sections: InboxSection[] = [
		vaultSection(units.filter((unit) => !isInSourcesFolder(unit.path) && !promoted.some((root) => isSameOrUnder(unit.path, root.vaultPath)))),
		...sources.map(
			(source): InboxSection => ({
				key: sourceSectionKey(source.name),
				kind: "source",
				name: source.name,
				displayName: source.name,
				foldKey: source.name,
				missing: input.offline !== true && source.status === "missing",
				offline: input.offline === true,
				...(source.remote ? { remote: source.remote } : {}),
				units: [],
			})
		),
	];
	const byName = new Map(sections.filter((s) => s.name !== null).map((s) => [s.name as string, s]));
	for (const unit of units) {
		const owner = owningSourceName(unit.path, names, promoted);
		const section = owner === null ? undefined : byName.get(owner);
		if (section && !section.missing) section.units.push(unit);
	}
	// The vault sits first before the sort, and the sort is stable, so an exact label tie leaves the vault ahead.
	return sections.sort((a, b) => compareSourceNames(a.displayName, b.displayName));
}

/**
 * `expandedInboxSources` as read from `data.json`: the fold keys (`notes` or a source name) of the root source rows
 * that are unfolded. A missing, null or non-array value is none; anything in the array that is not a non-empty string
 * is dropped, and a repeat keeps its first place. Never throws.
 */
export function sanitizeExpandedInboxSources(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const keys: string[] = [];
	for (const entry of value) if (typeof entry === "string" && entry !== "" && !keys.includes(entry)) keys.push(entry);
	return keys;
}

/**
 * The fold keys still worth keeping after Tephra's source list answered (G4): the vault's `notes` and every listed
 * source. Returns null when nothing is to be dropped, and always null unless Tephra is online and the answer is a real
 * one (`checked`): offline, the list is the last one remembered (or only the names Atlas linked), and before the first
 * check it is empty, so pruning against either would wipe fold state that is still valid.
 */
export function pruneExpandedInboxSources(expanded: readonly string[], listedNames: readonly string[], state: { online: boolean; checked: boolean }): string[] | null {
	if (!state.online || !state.checked) return null;
	const kept = expanded.filter((key) => key === TEPHRA_VAULT_SOURCE_NAME || listedNames.includes(key));
	return kept.length === expanded.length ? null : kept;
}

/** One top-level entry of a source, as `unit.list` returns it (only the fields Atlas reads). */
export interface TephraListedEntry {
	name: string;
	kind: "folder" | "file";
}

export interface ParsedUnitList {
	/** Tephra answered from its cache because the source's folder is gone: the same as `missing` (E5). */
	offline: boolean;
	entries: TephraListedEntry[];
	/** PR-13: the same top-level entries with what `unit.list` says of a remote file (state, `pinned`, `reason`);
	 * empty unless the caller named the source as remote. */
	remoteEntries?: RemoteEntry[];
}

/** A top-level name that may become a row: one path segment, no control characters, and not a dotfile. Tephra
 * never sends `.git`, ignored paths or dotfiles; this is the belt for a daemon that did. */
export function isListableTopLevelName(name: string): boolean {
	return isUsableSourceName(name) && !name.startsWith(".");
}

/**
 * Reads a `unit.list` result (`{ source, folder, offline, entries: [{ name, rel_path, kind, … }] }`) for the
 * source root. Returns null when the result is not that shape. An entry is kept only when it is a top-level
 * one (`rel_path === name`) with a listable name; repeats keep the first. `kind: "folder"` is a folder, anything
 * else a file. The list is read for one render and not kept (F1).
 */
export function parseUnitList(result: unknown, remoteSource?: string): ParsedUnitList | null {
	if (typeof result !== "object" || result === null || Array.isArray(result)) return null;
	const { entries, offline } = result as Record<string, unknown>;
	if (!Array.isArray(entries)) return null;
	const seen = new Set<string>();
	const parsed: TephraListedEntry[] = [];
	const remoteEntries: RemoteEntry[] = [];
	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null) continue;
		const { name, rel_path: relPath, kind } = entry as Record<string, unknown>;
		if (typeof name !== "string" || typeof relPath !== "string" || relPath !== name) continue;
		if (!isListableTopLevelName(name) || seen.has(name)) continue;
		seen.add(name);
		parsed.push({ name, kind: kind === "folder" ? "folder" : "file" });
		const remote = remoteSource === undefined ? null : parseRemoteEntry(remoteSource, entry);
		if (remote !== null) remoteEntries.push(remote);
	}
	return remoteSource === undefined ? { offline: offline === true, entries: parsed } : { offline: offline === true, entries: parsed, remoteEntries };
}

/** Top-level entries of source `name` as units keyed by their vault path `<root>/<entry>` (`Sources/<name>/<entry>`, or the promoted folder's own path): folders
 * are modules (`folder-unit`), files are `root-file`s. */
export function sourceUnitsFromEntries(name: string, entries: TephraListedEntry[], root: string = vaultRootOfSource(name)): Unit[] {
	return entries.map(
		(entry): Unit => ({ type: entry.kind === "folder" ? "folder-unit" : "root-file", path: `${root}/${entry.name}` })
	);
}
