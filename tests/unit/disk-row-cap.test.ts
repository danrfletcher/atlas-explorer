import { describe, expect, it } from "vitest";
import { REVEAL_STEP, ROW_CAP, RevealStore, capRows, moreRowLabel, nextLimit, normalizeLimit, revealKey, revealStoreOf } from "../../src/row-cap";

/** PR-8 (G17): the pure cap helper, table-driven over the sizes the spec names, with the reveal steps, the N
 * arithmetic, hidden rows, sort-before-cut and a stable order for equal keys. */

const rowsOf = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

describe("G17 — the first cut, by listing size", () => {
	const cases: { total: number; shown: number; more: number }[] = [
		{ total: 0, shown: 0, more: 0 },
		{ total: 1, shown: 1, more: 0 },
		{ total: 499, shown: 499, more: 0 },
		{ total: 500, shown: 500, more: 0 },
		{ total: 501, shown: 500, more: 1 },
		{ total: 1000, shown: 500, more: 500 },
		{ total: 1001, shown: 500, more: 501 },
		{ total: 1200, shown: 500, more: 700 },
	];
	it.each(cases)("$total rows: draws $shown, N is $more", ({ total, shown, more }) => {
		const capped = capRows(rowsOf(total));
		expect(capped.shown).toHaveLength(shown);
		expect(capped.more).toBe(more);
		expect(capped.limit).toBe(ROW_CAP);
		expect(capped.shown).toEqual(rowsOf(shown)); // the FIRST rows, in order
	});

	it("the cap and the step are both 500", () => {
		expect(ROW_CAP).toBe(500);
		expect(REVEAL_STEP).toBe(500);
	});
});

describe("G17 — reveal steps and the N arithmetic", () => {
	it("each click adds 500 and N falls by 500 until it reaches 0", () => {
		let limit = ROW_CAP;
		const seen: { drawn: number; more: number }[] = [];
		for (let step = 0; step < 4; step++) {
			const capped = capRows(rowsOf(1200), { limit });
			seen.push({ drawn: capped.shown.length, more: capped.more });
			limit = nextLimit(capped.limit);
		}
		expect(seen).toEqual([
			{ drawn: 500, more: 700 },
			{ drawn: 1000, more: 200 },
			{ drawn: 1200, more: 0 },
			{ drawn: 1200, more: 0 },
		]);
	});

	it("when N is 500 or fewer, one click draws them all", () => {
		for (const total of [501, 700, 999, 1000]) {
			const capped = capRows(rowsOf(total), { limit: nextLimit(ROW_CAP) });
			expect(capped.shown).toHaveLength(total);
			expect(capped.more).toBe(0);
		}
	});

	it("a limit built from the drawn limit is the same for a second click on that drawn row", () => {
		expect(nextLimit(500)).toBe(1000);
		expect(nextLimit(500)).toBe(nextLimit(500));
	});

	it("a listing that shrinks below the revealed count has no negative N and no stray rows", () => {
		const capped = capRows(rowsOf(300), { limit: 1000 });
		expect(capped.shown).toHaveLength(300);
		expect(capped.more).toBe(0);
		expect(Object.is(capped.more, -0)).toBe(false);
	});

	it("a limit that is not a usable number falls back to the default cap", () => {
		expect(normalizeLimit(undefined)).toBe(500);
		expect(normalizeLimit(Number.NaN)).toBe(500);
		expect(normalizeLimit(Number.POSITIVE_INFINITY)).toBe(500);
		expect(normalizeLimit(-5)).toBe(0);
		expect(normalizeLimit(12.9)).toBe(12);
	});

	it("the row reads 'N more. Show 500 more' whatever N is", () => {
		expect(moreRowLabel(1)).toBe("1 more. Show 500 more");
		expect(moreRowLabel(200)).toBe("200 more. Show 500 more");
		expect(moreRowLabel(700)).toBe("700 more. Show 500 more");
	});
});

describe("G17 — hidden rows are removed before counting", () => {
	const rows = rowsOf(520);
	const isHidden = (row: number): boolean => row % 17 === 0 && row < 510; // 30 of them (0, 17, ... 493)

	it("the fixture hides 30 of 520", () => {
		expect(rows.filter(isHidden)).toHaveLength(30);
	});

	it("520 children with 30 hidden draw all 490 and no N", () => {
		const capped = capRows(rows, { isHidden });
		expect(capped.shown).toHaveLength(490);
		expect(capped.more).toBe(0);
		expect(capped.hiddenOut).toBe(30);
		expect(capped.shown.some(isHidden)).toBe(false);
	});

	it("with Show hidden on they count again: 500 drawn and 20 more", () => {
		const capped = capRows(rows, { isHidden, showHidden: true });
		expect(capped.shown).toHaveLength(500);
		expect(capped.more).toBe(20);
		expect(capped.hiddenOut).toBe(0);
	});

	it("a hidden row never takes a slot: 501 rows with one hidden show all 500", () => {
		const capped = capRows(rowsOf(501), { isHidden: (row) => row === 7 });
		expect(capped.shown).toHaveLength(500);
		expect(capped.more).toBe(0);
	});
});

describe("G17 — the sort is applied to the whole listing before the cut", () => {
	const rows = rowsOf(1200);

	it("ascending and descending keys cut different first 500", () => {
		const up = capRows(rows, { compare: (a, b) => a - b });
		const down = capRows(rows, { compare: (a, b) => b - a });
		expect(up.shown[0]).toBe(0);
		expect(up.shown.at(-1)).toBe(499);
		expect(down.shown[0]).toBe(1199);
		expect(down.shown.at(-1)).toBe(700);
		expect(up.more).toBe(700);
		expect(down.more).toBe(700);
	});

	it("without a sort, the input order is kept", () => {
		expect(capRows([3, 1, 2]).shown).toEqual([3, 1, 2]);
	});

	it("rows with equal keys keep their input order, and the cut falls inside a run of ties by input order", () => {
		const tied = Array.from({ length: 700 }, (_, i) => ({ id: i, key: i < 300 ? 1 : 0 }));
		const capped = capRows(tied, { compare: (a, b) => a.key - b.key });
		// The 400 rows with key 0 first (ids 300..699 in input order), then the first 100 of the key-1 rows.
		expect(capped.shown.slice(0, 400).map((r) => r.id)).toEqual(Array.from({ length: 400 }, (_, i) => 300 + i));
		expect(capped.shown.slice(400).map((r) => r.id)).toEqual(Array.from({ length: 100 }, (_, i) => i));
	});

	it("does not reorder or change the input array", () => {
		const input = [5, 4, 3, 2, 1];
		capRows(input, { compare: (a, b) => a - b, limit: 2 });
		expect(input).toEqual([5, 4, 3, 2, 1]);
	});

	it("sorts first, then drops hidden, then cuts, in one call", () => {
		const capped = capRows(rowsOf(10), { compare: (a, b) => b - a, isHidden: (r) => r === 9, limit: 3 });
		expect(capped.shown).toEqual([8, 7, 6]);
		expect(capped.more).toBe(6);
		expect(capped.hiddenOut).toBe(1);
	});
});

describe("G17 — the reveal store: per folder, session only", () => {
	it("each folder has its own limit, defaulting to the cap", () => {
		const store = new RevealStore();
		store.set(revealKey("v|n", "Big"), 1000);
		expect(store.limitFor(revealKey("v|n", "Big"))).toBe(1000);
		expect(store.limitFor(revealKey("v|n", "Big/Wide"))).toBe(500);
		expect(store.limitFor(revealKey("v|other", "Big"))).toBe(500);
	});

	it("setting the same limit twice leaves one limit (idempotent)", () => {
		const store = new RevealStore();
		store.set("k|a", 1000);
		store.set("k|a", 1000);
		expect(store.limitFor("k|a")).toBe(1000);
		expect(store.size).toBe(1);
	});

	it("reset forgets a folder and every folder under it, and not a sibling that only shares a prefix", () => {
		const store = new RevealStore();
		for (const path of ["Big", "Big/Wide", "Big/Wide/Deep", "Big/Wider", "Other"]) store.set(revealKey("v|n", path), 1500);
		store.reset("v|n", "Big/Wide");
		expect(store.limitFor("v|n|Big/Wide")).toBe(500);
		expect(store.limitFor("v|n|Big/Wide/Deep")).toBe(500);
		expect(store.limitFor("v|n|Big/Wider")).toBe(1500);
		expect(store.limitFor("v|n|Big")).toBe(1500);
		expect(store.limitFor("v|n|Other")).toBe(1500);
	});

	it("resetScope forgets one module's reveals and no other module's", () => {
		const store = new RevealStore();
		store.set(revealKey("v|a", "A"), 1000);
		store.set(revealKey("v|a", "A/x"), 1000);
		store.set(revealKey("v|ab", "A"), 1000);
		store.resetScope("v|a");
		expect(store.limitFor("v|a|A")).toBe(500);
		expect(store.limitFor("v|a|A/x")).toBe(500);
		expect(store.limitFor("v|ab|A")).toBe(1000);
	});

	it("one store per owner, made on first use", () => {
		const a = {};
		const b = {};
		expect(revealStoreOf(a)).toBe(revealStoreOf(a));
		expect(revealStoreOf(a)).not.toBe(revealStoreOf(b));
	});
});

describe("G17 — names with unicode, spaces and a leading underscore cap in the order the caller sorts them", () => {
	const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
	const names = ["_archive", "Éclair", "eclair 2", "eclair 10", "日本語", "My note", "my note 2", "Zebra", "apple"];

	it("a sort over them, then a cut of 5, keeps the first five of the sorted list", () => {
		const sorted = [...names].sort((a, b) => collator.compare(a, b));
		const capped = capRows(names, { compare: (a, b) => collator.compare(a, b), limit: 5 });
		expect(capped.shown).toEqual(sorted.slice(0, 5));
		expect(capped.more).toBe(names.length - 5);
		expect(sorted.indexOf("eclair 2")).toBeLessThan(sorted.indexOf("eclair 10"));
	});
});
