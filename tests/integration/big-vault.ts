import { TFolder } from "obsidian";
import type { App } from "obsidian";

/** PR-8: the generated vault of the Disk row-cap tests, built in code and never committed as files. Not a `*.test.ts`
 * file, so vitest's include glob skips it.
 *
 *   Big/                       1,200 files, and these folders
 *     Wide/                    699 files + the folder Deep = exactly 700 children
 *       Deep/                  3 files
 *     Exact500/                exactly 500 files
 *     Plus501/                 501 files
 *     _archive/                97 files, a leading-underscore name that must sort and cap like any other
 *     .git/                    a dot-folder (E4): Disk never lists it
 *
 * 1,200 + 699 + 3 + 500 + 501 + 97 = 3,000 files, as in `folder-source-filters-perf.test.ts`. The top folder lists
 * 1,204 rows (1,200 files and 4 folders, not `.git`). */

export const BIG = "Big";
export const WIDE = `${BIG}/Wide`;
export const DEEP = `${WIDE}/Deep`;
export const EXACT = `${BIG}/Exact500`;
export const PLUS = `${BIG}/Plus501`;
export const ARCHIVE = `${BIG}/_archive`;
export const DOT = `${BIG}/.git`;

export const BIG_TOP_ROWS = 1204;

const numbered = (dir: string, prefix: string, count: number, width = 4): string[] =>
	Array.from({ length: count }, (_, i) => `${dir}/${prefix}-${String(i + 1).padStart(width, "0")}.md`);

export interface BigVault {
	files: string[];
	folders: string[];
}

export function bigVault(): BigVault {
	const files = [
		...numbered(BIG, "file", 1200),
		...numbered(WIDE, "w", 699),
		...numbered(DEEP, "d", 3),
		...numbered(EXACT, "e", 500),
		...numbered(PLUS, "p", 501),
		...numbered(ARCHIVE, "a", 97),
		`${DOT}/config.md`,
	];
	return { files, folders: [BIG, WIDE, DEEP, EXACT, PLUS, ARCHIVE, DOT] };
}

/** Counts every read of a folder's `children` (the vault's one listing path, which `getAbstractFileByPath` leads
 * to), keyed by the folder's path. Installed on every folder already in the vault. `reads` is a plain list the test
 * clears between steps. */
export function spyOnFolderListings(app: App): { reads: string[]; clear: () => void; readsOf: (path: string) => number } {
	const reads: string[] = [];
	for (const entry of app.vault.getAllLoadedFiles()) {
		if (!(entry instanceof TFolder)) continue;
		let held = entry.children;
		Object.defineProperty(entry, "children", {
			configurable: true,
			get: () => {
				reads.push(entry.path);
				return held;
			},
			set: (next) => {
				held = next;
			},
		});
	}
	return { reads, clear: () => void reads.splice(0, reads.length), readsOf: (path) => reads.filter((p) => p === path).length };
}
