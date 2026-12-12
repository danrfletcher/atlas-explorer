import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Platform } from "obsidian";
import { SOURCE_MISSING_TOOLTIP } from "../../src/menu-item-tooltip";
import { makeSourcesRig, sourceRowEl, type FakeSourceRow, type SourcesRig } from "../sources-explorer-fixture";
import { fixture } from "../remote-fixtures";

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

// PR-2 (F6): a promoted GitHub or Drive source's header keeps "Cache downloaded files" (its cache flag is its own), next
// to "Return to parent"; it still has no Rename and no Remove (those belong to a `Sources/<name>` link it does not have).
// A promoted local folder has nothing to cache.
describe("a promoted source's header menu", () => {
	const TEPHRA_DIR = "/home/user/Developer/Tephra";
	const github = (name: string, path: string, over: Record<string, unknown> = {}): FakeSourceRow => ({ ...fixture("source-list-row-github-active").row, name, path, ...over }) as FakeSourceRow;

	async function promotedRig(atlasOver: Record<string, unknown> = {}) {
		const calls: unknown[] = [];
		rig = await makeSourcesRig({
			remoteServices: true,
			promote: { vaultPath: "/Users/dan/Vault" },
			settings: { tephraRemoteParents: { atlas: { parent: "github", folder: "danrfletcher/atlas" } } },
			sources: [
				{ name: "tephra", path: TEPHRA_DIR, status: "online" },
				{ name: "docs", path: `${TEPHRA_DIR}/docs`, status: "online" },
				github("github", "github:@account"),
				github("atlas", "github:danrfletcher/atlas", atlasOver),
			],
			units: { tephra: [], docs: [], github: [], atlas: [] },
			methods: { "source.set_cache": (params) => (calls.push(params), { result: { cache: (params as { cache: boolean }).cache, was: true } }) },
		});
		return calls;
	}

	it("a promoted remote source: Return to parent and a checkmarked Cache downloaded files; no Rename, no Remove", async () => {
		await promotedRig({ cache: true });
		const menu = menuFrom(() => rightClick(header(rig!, "atlas")))!;
		expect(menu.titles()).toEqual(["Add file from atlas…", "Return to parent", "Cache downloaded files"]);
		const cache = menu.items.find((item) => item.title === "Cache downloaded files")!;
		expect(cache.checked).toBe(true);
		expect(cache.disabled).toBe(false);
		expect(menu.items.find((item) => item.title === "Return to parent")!.disabled).toBe(false);
	});

	it("the checkmark follows that source's own flag, not the parent's", async () => {
		await promotedRig({ cache: false });
		const atlas = menuFrom(() => rightClick(header(rig!, "atlas")))!.items.find((item) => item.title === "Cache downloaded files")!;
		const parent = menuFrom(() => rightClick(header(rig!, "github")))!.items.find((item) => item.title === "Cache downloaded files")!;
		expect(atlas.checked).toBe(false);
		expect(parent.checked).toBe(true);
	});

	it("clicking it sends source.set_cache for the promoted source's own name, switching the flag, and re-checks", async () => {
		const calls = await promotedRig({ cache: true });
		menuFrom(() => rightClick(header(rig!, "atlas")))!.items.find((item) => item.title === "Cache downloaded files")!.clickHandler!();
		await vi.waitFor(() => expect(calls).toEqual([{ name: "atlas", cache: false }]));
		expect(rig!.daemon.requests.filter((r) => r.method === "source.set_cache")).toHaveLength(1);
	});

	it("offline it is disabled with the Atlas-owned tooltip and sends nothing", async () => {
		const calls = await promotedRig();
		rig!.daemon.down = true;
		await rig!.check();
		const item = menuFrom(() => rightClick(header(rig!, "atlas")))!.items.find((i) => i.title === "Cache downloaded files")!;
		expect(item.disabled).toBe(true);
		item.clickHandler?.();
		await rig!.settle();
		expect(calls).toEqual([]);
	});

	it("a promoted local folder has Return to parent and no Cache downloaded files, no Rename, no Remove", async () => {
		await promotedRig();
		const menu = menuFrom(() => rightClick(header(rig!, "docs")))!;
		expect(menu.titles()).toEqual(["Add file from docs…", "Return to parent"]);
	});

	it("the whole-account source itself (not promoted) keeps Rename, Cache downloaded files and Remove, and no Return to parent", async () => {
		await promotedRig();
		spyRenamer(rig!);
		const menu = menuFrom(() => rightClick(header(rig!, "github")))!;
		expect(menu.titles()).toEqual(["Add file from github…", "Rename", "Cache downloaded files", "Remove"]);
	});
});
