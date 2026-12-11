import { describe, expect, it } from "vitest";
import { App } from "obsidian";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { UnitIndex } from "../../src/unit-index";
import { listDiskRows } from "../../src/module-listing";
import { seedRoot } from "../helpers";

/** PR-6 (G20, E3 of the cap interplay): a hidden Disk row never takes a slot of a row limit, with Show hidden off.
 * The explorer's own 500-row cap and its "N more" row arrive in PR-8; this pins the lister that cap will call, run
 * against the real `UnitIndex` hide list over an in-memory vault. */

const MOD = "Mod";

function build(total: number, hidden: string[]) {
	const files = Array.from({ length: total }, (_, i) => `${MOD}/f${String(i).padStart(4, "0")}.md`);
	const app = new App();
	seedRoot(app, files, [MOD]);
	const index = new UnitIndex(app, { ...DEFAULT_SETTINGS, excludedFolders: [] }, [], {}, [], [], { [MOD]: hidden.map((h) => `${MOD}/${h}`) });
	index.rebuild();
	const rules = { isHidden: (p: string) => index.isModuleItemHidden(p), isExcluded: (p: string) => index.isExcludedPath(p) };
	return { app, rules };
}
const hiddenNames = (n: number) => Array.from({ length: n }, (_, i) => `f${String(i).padStart(4, "0")}.md`);

describe("listDiskRows — hide filter, Show hidden and the row limit", () => {
	it("520 children, the first 30 hidden, limit 500: all 490 visible rows show and nothing is `more`", () => {
		const { app, rules } = build(520, hiddenNames(30));
		const r = listDiskRows(app.vault, MOD, rules, { showHidden: false, limit: 500 });
		expect(r.rows).toHaveLength(490);
		expect(r.more).toBe(0);
		expect(r.hiddenOut).toBe(30);
		expect(r.rows.some((x) => x.hidden)).toBe(false);
		expect(r.rows[0].entry.name).toBe("f0030.md");
	});

	it("the same module with Show hidden on counts the hidden rows again: 500 shown, 20 `more`, the hidden ones flagged", () => {
		const { app, rules } = build(520, hiddenNames(30));
		const r = listDiskRows(app.vault, MOD, rules, { showHidden: true, limit: 500 });
		expect(r.rows).toHaveLength(500);
		expect(r.more).toBe(20);
		expect(r.hiddenOut).toBe(0);
		expect(r.rows.filter((x) => x.hidden)).toHaveLength(30);
		expect(r.rows[0]).toMatchObject({ hidden: true });
	});

	it("hiding a row of an over-limit module brings the next row in, one for one", () => {
		const { app, rules } = build(505, []);
		expect(listDiskRows(app.vault, MOD, rules, { showHidden: false, limit: 500 }).more).toBe(5);
		const { app: app2, rules: rules2 } = build(505, hiddenNames(5));
		const r = listDiskRows(app2.vault, MOD, rules2, { showHidden: false, limit: 500 });
		expect(r.rows).toHaveLength(500);
		expect(r.more).toBe(0);
	});

	it("no limit means no cap, a limit of 0 returns no rows and counts them all as more, and a fractional or negative limit is clamped", () => {
		const { app, rules } = build(12, hiddenNames(2));
		expect(listDiskRows(app.vault, MOD, rules, { showHidden: false }).rows).toHaveLength(10);
		const zero = listDiskRows(app.vault, MOD, rules, { showHidden: false, limit: 0 });
		expect([zero.rows.length, zero.more]).toEqual([0, 10]);
		expect(listDiskRows(app.vault, MOD, rules, { showHidden: false, limit: 3.9 }).rows).toHaveLength(3);
		const neg = listDiskRows(app.vault, MOD, rules, { showHidden: false, limit: -4 });
		expect([neg.rows.length, neg.more]).toEqual([0, 10]);
	});

	it("a hidden folder takes its whole subtree out of the count, and a folder that is not in the vault lists nothing", () => {
		const app = new App();
		seedRoot(app, [`${MOD}/a.md`, `${MOD}/_drafts/d.md`], [MOD, `${MOD}/_drafts`]);
		const index = new UnitIndex(app, { ...DEFAULT_SETTINGS, excludedFolders: [] }, [], {}, [], [], { [MOD]: [`${MOD}/_drafts`] });
		index.rebuild();
		const rules = { isHidden: (p: string) => index.isModuleItemHidden(p), isExcluded: (p: string) => index.isExcludedPath(p) };
		expect(listDiskRows(app.vault, MOD, rules, { showHidden: false }).rows.map((x) => x.entry.name)).toEqual(["a.md"]);
		expect(listDiskRows(app.vault, "Gone", rules, { showHidden: true, limit: 5 })).toEqual({ rows: [], hiddenOut: 0, more: 0 });
	});
});
