/**
 * The row cap of a lazily unfolded folder listing (PR-8 of "Hierarchies per item", G17): at most 500 rows are drawn,
 * then one "N more. Show 500 more" row. Pure and ignorant of hierarchy types, so Disk uses it now and a user-made
 * Folder hierarchy (PR-12) can use it later with its own reveal keys.
 *
 * The order of work, which the callers rely on:
 *   1. rows hidden by the Hide list are removed (unless Show hidden is on), so they never take a slot and are never
 *      part of N;
 *   2. the whole remaining listing is sorted with the folder's own sort (stable: equal keys keep their input order);
 *   3. only then is it cut, so a different sort shows a different first 500.
 *
 * The "N more" row is not a unit: it has no node, no status, no drag and is never stored. What is stored, for the
 * session only, is how many rows each folder has been allowed to draw (`RevealStore`).
 */

/** Rows a folder draws before its "N more" row, and rows each click on that row adds. No setting changes it. */
export const ROW_CAP = 500;
export const REVEAL_STEP = 500;

export interface CapOptions<T> {
	/** Rows this folder may draw now (`ROW_CAP` by default; grows by `REVEAL_STEP` per reveal). */
	limit?: number;
	/** The folder's sort, applied to the whole listing before the cut. Absent: keep the input order. */
	compare?: (a: T, b: T) => number;
	/** The Hide list's answer for one row. */
	isHidden?: (row: T) => boolean;
	/** True keeps hidden rows in (and counts them); false drops them before counting. */
	showHidden?: boolean;
}

export interface CappedRows<T> {
	/** The rows to draw, in order, at most `limit` of them. */
	shown: T[];
	/** Rows after the cut, not yet drawn (the N of "N more"). Never negative. */
	more: number;
	/** The limit that was applied (what a click on the "N more" row builds on). */
	limit: number;
	/** Hidden rows removed before counting (0 when `showHidden` is on). */
	hiddenOut: number;
}

/** A usable limit: a whole number of at least 0, else the default cap. */
export function normalizeLimit(limit: number | undefined): number {
	return limit === undefined || !Number.isFinite(limit) ? ROW_CAP : Math.max(0, Math.floor(limit));
}

export function capRows<T>(rows: readonly T[], opts: CapOptions<T> = {}): CappedRows<T> {
	const limit = normalizeLimit(opts.limit);
	let kept = [...rows];
	let hiddenOut = 0;
	if (opts.isHidden && !opts.showHidden) {
		const isHidden = opts.isHidden;
		const visible = kept.filter((row) => !isHidden(row));
		hiddenOut = kept.length - visible.length;
		kept = visible;
	}
	// `Array.prototype.sort` is stable, so rows with equal keys keep the order they arrived in.
	if (opts.compare) kept.sort(opts.compare);
	return { shown: kept.slice(0, limit), more: Math.max(0, kept.length - limit), limit, hiddenOut };
}

/** The limit after one click on the "N more" row, built on the limit the clicked row was DRAWN with, so a double
 * click (both clicks on the same drawn row) reveals one step, not two. */
export function nextLimit(drawnLimit: number): number {
	return normalizeLimit(drawnLimit) + REVEAL_STEP;
}

/** What the "N more" row reads. The 500 is the step, whatever N is: with 1 left it still says "Show 500 more". */
export function moreRowLabel(more: number): string {
	return `${more} more. Show ${REVEAL_STEP} more`;
}

/** Session-only record of how many rows each unfolded folder may draw. Never persisted. */
export class RevealStore {
	private limits = new Map<string, number>();

	/** The limit a folder draws with: what a reveal raised it to, else the default cap. */
	limitFor(key: string): number {
		return this.limits.get(key) ?? ROW_CAP;
	}

	/** Sets the limit (idempotent: the same call twice leaves the same limit). */
	set(key: string, limit: number): void {
		this.limits.set(key, normalizeLimit(limit));
	}

	/** Forgets a folder's reveal and that of every folder under it (keys are `<scope>|<path>`; a path under it
	 * continues with `/`), so refolding and unfolding starts again from the first 500. */
	reset(scope: string, folderPath: string): void {
		const own = `${scope}|${folderPath}`;
		const below = `${own}/`;
		for (const key of [...this.limits.keys()]) {
			if (key === own || key.startsWith(below)) this.limits.delete(key);
		}
	}

	/** Forgets every reveal of one scope (for example a module's whole Disk). */
	resetScope(scope: string): void {
		const prefix = `${scope}|`;
		for (const key of [...this.limits.keys()]) {
			if (key.startsWith(prefix)) this.limits.delete(key);
		}
	}

	get size(): number {
		return this.limits.size;
	}
}

export function revealKey(scope: string, folderPath: string): string {
	return `${scope}|${folderPath}`;
}

const stores = new WeakMap<object, RevealStore>();

/** The reveal store of one owner (the explorer view), made on first use. Held outside the view's own fields so a
 * test double of the view needs nothing added to reach it. */
export function revealStoreOf(owner: object): RevealStore {
	let store = stores.get(owner);
	if (!store) {
		store = new RevealStore();
		stores.set(owner, store);
	}
	return store;
}
