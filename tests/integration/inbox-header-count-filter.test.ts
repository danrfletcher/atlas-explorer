import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Platform } from "obsidian";
import { makeSourcesRig, rowsUnder, sectionRows, sectionEl, sourceRowEl, type SourcesRig } from "../sources-explorer-fixture";

// Atlas-33: while the search filter is on, the Inbox header badge agrees with what the filtered Inbox lists. The real
// `AtlasExplorerView`, its filter box and toolbar, over the sources rig (mock vault, fake Tephra over HTTP).

const NOTES = ["Alpha one.md", "Alpha two.md", "Beta.md", "Gamma.md", "Delta.md"];

let rig: SourcesRig | null = null;
let release: (() => void) | null = null;
afterEach(async () => {
	release?.();
	release = null;
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
	Platform.isMobile = false;
});

const headerCount = (r: SourcesRig) => r.h.inboxHeader().querySelector(".atlas-count-badge")?.textContent;
const filterInput = (r: SourcesRig) => r.h.panel().querySelector<HTMLInputElement>("input.atlas-filter")!;
const type = async (r: SourcesRig, text: string) => {
	const input = filterInput(r);
	input.value = text;
	input.dispatchEvent(new Event("input", { bubbles: true }));
	await r.settle();
};
const escape = async (r: SourcesRig) => {
	filterInput(r).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
	await r.settle();
};
/** The toolbar's Filter button: the reveal or close, and its render, happen 160ms later (the collapse transition). */
const toggleFilterBox = async (r: SourcesRig) => {
	filterInput(r).blur(); // as a real mouse press on the button does; jsdom's click() leaves focus in the box
	r.h.panel().querySelector<HTMLElement>('.atlas-toolbar-btn[aria-label="Filter"]')!.click();
	await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
	await r.settle();
};
const sourceBadge = (r: SourcesRig, name: string | null) => sourceRowEl(r.h, name)?.querySelector(".atlas-count-badge")?.textContent;
const unitRows = (r: SourcesRig) => [...r.h.panel().querySelectorAll<HTMLElement>(".atlas-inbox-spacer > .atlas-row:not(.atlas-row-inbox-source)")];
const setVaultName = async (r: SourcesRig, name: string) => {
	(r.app.vault as unknown as { name: string }).name = name;
	await r.h.render();
};
const dismiss = async (r: SourcesRig, ...paths: string[]) => {
	for (const path of paths) r.unitIndex.setDismissed({ kind: "file", path }, "global", true);
	await r.h.render();
};
const showDismissed = async (r: SourcesRig) => {
	const spy = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		(this as unknown as { items: Array<{ title: string; clickHandler: () => void }> }).items.find((item) => item.title === "Show Dismissed")!.clickHandler();
	});
	r.h.inboxHeader().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	spy.mockRestore();
	await r.settle();
};

/** The vault's row alone: five root notes, no Tephra source, every fold shut. */
const vaultOnly = async () => {
	const r = await makeSourcesRig({ sources: [], units: {}, vaultPaths: NOTES, expanded: [] });
	rig = r;
	await setVaultName(r, "Notes");
	return r;
};

describe("Tephra on, the vault's row alone", () => {
	it("GP1: a blank box, or one holding only spaces, reads the number of source rows", async () => {
		const r = await vaultOnly();
		expect(headerCount(r)).toBe("1");
		await type(r, "   ");
		expect(headerCount(r)).toBe("1");
		expect(sourceRowEl(r.h, null)).not.toBeNull();
	});

	it("GP2: a query matching nothing lists no vault row and reads 0", async () => {
		const r = await vaultOnly();
		await type(r, "zzz");
		expect(sourceRowEl(r.h, null)).toBeNull();
		expect(headerCount(r)).toBe("0");
	});

	it("GP3: one matching item: the row reads 1 and the header reads 1", async () => {
		const r = await vaultOnly();
		await type(r, "bet");
		expect(sectionRows(sectionEl(r.h, null))).toEqual(["Beta"]);
		expect(sourceBadge(r, null)).toBe("1");
		expect(headerCount(r)).toBe("1");
	});

	for (const unfolded of [false, true]) {
		it(`GP4: Escape, emptying the box and closing it restore 1, the vault row ${unfolded ? "unfolded" : "folded"} as before`, async () => {
			const r = await vaultOnly();
			await toggleFilterBox(r);
			if (unfolded) {
				sourceRowEl(r.h, null)!.click();
				await r.settle();
			}
			const expectRestored = () => {
				expect(headerCount(r)).toBe("1");
				expect(sourceRowEl(r.h, null)!.getAttribute("aria-expanded")).toBe(String(unfolded));
			};

			await type(r, "bet");
			await escape(r);
			expectRestored();

			await type(r, "zzz");
			expect(headerCount(r)).toBe("0");
			await type(r, "");
			expectRestored();

			await type(r, "zzz");
			await toggleFilterBox(r);
			expect(filterInput(r).value).toBe("");
			expect(r.h.panel().querySelector(".atlas-filter-row")!.classList.contains("is-collapsed")).toBe(true);
			expectRestored();
		});
	}

	it("E4: a collapsed Inbox shows the filtered count and stays collapsed", async () => {
		const r = await vaultOnly();
		r.h.inboxChevron().click();
		await vi.waitFor(() => expect(r.h.inboxWrap().classList.contains("is-collapsed")).toBe(true));
		await r.h.render();
		for (const [query, count] of [["zzz", "0"], ["bet", "1"]]) {
			await type(r, query);
			expect(headerCount(r)).toBe(count);
			expect(r.h.inboxWrap().classList.contains("is-collapsed")).toBe(true);
		}
	});

	it("E5: a source folded by hand during the filter still counts", async () => {
		const r = await vaultOnly();
		await type(r, "bet");
		sourceRowEl(r.h, null)!.click();
		await r.settle();
		expect(sourceRowEl(r.h, null)!.getAttribute("aria-expanded")).toBe("false");
		expect(headerCount(r)).toBe("1");
	});
});

describe("flat Inbox", () => {
	const gp5 = async (r: SourcesRig) => {
		expect(headerCount(r)).toBe("5");
		await type(r, "alpha");
		expect(unitRows(r)).toHaveLength(2);
		expect(headerCount(r)).toBe("2");
		await type(r, "zzz");
		expect(unitRows(r)).toHaveLength(0);
		expect(headerCount(r)).toBe("0");
		await type(r, "");
		expect(headerCount(r)).toBe("5");
	};

	it("GP5: Tephra off reads 5, 2, 0, 5", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false }, vaultPaths: NOTES });
		await gp5(rig);
	});

	it("GP5: mobile with the Tephra switch on reads 5, 2, 0, 5", async () => {
		Platform.isMobile = true;
		rig = await makeSourcesRig({ settings: { tephraEnabled: true }, vaultPaths: NOTES });
		await gp5(rig);
	});

	it("E3: only dismissed items match: the hidden row shows and the header reads 0; unfiltered it does not count them", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false }, vaultPaths: NOTES });
		await dismiss(rig, "Beta.md");
		expect(headerCount(rig)).toBe("4");
		await showDismissed(rig);
		expect(unitRows(rig)).toHaveLength(5);
		expect(headerCount(rig)).toBe("4");
		await type(rig, "  ");
		expect(headerCount(rig)).toBe("4");
		await type(rig, "bet");
		expect(unitRows(rig)).toHaveLength(1);
		expect(headerCount(rig)).toBe("0");
	});
});

describe("Tephra on, several sources", () => {
	it("E1: the header counts listed source rows, not items", async () => {
		rig = await makeSourcesRig();
		await type(rig, "leg"); // Leg Day in the vault and in whoop
		expect(sourceRowEl(rig.h, "tephra")).toBeNull();
		expect(headerCount(rig)).toBe("2");
		await type(rig, "whoop"); // whoop's name: all its items
		expect(sourceBadge(rig, "whoop")).toBe("2");
		expect(headerCount(rig)).toBe("1");
	});

	it("source rows outside the virtualised window count", async () => {
		const names = Array.from({ length: 40 }, (_, i) => `src-${String(i).padStart(2, "0")}`);
		rig = await makeSourcesRig({ expanded: [], sources: names.map((name) => ({ name, path: `/${name}`, status: "online" })), units: Object.fromEntries(names.map((name) => [name, []])) });
		rig.h.setViewportHeight(100);
		await type(rig, "src-");
		expect(rig.h.panel().querySelectorAll(".atlas-row-inbox-source").length).toBeLessThan(40);
		expect(headerCount(rig)).toBe("40");
	});

	for (const [state, source, unit] of [
		["empty", { status: "online" }, []],
		["missing", { status: "missing" }, []],
	] as const) {
		it(`E2: a source that is ${state} and listed only for its name adds 1 while its row reads 0`, async () => {
			rig = await makeSourcesRig({ sources: [{ name: "hollow", path: "/h", ...source }], units: { hollow: [...unit] } });
			await type(rig, "hollow");
			expect(sourceBadge(rig, "hollow")).toBe("0");
			expect(rowsUnder(rig.h, "hollow")).toHaveLength(0);
			expect(headerCount(rig)).toBe("1");
		});
	}

	it("E2: an offline source with no remembered units adds 1 while its row reads 0", async () => {
		rig = await makeSourcesRig({ down: true, settings: { tephraLinks: { hollow: "/h" } } });
		await type(rig, "hollow");
		expect(sourceRowEl(rig.h, "hollow")!.textContent).toContain("(Tephra offline)");
		expect(sourceBadge(rig, "hollow")).toBe("0");
		expect(headerCount(rig)).toBe("1");
	});

	it("E3: only dismissed units match: with Show Dismissed the source row counts with badge 0; without it, neither", async () => {
		rig = await makeSourcesRig();
		await dismiss(rig, "Sources/whoop/Workout Plan.md");
		await type(rig, "workout");
		expect(sourceRowEl(rig.h, "whoop")).toBeNull();
		expect(headerCount(rig)).toBe("0");
		await showDismissed(rig);
		expect(sourceBadge(rig, "whoop")).toBe("0");
		expect(headerCount(rig)).toBe("1");
	});

	it("E6: before Tephra's first answer the header counts the rows listed, and the next render recounts", async () => {
		rig = await makeSourcesRig();
		let answer!: () => void;
		const r = rig;
		r.daemon.gate = new Promise<void>((resolve) => (answer = () => { r.daemon.gate = null; resolve(); }));
		release = answer;
		r.connection.stop();
		r.connection.start(); // unchecked again, its first source.list held
		await type(r, "leg");
		expect(r.connection.getSnapshot()).toMatchObject({ checked: false });
		expect(headerCount(r)).toBe("1"); // the vault's row alone
		answer();
		await r.check();
		expect(headerCount(r)).toBe("2");
	});

	it("E6: with Tephra offline the header counts the source rows listed, and the next render recounts", async () => {
		rig = await makeSourcesRig();
		await type(rig, "leg");
		rig.daemon.down = true;
		await rig.check();
		expect(sourceRowEl(rig.h, "whoop")!.textContent).toContain("(Tephra offline)");
		expect(headerCount(rig)).toBe("2");
		rig.daemon.down = false;
		rig.daemon.units = { tephra: [], whoop: [] };
		await rig.check();
		expect(headerCount(rig)).toBe("1");
	});
});
