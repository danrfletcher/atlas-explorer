import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Platform } from "obsidian";
import { AddFileSuggestModal } from "../../src/explorer-view";
import { TEPHRA_OFFLINE_TOOLTIP } from "../../src/menu-item-tooltip";
import { sourcesVaultPaths } from "../sources-vault";
import { makeSourcesRig, sectionEl, sourceRowEl, type SourcesRig } from "../sources-explorer-fixture";

// PR-5 (G3, G5), Atlas-28 (G6): the entry points in the real explorer. The "+" on the Inbox header (sources only), a
// source row's hover "+", and a source row's right-click menu, built by the shipped handlers. `plugin.sourceActions`
// is a spy: what Add and Remove then do is tested in tests/unit/add-source-flow.test.ts and
// tests/integration/source-remove.test.ts. The matrix of every source kind and state is tests/unit/source-row-layout.test.ts.

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
	Platform.isMobile = false;
});

function spyActions(r: SourcesRig) {
	const actions = { addSource: vi.fn(async () => {}), addRemote: vi.fn(async () => {}), removeSource: vi.fn() };
	r.plugin.sourceActions = actions;
	r.plugin.sourceRenamer = { rename: vi.fn(async () => {}) };
	return actions;
}

/** Runs `act` and returns the Menu the shipped handler showed (undefined when none was shown). */
function menuFrom(act: () => void): Menu | undefined {
	let built: Menu | undefined;
	const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	});
	act();
	show.mockRestore(); // only this spy: a test's own spies stay in place
	return built;
}
const titles = (menu: Menu | undefined) => menu?.items.map((item) => item.title);
/** The Inbox's header (Atlas-28: the vault is a root row now, so `null` is the Inbox header that holds the "+"); a source's is its root row. */
const header = (r: SourcesRig, name: string | null) => (name === null ? r.h.inboxHeader() : sectionEl(r.h, name).header);
const plus = (r: SourcesRig, name: string | null) => header(r, name).querySelector<HTMLElement>(".atlas-inbox-add-btn");
const rightClick = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));

describe("G3: the vault Inbox's +", () => {
	it("with Tephra on it opens a menu of ways to add a source (no Add file…): Add source…, Add GitHub…, Add Google Drive…; Add source… starts the add flow", async () => {
		rig = await makeSourcesRig();
		const actions = spyActions(rig);
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const menu = menuFrom(() => plus(rig!, null)!.click());
		expect(titles(menu)).toEqual(["Add source…", "Add GitHub…", "Add Google Drive…"]);
		expect(open).not.toHaveBeenCalled(); // opening the menu alone opens nothing
		expect(actions.addSource).not.toHaveBeenCalled();

		menu!.items[0].clickHandler!();
		expect(actions.addSource).toHaveBeenCalledTimes(1);
		expect(open).not.toHaveBeenCalled();
	});

	it("never offers the old single-repo or single-folder entries; Add GitHub… and Add Google Drive… start the whole-account add with their icon", async () => {
		rig = await makeSourcesRig();
		const actions = spyActions(rig);
		const menu = menuFrom(() => plus(rig!, null)!.click());
		expect(titles(menu)).not.toContain("Add GitHub repo…");
		expect(titles(menu)).not.toContain("Add Google Drive folder…");
		expect(menu!.items.map((item) => item.icon)).toEqual(["folder-plus", "github", "cloud"]);
		menu!.items[1].clickHandler!();
		expect(actions.addRemote).toHaveBeenLastCalledWith("github");
		menu!.items[2].clickHandler!();
		expect(actions.addRemote).toHaveBeenLastCalledWith("drive");
		expect(actions.addRemote).toHaveBeenCalledTimes(2);
		expect(actions.addSource).not.toHaveBeenCalled();
	});

	it("the Inbox header's + is the only one that adds a source; each source row's own hover + adds a file from that source", async () => {
		rig = await makeSourcesRig();
		const actions = spyActions(rig);
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		expect(plus(rig, "whoop")).toBeNull(); // not the Inbox header's button
		expect(rig.h.panel().querySelectorAll(".atlas-inbox-add-btn")).toHaveLength(1);
		const rowPlus = (name: string | null) => sourceRowEl(rig!.h, name)!.querySelector<HTMLElement>(".atlas-source-add-btn")!;
		expect(rig.h.panel().querySelectorAll(".atlas-source-add-btn")).toHaveLength(3); // the vault, tephra and whoop
		const shown = vi.spyOn(Menu.prototype, "showAtMouseEvent");
		rowPlus("whoop").click();
		expect(open).toHaveBeenCalledTimes(1); // the Add file modal for whoop: no menu, no source added
		expect(shown).not.toHaveBeenCalled();
		expect(actions.addSource).not.toHaveBeenCalled();
	});

	it("a hover + is scoped to its own source: the Add file modal lists only that source's files, and the vault's lists no Sources/ file", async () => {
		// Files below a top level: a top-level entry is already a row, so only these are offered to add.
		rig = await makeSourcesRig({ vaultPaths: [...sourcesVaultPaths(), "Sources/whoop/logs/day1.md", "Projects/plan.md"] });
		spyActions(rig);
		const candidates: string[][] = [];
		vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(function (this: AddFileSuggestModal) {
			candidates.push(this.getItems().map((item) => item.path));
		});
		for (const name of ["whoop", null]) sourceRowEl(rig.h, name)!.querySelector<HTMLElement>(".atlas-source-add-btn")!.click();
		expect(candidates).toHaveLength(2);
		expect(candidates[0].length).toBeGreaterThan(0); // not vacuous: whoop has files below its top level
		expect(candidates[1].length).toBeGreaterThan(0);
		for (const path of candidates[0]) expect(path.startsWith("Sources/whoop/")).toBe(true);
		for (const path of candidates[1]) expect(path.startsWith("Sources/")).toBe(false);
		expect(candidates[0]).toContain("Sources/whoop/logs/day1.md");
		expect(candidates[1]).toContain("Projects/plan.md");
	});

	it("with the Tephra toggle off the + opens the Add file modal directly, as it always did, and there is no Add source anywhere", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false } });
		const actions = spyActions(rig);
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const menu = menuFrom(() => plus(rig!, null)!.click());
		expect(menu).toBeUndefined();
		expect(open).toHaveBeenCalledTimes(1);
		const headerMenu = menuFrom(() => rightClick(header(rig!, null)));
		expect(titles(headerMenu)).toEqual(["Show Dismissed"]);
		expect(actions.addSource).not.toHaveBeenCalled();
	});

	it("on mobile (Tephra can't run) the + is the plain Add file modal", async () => {
		Platform.isMobile = true;
		rig = await makeSourcesRig();
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const menu = menuFrom(() => plus(rig!, null)!.click());
		expect(menu).toBeUndefined();
		expect(open).toHaveBeenCalledTimes(1);
	});
});

describe("G5/G6: a source row's right-click menu", () => {
	it("[whoop] offers Add file from whoop…, Rename and Remove, and not Show Dismissed; Remove asks the actions to remove whoop", async () => {
		rig = await makeSourcesRig();
		const actions = spyActions(rig);
		const menu = menuFrom(() => rightClick(header(rig!, "whoop")));
		expect(titles(menu)).toEqual(["Add file from whoop…", "Rename", "Remove"]);
		expect(menu!.separators).toBe(1);
		menu!.items.find((item) => item.title === "Remove")!.clickHandler!();
		expect(actions.removeSource).toHaveBeenCalledExactlyOnceWith("whoop");
	});

	it("Add file from whoop… opens the Add file modal; the vault's own item opens it for the vault", async () => {
		rig = await makeSourcesRig();
		spyActions(rig);
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const menu = menuFrom(() => rightClick(header(rig!, "whoop")));
		expect(menu!.items[0].disabled).toBe(false);
		menu!.items[0].clickHandler!();
		expect(open).toHaveBeenCalledTimes(1);
		const vaultMenu = menuFrom(() => rightClick(sourceRowEl(rig!.h, null)!));
		expect(titles(vaultMenu)).toEqual([`Add file from ${rig.app.vault.getName()}…`]);
		expect(vaultMenu!.separators).toBe(0);
		vaultMenu!.items[0].clickHandler!();
		expect(open).toHaveBeenCalledTimes(2);
	});

	it("Rename on [whoop] asks the renamer to rename whoop; on [tephra] it names tephra", async () => {
		rig = await makeSourcesRig();
		spyActions(rig);
		const renamer = rig.plugin.sourceRenamer as { rename: ReturnType<typeof vi.fn> };
		for (const name of ["whoop", "tephra"]) {
			const menu = menuFrom(() => rightClick(header(rig!, name)));
			const item = menu!.items.find((entry) => entry.title === "Rename")!;
			expect(item.disabled).toBe(false);
			item.clickHandler!();
		}
		expect(renamer.rename.mock.calls).toEqual([["whoop"], ["tephra"]]);
	});

	it("the vault's own row has no Rename and no Remove", async () => {
		rig = await makeSourcesRig();
		const actions = spyActions(rig);
		const menu = menuFrom(() => rightClick(sourceRowEl(rig!.h, null)!));
		expect(titles(menu)).not.toContain("Rename");
		expect(titles(menu)).not.toContain("Remove");
		expect(actions.removeSource).not.toHaveBeenCalled();
	});

	it("with Tephra offline Rename and Add file from whoop… are disabled and say why on hover and focus, in an Atlas-owned element that goes on leave and when the menu hides", async () => {
		rig = await makeSourcesRig();
		spyActions(rig);
		await rig.connection.check(); // online: the menu above had it enabled
		rig.daemon.down = true;
		await rig.check();
		const menu = menuFrom(() => rightClick(header(rig!, "whoop")));
		for (const title of ["Add file from whoop…", "Rename"]) {
			const item = menu!.items.find((entry) => entry.title === title)!;
			expect(item.disabled, title).toBe(true);
			expect(document.querySelector(".atlas-tephra-tooltip")).toBeNull();
			document.body.appendChild(item.dom); // Obsidian's menu is in the document while it is open
			item.dom.dispatchEvent(new MouseEvent("mouseenter"));
			const tip = document.querySelector<HTMLElement>(".atlas-tephra-tooltip")!;
			expect(tip.textContent).toBe(TEPHRA_OFFLINE_TOOLTIP);
			expect(tip.parentElement).toBe(document.body); // not aria-label, not Obsidian's tooltip
			expect(item.dom.getAttribute("aria-label")).toBeNull();
			item.dom.dispatchEvent(new MouseEvent("mouseleave"));
			expect(document.querySelector(".atlas-tephra-tooltip")).toBeNull();
			item.dom.dispatchEvent(new FocusEvent("focus"));
			expect(document.querySelector(".atlas-tephra-tooltip")!.textContent).toBe(TEPHRA_OFFLINE_TOOLTIP);
			menu!.hide();
			expect(document.querySelector(".atlas-tephra-tooltip")).toBeNull();
			item.dom.remove();
		}
	});

	it("the vault's Add file item stays enabled while Tephra is offline", async () => {
		rig = await makeSourcesRig();
		spyActions(rig);
		rig.daemon.down = true;
		await rig.check();
		const menu = menuFrom(() => rightClick(sourceRowEl(rig!.h, null)!));
		expect(menu!.items[0].disabled).toBe(false);
	});

	it("[tephra]'s Remove names tephra, not whoop", async () => {
		rig = await makeSourcesRig();
		const actions = spyActions(rig);
		menuFrom(() => rightClick(header(rig!, "tephra")))!.items.find((item) => item.title === "Remove")!.clickHandler!();
		expect(actions.removeSource).toHaveBeenCalledExactlyOnceWith("tephra");
	});

	it("Show Dismissed is on the Inbox header's menu only: never on a source row's, the vault's included", async () => {
		rig = await makeSourcesRig();
		spyActions(rig);
		const headerMenu = menuFrom(() => rightClick(rig!.h.inboxHeader()));
		expect(titles(headerMenu)).toEqual(["Show Dismissed"]);
		for (const name of ["whoop", "tephra", null]) {
			const menu = menuFrom(() => rightClick(sourceRowEl(rig!.h, name)!));
			expect(titles(menu), String(name)).not.toContain("Show Dismissed");
			expect(titles(menu), String(name)).not.toContain("Hide Dismissed");
		}
	});

	it("Show Dismissed from the Inbox header flips to Hide Dismissed, on the header's menu", async () => {
		rig = await makeSourcesRig();
		spyActions(rig);
		const menu = menuFrom(() => rightClick(rig!.h.inboxHeader()));
		menu!.items[0].clickHandler!();
		await rig.settle();
		expect(titles(menuFrom(() => rightClick(rig!.h.inboxHeader())))).toEqual(["Hide Dismissed"]);
		expect(titles(menuFrom(() => rightClick(header(rig!, "whoop"))))).toEqual(["Add file from whoop…", "Rename", "Remove"]);
	});
});

describe("E1/G6: the Inbox header's add menu while Tephra is offline", () => {
	it("Add GitHub… and Add Google Drive… are disabled with the Atlas-owned offline tooltip; Add source… is not", async () => {
		rig = await makeSourcesRig();
		spyActions(rig);
		rig.daemon.down = true;
		await rig.check();
		const menu = menuFrom(() => plus(rig!, null)!.click());
		expect(titles(menu)).toEqual(["Add source…", "Add GitHub…", "Add Google Drive…"]);
		expect(menu!.items.map((item) => item.disabled)).toEqual([false, true, true]);
		for (const item of menu!.items.slice(1)) {
			document.body.appendChild(item.dom);
			item.dom.dispatchEvent(new MouseEvent("mouseenter"));
			expect(document.querySelector(".atlas-tephra-tooltip")!.textContent).toBe(TEPHRA_OFFLINE_TOOLTIP);
			item.dom.dispatchEvent(new MouseEvent("mouseleave"));
			item.dom.remove();
		}
	});
});

describe("F5/G1: with Tephra off or on mobile there are no source rows, no hover +, and no Tephra call", () => {
	it("toggle off: the + is the modal, there is no source row or hover +, and the daemon is not asked again", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false } });
		spyActions(rig);
		expect(rig.h.panel().querySelectorAll(".atlas-row-inbox-source, .atlas-source-add-btn")).toHaveLength(0);
		const before = rig.daemon.requests.length;
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const menu = menuFrom(() => plus(rig!, null)!.click());
		await rig.settle();
		expect(menu).toBeUndefined(); // no menu, so no Add source… / Add GitHub… / Add Google Drive…
		expect(open).toHaveBeenCalledTimes(1);
		expect(rig.plugin.sourceActions.addRemote).not.toHaveBeenCalled();
		expect(rig.daemon.requests.slice(before).filter((request) => request.method === "unit.list")).toEqual([]);
	});

	it("mobile: the same", async () => {
		Platform.isMobile = true;
		rig = await makeSourcesRig();
		spyActions(rig);
		expect(rig.h.panel().querySelectorAll(".atlas-row-inbox-source, .atlas-source-add-btn")).toHaveLength(0);
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		const menu = menuFrom(() => plus(rig!, null)!.click());
		expect(menu).toBeUndefined();
		expect(open).toHaveBeenCalledTimes(1);
		expect(rig.plugin.sourceActions.addRemote).not.toHaveBeenCalled();
	});
});
