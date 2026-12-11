import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Platform } from "obsidian";
import { SOURCE_MISSING_TOOLTIP } from "../../src/menu-item-tooltip";
import { makeSourcesRig, sourceRowEl, type SourcesRig } from "../sources-explorer-fixture";

// PR-11 (G4), Atlas-28 (G6): the source row's right-click menu, built by the shipped `AtlasExplorerView` handler
// (`showInboxSourceMenu`) over the mock `Menu` in tests/mocks/obsidian.ts. Each source row has "Add file from <source>…";
// a top-level source also has Rename (never on the vault's row), disabled with the Atlas-owned "Tephra offline" tooltip
// while Tephra is down; the Show/Hide Dismissed toggle is on the Inbox header's menu only; and with the G16 toggle off
// there are no source rows, so no source menu at all. What Rename then does is tested in
// tests/integration/source-rename.test.ts; the wider Add/Remove menu in tests/integration/explorer-source-actions.test.ts.

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
	Platform.isMobile = false;
});

function spyRenamer(r: SourcesRig) {
	const renamer = { rename: vi.fn(async () => {}) };
	r.plugin.sourceRenamer = renamer;
	r.plugin.sourceActions = { addSource: vi.fn(async () => {}), removeSource: vi.fn() };
	return renamer;
}

/** Runs `act` and returns the Menu the shipped handler showed (undefined when none was shown). */
function menuFrom(act: () => void): Menu | undefined {
	let built: Menu | undefined;
	const show = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	});
	act();
	show.mockRestore();
	return built;
}

const header = (r: SourcesRig, name: string | null) => sourceRowEl(r.h, name)!;
const inboxHeader = (r: SourcesRig) => r.h.inboxHeader();
const rightClick = (el: HTMLElement) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
const renameItem = (menu: Menu | undefined) => menu?.items.find((item) => item.title === "Rename");

describe("Rename on a source row's menu", () => {
	it("is present and enabled on every non-vault header, and names the header's own source", async () => {
		rig = await makeSourcesRig();
		const renamer = spyRenamer(rig);
		for (const name of ["whoop", "tephra"]) {
			const item = renameItem(menuFrom(() => rightClick(header(rig!, name))));
			expect(item, name).toBeDefined();
			expect(item!.disabled).toBe(false);
			expect(item!.icon).toBe("pencil");
			item!.clickHandler!();
		}
		expect(renamer.rename.mock.calls).toEqual([["whoop"], ["tephra"]]);
	});

	it("sits between Add file from <source>… and Remove, after a separator", async () => {
		rig = await makeSourcesRig();
		spyRenamer(rig);
		const menu = menuFrom(() => rightClick(header(rig!, "whoop")));
		expect(menu!.titles()).toEqual(["Add file from whoop…", "Rename", "Remove"]);
		expect(menu!.separators).toBe(1);
	});

	it("is absent on the vault row, which has only Add file from <vault>…, no Rename, no Remove, no Return to parent", async () => {
		rig = await makeSourcesRig();
		const renamer = spyRenamer(rig);
		const menu = menuFrom(() => rightClick(header(rig!, null)));
		expect(menu).toBeDefined();
		expect(menu!.titles()).toEqual([`Add file from ${rig.app.vault.getName()}…`]);
		expect(renameItem(menu)).toBeUndefined();
		expect(renamer.rename).not.toHaveBeenCalled();
	});

	it("is disabled with Tephra offline, with the Atlas-owned 'Tephra offline' tooltip and not aria-label", async () => {
		rig = await makeSourcesRig();
		spyRenamer(rig);
		rig.daemon.down = true;
		await rig.connection.check(); // Tephra goes down; the sections stay with their last list
		expect(rig.connection.getSnapshot().state).not.toBe("online");
		const menu = menuFrom(() => rightClick(header(rig!, "whoop")));
		const item = renameItem(menu)!;
		expect(item.disabled).toBe(true);
		expect(item.dom.getAttribute("aria-label")).toBeNull();
		expect(document.querySelector(".atlas-tephra-tooltip")).toBeNull();

		document.body.appendChild(item.dom);
		item.dom.dispatchEvent(new MouseEvent("mouseenter"));
		const tip = document.querySelector<HTMLElement>(".atlas-tephra-tooltip")!;
		expect(tip.textContent).toBe("Tephra offline");
		expect(tip.parentElement).toBe(document.body);
		menu!.hide();
		expect(document.querySelector(".atlas-tephra-tooltip")).toBeNull();
		item.dom.remove();
	});

	it("is enabled again, with no tooltip, once Tephra answers", async () => {
		rig = await makeSourcesRig();
		spyRenamer(rig);
		rig.daemon.down = true;
		await rig.connection.check();
		rig.daemon.down = false;
		await rig.connection.check();
		const item = renameItem(menuFrom(() => rightClick(header(rig!, "whoop"))))!;
		expect(item.disabled).toBe(false);
		item.dom.dispatchEvent(new MouseEvent("mouseenter"));
		expect(document.querySelector(".atlas-tephra-tooltip")).toBeNull();
	});
});

describe("the Inbox header's menu is the only home of Show/Hide Dismissed", () => {
	it("the Inbox header's menu is Show Dismissed alone; no source row's menu has it (the vault's, a local source's, either)", async () => {
		rig = await makeSourcesRig();
		spyRenamer(rig);
		expect(menuFrom(() => rightClick(inboxHeader(rig!)))!.titles()).toEqual(["Show Dismissed"]);
		for (const name of [null, "whoop", "tephra"]) {
			const titles = menuFrom(() => rightClick(header(rig!, name)))!.titles();
			expect(titles, String(name)).not.toContain("Show Dismissed");
			expect(titles, String(name)).not.toContain("Hide Dismissed");
		}
	});
});

describe("a missing local source's row menu", () => {
	it("has Add file from <source>… disabled with an explanation, and Rename and Remove still enabled while online", async () => {
		rig = await makeSourcesRig();
		spyRenamer(rig);
		rig.daemon.sources = rig.daemon.sources.map((s) => (s.name === "whoop" ? { ...s, status: "missing" as const } : s));
		await rig.check();
		const menu = menuFrom(() => rightClick(header(rig!, "whoop")))!;
		expect(menu.titles()).toEqual(["Add file from whoop…", "Rename", "Remove"]);
		expect(menu.items.map((item) => item.disabled)).toEqual([true, false, false]);
		const add = menu.items[0];
		document.body.appendChild(add.dom); // Obsidian's menu is in the document while it is open
		add.dom.dispatchEvent(new MouseEvent("mouseenter"));
		expect(document.querySelector(".atlas-tephra-tooltip")!.textContent).toBe(SOURCE_MISSING_TOOLTIP);
		menu.hide();
		expect(document.querySelector(".atlas-tephra-tooltip")).toBeNull();
		add.dom.remove();
	});
});

describe("with the Tephra toggle off (G16)", () => {
	it("there are no source rows; the Inbox header's menu is only Show Dismissed", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false } });
		const renamer = spyRenamer(rig);
		expect(rig.h.panel().querySelectorAll(".atlas-row-inbox-source")).toHaveLength(0);
		const menu = menuFrom(() => rightClick(inboxHeader(rig!)));
		expect(menu!.titles()).toEqual(["Show Dismissed"]);
		expect(renameItem(menu)).toBeUndefined();
		expect(renamer.rename).not.toHaveBeenCalled();
	});

	it("the source menu handler itself gives no menu for a source row drawn before the toggle was turned off", async () => {
		rig = await makeSourcesRig();
		spyRenamer(rig);
		const whoopRow = header(rig, "whoop"); // drawn while the toggle was on, the toggle then goes off
		rig.settings.tephraEnabled = false;
		expect(menuFrom(() => rightClick(whoopRow))).toBeUndefined();
	});

	it("on mobile (Tephra can't run) the toggle counts as off: no source rows, no Rename", async () => {
		Platform.isMobile = true;
		rig = await makeSourcesRig();
		spyRenamer(rig);
		expect(rig.h.panel().querySelectorAll(".atlas-row-inbox-source")).toHaveLength(0);
		const menu = menuFrom(() => rightClick(inboxHeader(rig!)));
		expect(renameItem(menu)).toBeUndefined();
	});
});
