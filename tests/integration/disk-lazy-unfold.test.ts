import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TFile } from "obsidian";
import { rig } from "./disk-rig";
import type { Rig } from "./disk-rig";
import { ARCHIVE, BIG, BIG_TOP_ROWS, DEEP, DOT, EXACT, PLUS, WIDE, bigVault, spyOnFolderListings } from "./big-vault";

/** PR-8 (G17, E3): the real `renderDiskRows` / `renderDiskRow` / "N more" row, over the real `ViewsManager` and
 * `UnitIndex` on an in-memory vault of 3,000 files. One explorer double is kept across repaints (`renderKept`), as the
 * one real view is, so a reveal survives a repaint the way it does live. The vault's listing is spied (reads of a
 * folder's `children`); there is no wall-clock threshold anywhere. */

/** Each test paints thousands of rows in jsdom (0.4 to 1 s alone). Under the full suite's parallel load that passes the
 * 5 s default, so the whole file gets a wider bound; it is a time-out bound only, never an assertion on speed. */
vi.setConfig({ testTimeout: 30_000 });

let r: Rig;
let pane: HTMLElement;
let listings: ReturnType<typeof spyOnFolderListings>;

const diskRows = (): HTMLElement[] => Array.from(pane.querySelectorAll<HTMLElement>(".atlas-row-disk-item"));
const paths = (): string[] => diskRows().map((el) => el.dataset.diskPath!);
const moreRows = (): HTMLElement[] => Array.from(pane.querySelectorAll<HTMLElement>(".atlas-row-disk-more"));
const moreTexts = (): string[] => moreRows().map((el) => el.textContent ?? "");
const directChildrenOf = (folder: string): string[] => paths().filter((p) => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).includes("/"));
const topRows = (): string[] => directChildrenOf(BIG);
/** The "N more" row that closes `folder`'s rows: the first one after the folder's last descendant row. */
const moreRowAfter = (folder: string): HTMLElement => {
	const all = Array.from(pane.children) as HTMLElement[];
	const lastIdx = all.map((el) => el.dataset.diskPath ?? "").reduce((acc, p, i) => (p.startsWith(`${folder}/`) ? i : acc), -1);
	return all.slice(lastIdx + 1).find((el) => el.classList.contains("atlas-row-disk-more"))!;
};

async function paint(): Promise<void> {
	pane?.remove();
	pane = document.body.createDiv();
	await r.renderKept(pane);
}

beforeEach(async () => {
	const vault = bigVault();
	r = rig(vault.files, vault.folders, { module: BIG });
	listings = spyOnFolderListings(r.app);
	await paint();
});

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe("G17 — a Disk folder with more than 500 children draws the first 500, then one 'N more' row", () => {
	it("the top folder lists 1,204 rows, draws 500 and closes with '704 more. Show 500 more'", () => {
		expect(paths()).toHaveLength(500);
		expect(moreTexts()).toEqual(["704 more. Show 500 more"]);
		expect(BIG_TOP_ROWS - 500).toBe(704);
		expect(pane.lastElementChild).toBe(moreRows()[0]);
	});

	it("the 500 are the first 500 in Disk order: folders first (the leading-underscore one too), then files by natural name, and no dot-folder", () => {
		const p = paths();
		expect(p.slice(0, 4)).toEqual([ARCHIVE, EXACT, PLUS, WIDE]);
		expect(p.slice(4, 7)).toEqual([`${BIG}/file-0001.md`, `${BIG}/file-0002.md`, `${BIG}/file-0003.md`]);
		expect(p.at(-1)).toBe(`${BIG}/file-0496.md`);
		expect(p).not.toContain(DOT);
	});

	it("clicking 'Show 500 more' draws the next 500 in the same order, then one click draws the last 204 and the row goes", async () => {
		moreRows()[0]!.click();
		await paint();
		expect(paths()).toHaveLength(1000);
		expect(paths().at(-1)).toBe(`${BIG}/file-0996.md`);
		expect(moreTexts()).toEqual(["204 more. Show 500 more"]);

		moreRows()[0]!.click();
		await paint();
		expect(paths()).toHaveLength(1204);
		expect(paths().at(-1)).toBe(`${BIG}/file-1200.md`);
		expect(moreRows()).toHaveLength(0);
	});

	it("a click asks the view for one repaint and writes nothing to the plugin data", () => {
		moreRows()[0]!.click();
		expect((r.kept().queueRender as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
		expect(r.persistDebounced).not.toHaveBeenCalled();
	});

	it("a double click on one drawn row reveals 500 more, not 1,000", async () => {
		const row = moreRows()[0]!;
		row.click();
		row.click();
		await paint();
		expect(paths()).toHaveLength(1000);
		expect(moreTexts()).toEqual(["204 more. Show 500 more"]);
	});

	it("Enter on the focused row reveals once", async () => {
		moreRows()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
		await paint();
		expect(paths()).toHaveLength(1000);
	});
});

describe("G17 — the cap is per folder, at every depth under All levels", () => {
	beforeEach(async () => {
		expect(r.vm.setDiskDepth(r.view.id, r.node().id, BIG, "all")).toBe(true);
		await paint();
	});

	it("each unfolded folder draws its own first 500 and has its own 'N more' row, indented one level", () => {
		expect(directChildrenOf(EXACT)).toHaveLength(500);
		expect(directChildrenOf(PLUS)).toHaveLength(500);
		expect(directChildrenOf(WIDE)).toHaveLength(500);
		expect(directChildrenOf(ARCHIVE)).toHaveLength(97);
		expect(directChildrenOf(DEEP)).toHaveLength(3); // Deep is one of Wide's 700, so it is inside the first 500
		// Exactly 500 children: no row. 501: "1 more". Wide's 700: "200 more". The top folder: "704 more".
		expect(moreTexts()).toEqual(["1 more. Show 500 more", "200 more. Show 500 more", "704 more. Show 500 more"]);
		expect(moreRowAfter(PLUS).style.paddingLeft).toBe("32px"); // depth 2
		expect(moreRows().at(-1)!.style.paddingLeft).toBe("16px"); // depth 1
	});

	it("a folder's 'N more' row closes that folder's rows, after the rows of any folder unfolded inside it", () => {
		const all = Array.from(pane.children) as HTMLElement[];
		const idx = all.indexOf(moreRowAfter(WIDE));
		expect(all[idx - 1]!.dataset.diskPath!.startsWith(`${WIDE}/`)).toBe(true);
		expect(all[idx + 1]!.dataset.diskPath!.startsWith(`${BIG}/file-`)).toBe(true);
	});

	it("revealing one folder changes that folder only", async () => {
		moreRowAfter(WIDE).click();
		await paint();
		expect(directChildrenOf(WIDE)).toHaveLength(700);
		expect(moreTexts()).toEqual(["1 more. Show 500 more", "704 more. Show 500 more"]);
		expect(topRows()).toHaveLength(500);
		expect(directChildrenOf(PLUS)).toHaveLength(500);
	});

	it("a folder with exactly 500 children draws all 500 and no row; with 501 it draws 500 and '1 more', then all 501", async () => {
		expect(directChildrenOf(EXACT)).toHaveLength(500);
		expect(moreTexts().filter((t) => t.startsWith("0 "))).toEqual([]);
		expect(directChildrenOf(PLUS)).toHaveLength(500);
		expect(moreRowAfter(PLUS).textContent).toBe("1 more. Show 500 more");
		moreRowAfter(PLUS).click();
		await paint();
		expect(directChildrenOf(PLUS)).toHaveLength(501);
		expect(moreTexts()).toEqual(["200 more. Show 500 more", "704 more. Show 500 more"]);
	});
});

describe("GP8 — a small folder (the 14-child FDE Play shape) never shows the row, and One level / All levels unfold as before", () => {
	it("14 children: all drawn, no 'N more' row, at One level and at All levels", async () => {
		const files = Array.from({ length: 13 }, (_, i) => `FDE Play/n-${String(i + 1).padStart(2, "0")}.md`);
		r = rig(files, ["FDE Play", "FDE Play/Sub"], { module: "FDE Play" });
		r.vm.setDiskRowCollapsed(r.view.id, r.node().id, "FDE Play/Sub", false);
		await paint();
		expect(paths()).toHaveLength(14);
		expect(moreRows()).toHaveLength(0);
		r.vm.setDiskDepth(r.view.id, r.node().id, "FDE Play", "all");
		await paint();
		expect(paths()).toHaveLength(14);
		expect(moreRows()).toHaveLength(0);
	});
});

describe("E3 — All levels on a very large subtree is lazy: no level reads more than its own folder", () => {
	it("at One level only the module's own folder is listed, once", async () => {
		listings.clear();
		await paint();
		expect(listings.readsOf(BIG)).toBe(1);
		for (const folder of [WIDE, DEEP, EXACT, PLUS, ARCHIVE, DOT]) expect(listings.readsOf(folder)).toBe(0);
		expect(new Set(listings.reads)).toEqual(new Set([BIG]));
	});

	it("at All levels each unfolded folder is read once, by its own row, and never a folder that was not drawn (.git)", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, BIG, "all");
		listings.clear();
		await paint();
		for (const folder of [BIG, WIDE, DEEP, EXACT, PLUS, ARCHIVE]) expect(listings.readsOf(folder)).toBe(1);
		expect(listings.readsOf(DOT)).toBe(0);
		expect(listings.reads).toHaveLength(6);
	});

	it("a folded folder is not read at all, and neither is anything under it", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, BIG, "all");
		r.vm.setDiskRowCollapsed(r.view.id, r.node().id, WIDE, true);
		listings.clear();
		await paint();
		expect(listings.readsOf(WIDE)).toBe(0);
		expect(listings.readsOf(DEEP)).toBe(0);
		expect(listings.readsOf(EXACT)).toBe(1);
		expect(paths().some((p) => p.startsWith(`${WIDE}/`))).toBe(false);
	});

	it("a folder set to Off is not read, draws no children and no 'N more' row", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, BIG, "all");
		r.vm.setDiskDepth(r.view.id, r.node().id, WIDE, "off");
		listings.clear();
		await paint();
		expect(listings.readsOf(WIDE)).toBe(0);
		expect(listings.readsOf(DEEP)).toBe(0);
		expect(directChildrenOf(WIDE)).toHaveLength(0);
		expect(moreTexts()).toEqual(["1 more. Show 500 more", "704 more. Show 500 more"]); // Wide's "200 more" went with its rows
	});

	it("unfolding a folder lists only that folder; a fold of its own child is kept", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, BIG, "all");
		r.vm.setDiskRowCollapsed(r.view.id, r.node().id, WIDE, true);
		await paint();
		r.vm.setDiskRowCollapsed(r.view.id, r.node().id, DEEP, true);
		r.vm.setDiskRowCollapsed(r.view.id, r.node().id, WIDE, false);
		listings.clear();
		await paint();
		expect(listings.readsOf(WIDE)).toBe(1);
		expect(listings.readsOf(DEEP)).toBe(0);
		expect(directChildrenOf(WIDE)).toHaveLength(500);
	});

	it("a reveal repaint reads each drawn folder once and never the dot-folder", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, BIG, "all");
		await paint();
		moreRowAfter(WIDE).click();
		listings.clear();
		await paint();
		expect(listings.readsOf(DOT)).toBe(0);
		for (const folder of [BIG, WIDE, DEEP, EXACT, PLUS, ARCHIVE]) expect(listings.readsOf(folder)).toBe(1);
	});
});

describe("G17 — the order follows the sort setting that applies, and the cut comes after it", () => {
	const setSort = (mode: "alphabetical" | "modified" | "manual" | "status", reverse = false): void => r.vm.updateStatusGovernance(r.view.id, r.node().id, { sortMode: mode, sortReverse: reverse });
	const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
	const leaf = (p: string): string => p.slice(p.lastIndexOf("/") + 1);

	it("A-Z: the first 500 of the whole listing sorted by name (folders mixed in by name), and the row is still last", async () => {
		setSort("alphabetical");
		await paint();
		const folder = r.app.vault.getAbstractFileByPath(BIG) as unknown as { children: { name: string }[] };
		const expected = folder.children.map((c) => c.name).filter((n) => n !== ".git").sort((a, b) => collator.compare(a, b)).slice(0, 500);
		expect(paths().map(leaf)).toEqual(expected);
		expect(pane.lastElementChild).toBe(moreRows()[0]);
		expect(moreTexts()).toEqual(["704 more. Show 500 more"]);
	});

	it("A-Z reversed shows a different first 500, and the 'N more' row is still last", async () => {
		setSort("alphabetical");
		await paint();
		const az = paths();
		setSort("alphabetical", true);
		await paint();
		const za = paths();
		expect(za).toHaveLength(500);
		expect(za.slice(0, 4)).toEqual([WIDE, PLUS, `${BIG}/file-1200.md`, `${BIG}/file-1199.md`]); // Z-A: names in reverse, folders among the files
		expect(za).not.toContain(ARCHIVE); // "_archive" sorts first A-Z, so it is cut Z-A
		expect(za.filter((p) => az.includes(p)).length).toBeLessThan(500);
		expect(pane.lastElementChild).toBe(moreRows()[0]);
	});

	it("Modified: newest first, so the cut keeps the newest 500 files; folders (no interface note) sort last; Reverse flips it", async () => {
		for (let i = 1; i <= 1200; i++) (r.app.vault.getAbstractFileByPath(`${BIG}/file-${String(i).padStart(4, "0")}.md`) as unknown as TFile).stat.mtime = i;
		setSort("modified");
		await paint();
		expect(paths()[0]).toBe(`${BIG}/file-1200.md`);
		expect(paths().at(-1)).toBe(`${BIG}/file-0701.md`);
		expect(paths()).not.toContain(WIDE);
		expect(pane.lastElementChild).toBe(moreRows()[0]);
		setSort("modified", true);
		await paint();
		expect(paths()[0]).toBe(`${BIG}/file-0001.md`);
		expect(pane.lastElementChild).toBe(moreRows()[0]);
	});

	it("Status: rows ranked low are cut out of the first 500 and Reverse brings them first; the row stays last", async () => {
		for (let i = 1; i <= 10; i++) r.vm.setDiskRowStatus(r.view.id, r.node().id, `${BIG}/file-${String(i).padStart(4, "0")}.md`, "done");
		setSort("status");
		await paint();
		expect(paths()).toHaveLength(500);
		expect(paths().some((p) => /file-00(0[1-9]|10)\.md$/.test(p))).toBe(false); // Done ranks after Todo, so the cut drops them
		expect(pane.lastElementChild).toBe(moreRows()[0]);
		setSort("status", true);
		await paint();
		expect(paths().slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => `${BIG}/file-${String(i + 1).padStart(4, "0")}.md`));
		expect(pane.lastElementChild).toBe(moreRows()[0]);
	});

	it("Manual and Time added keep the Disk order (a Disk row has no time added), then cut", async () => {
		const diskOrder = paths();
		for (const mode of ["manual", "time-added"] as const) {
			r.vm.updateStatusGovernance(r.view.id, r.node().id, { sortMode: mode });
			await paint();
			expect(paths()).toEqual(diskOrder);
			expect(pane.lastElementChild).toBe(moreRows()[0]);
		}
	});

	it("changing the sort changes which 500 show, and a reveal then continues in the new order", async () => {
		setSort("alphabetical", true);
		await paint();
		moreRows()[0]!.click();
		await paint();
		expect(paths()).toHaveLength(1000);
		expect(paths().slice(0, 3)).toEqual([WIDE, PLUS, `${BIG}/file-1200.md`]);
		expect(moreTexts()).toEqual(["204 more. Show 500 more"]);
	});
});

describe("G17 — Hide list, shrinking listings, repaints and refolds", () => {
	it("hidden rows are removed before counting: 520 children with 30 hidden draw all 490 and no row; Show hidden brings back 500 and '20 more'", async () => {
		const files = Array.from({ length: 520 }, (_, i) => `Mid/m-${String(i + 1).padStart(3, "0")}.md`);
		r = rig(files, ["Mid"], { module: "Mid" });
		for (let i = 0; i < 30; i++) r.plugin.setModuleItemHidden("Mid", files[i * 17]!, true);
		await paint();
		expect(paths()).toHaveLength(490);
		expect(moreRows()).toHaveLength(0);
		r.plugin.setShowHiddenInModule(r.view.id, "Mid", true);
		await paint();
		expect(paths()).toHaveLength(500);
		expect(moreTexts()).toEqual(["20 more. Show 500 more"]);
		expect(pane.querySelectorAll(".atlas-row-disk-hidden").length).toBeGreaterThan(0);
	});

	it("a folder whose count drops below the revealed count redraws with no stray or negative row", async () => {
		moreRows()[0]!.click();
		await paint();
		expect(paths()).toHaveLength(1000);
		for (let i = 1; i <= 800; i++) r.plugin.setModuleItemHidden(BIG, `${BIG}/file-${String(i).padStart(4, "0")}.md`, true);
		await paint();
		expect(paths()).toHaveLength(404);
		expect(moreRows()).toHaveLength(0);
		expect(pane.textContent).not.toMatch(/-\d+ more/);
	});

	it("a plain repaint (what a vault event causes) keeps the reveal, and the scroll box keeps overflow-anchor: none", async () => {
		moreRows()[0]!.click();
		await paint();
		await paint();
		await paint();
		expect(paths()).toHaveLength(1000);
		const css = readFileSync("styles.css", "utf8");
		expect(css).toMatch(/\.atlas-explorer-scroll\s*\{[^}]*overflow-anchor:\s*none/);
	});

	it("refolding and re-unfolding a folder resets it to the first 500; the module's own reveal stays", async () => {
		r.vm.setDiskDepth(r.view.id, r.node().id, BIG, "all");
		await paint();
		moreRowAfter(WIDE).click();
		moreRows().at(-1)!.click(); // the module's own list
		await paint();
		expect(directChildrenOf(WIDE)).toHaveLength(700);
		expect(topRows()).toHaveLength(1000);
		const chevron = (path: string): HTMLElement => pane.querySelector<HTMLElement>(`[data-disk-path="${path}"] .atlas-chevron`)!;
		chevron(WIDE).click(); // fold
		await paint();
		chevron(WIDE).click(); // unfold
		await paint();
		expect(directChildrenOf(WIDE)).toHaveLength(500);
		expect(moreRowAfter(WIDE).textContent).toBe("200 more. Show 500 more");
		expect(topRows()).toHaveLength(1000); // the top list was not refolded
	});
});

describe("G17 — empty folders and dot-folders", () => {
	it("an empty folder and a folder of only dot-folders draw no 'N more' row", async () => {
		r = rig([`Odd/.hidden/x.md`], ["Odd", "Odd/.hidden", "Odd/Empty", "Odd/OnlyDots", "Odd/OnlyDots/.a", "Odd/OnlyDots/.b"], { module: "Odd" });
		r.vm.setDiskDepth(r.view.id, r.node().id, "Odd", "all");
		await paint();
		expect(paths()).toEqual(["Odd/Empty", "Odd/OnlyDots"]);
		expect(moreRows()).toHaveLength(0);
	});
});

describe("G17 — names with Unicode, spaces and a leading underscore sort and cap in the real pipeline", () => {
	it("the cut keeps the same first rows as the sorted list, whatever the characters", async () => {
		const names = ["Éclair.md", "eclair 2.md", "eclair 10.md", "日本語.md", "My note.md", "my note 2.md", "Zebra.md", "apple.md", "_notes.md"];
		const files = [...names.map((n) => `Uni/${n}`), ...Array.from({ length: 600 }, (_, i) => `Uni/z-${String(i).padStart(3, "0")}.md`)];
		r = rig(files, ["Uni", "Uni/_archive"], { module: "Uni" });
		r.vm.updateStatusGovernance(r.view.id, r.node().id, { sortMode: "alphabetical" });
		await paint();
		const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
		const listed = [...files.map((p) => p.slice(4)), "_archive"];
		const expected = listed.sort((a, b) => collator.compare(a, b)).slice(0, 500);
		expect(paths().map((p) => p.slice(4))).toEqual(expected);
		expect(moreTexts()).toEqual([`${files.length + 1 - 500} more. Show 500 more`]);
		expect(paths().indexOf("Uni/eclair 2.md")).toBeLessThan(paths().indexOf("Uni/eclair 10.md"));
	});
});
