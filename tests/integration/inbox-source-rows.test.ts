import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App, Menu, Notice, Platform } from "obsidian";
import { AddFileSuggestModal, AtlasExplorerView } from "../../src/explorer-view";
import { HIERARCHIES_VERSION } from "../../src/hierarchies";
import AtlasPlugin from "../../src/main";
import { startFakeTephra } from "../fixtures/fake-tephra-server.mjs";
import { makeSourcesRig, sectionEl, sectionRows, sourceRowEl, type SourcesRig } from "../sources-explorer-fixture";

// The real plugin's connection factory (`createConnection`) names these two; they go to the fake Tephra over HTTP
// and to no push channel. Everything else on the way is the real code.
const network = vi.hoisted(() => ({ down: false }));
vi.mock("../../src/tephra-request-obsidian", () => ({
	obsidianTephraRequest: async ({ url, method, headers, body }: { url: string; method: string; headers: Record<string, string>; body: string }) => {
		if (network.down) throw new Error("connect ECONNREFUSED 127.0.0.1:4812"); // Tephra stopped
		const response = await fetch(url, { method, headers, body });
		return { status: response.status, text: await response.text() };
	},
}));
vi.mock("../../src/tephra-socket-node", () => ({ openNodeWebSocket: async () => ({ kind: "open", handle: { close: () => {} } }) }));

/** `INBOX_ROW_HEIGHT` in explorer-view.ts: every Inbox row is this tall, source rows included. */
const INBOX_ROW_HEIGHT = 28;

// Atlas-28 PR-1 (G1, G2, G3, G4, G8, E3, E7, F5): the Inbox as one section whose root rows are the vault and the
// Tephra sources. The real `AtlasExplorerView`, `UnitIndex`, `ViewsManager` and `TephraConnection` over the sources
// fixture vault and a fake Tephra answering over HTTP. The fold state is the rig's stand-in for the plugin's
// `expandedInboxSources` (what the real store does is tests/unit/inbox-source-fold.test.ts).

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

const rootRows = (r: SourcesRig) => [...r.h.panel().querySelectorAll<HTMLElement>(".atlas-row-inbox-source")];
const rootNames = (r: SourcesRig) => rootRows(r).map((el) => el.querySelector(".atlas-row-text")?.textContent);
const spacerHeight = (r: SourcesRig) => parseFloat(r.h.panel().querySelector<HTMLElement>(".atlas-inbox-spacer")!.style.height);
const drawn = (r: SourcesRig) => [...r.h.panel().querySelectorAll<HTMLElement>(".atlas-inbox-spacer > .atlas-row")].sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top));
const setVaultName = async (r: SourcesRig, name: string) => {
	(r.app.vault as unknown as { name: string }).name = name;
	await r.h.render();
};
const tephraCalls = (r: SourcesRig) => r.daemon.requests.length;

describe("G2: one Inbox section, the sources are its root rows", () => {
	it("one Inbox header with the This view/Global toggle and a count of the root rows; no per-source sections or headers", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		await setVaultName(rig, "Atlas Vault");
		expect(rig.h.panel().querySelectorAll(".atlas-explorer-scroll > .atlas-inbox")).toHaveLength(1);
		expect(rig.h.panel().querySelectorAll(".atlas-inbox > .atlas-section-header")).toHaveLength(1);
		expect(rig.h.panel().querySelectorAll(".atlas-inbox-source")).toHaveLength(0);
		const header = rig.h.inboxHeader();
		expect([...header.querySelectorAll(".atlas-inbox-mode-btn")].map((el) => el.textContent)).toEqual(["This view", "Global"]);
		expect(header.querySelector(".atlas-count-badge")?.textContent).toBe("3"); // Atlas Vault, tephra, whoop
		expect(rootNames(rig)).toEqual(["Atlas Vault", "tephra", "whoop"]);
	});

	it("the Inbox's right-click menu still offers Show/Hide Dismissed", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		let menu: Menu | undefined;
		vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			menu = this;
		});
		rig.h.inboxHeader().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		expect(menu?.items.map((item) => item.title)).toEqual(["Show Dismissed"]);
	});

	it("the removed machinery is gone from the source: no `stickyEls.sources`, no `createInboxDrawGroup`", () => {
		const source = readFileSync(join(__dirname, "..", "..", "src", "explorer-view.ts"), "utf8");
		expect(source).not.toMatch(/createInboxDrawGroup|InboxDrawGroup/);
		expect(source).not.toMatch(/stickyEls\.sources/);
	});

	it("the Inbox's + menu offers the ways to add a source and no Add file…", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		let menu: Menu | undefined;
		vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
			menu = this;
		});
		rig.h.inboxHeader().querySelector<HTMLElement>(".atlas-inbox-add-btn")!.click();
		expect(menu?.items.map((item) => item.title)).toEqual(["Add source…", "Add GitHub repo…", "Add Google Drive folder…"]);
	});
});

describe("G3: A-Z across the vault and the sources", () => {
	const sources = ["zeta", "alpha", "tephra"].map((name) => ({ name, path: `/${name}`, status: "online" }));
	const units = { zeta: [], alpha: [], tephra: [] };

	it("sorts by display name, case-insensitively, the vault under its own name, whatever Inbox sort mode is on", async () => {
		rig = await makeSourcesRig({ expanded: [], sources, units });
		await setVaultName(rig, "Mango");
		expect(rootNames(rig)).toEqual(["alpha", "Mango", "tephra", "zeta"]);
		rig.h.panel().querySelector<HTMLElement>('.atlas-toolbar-btn[aria-label="Sort: manual / A–Z"]')!.click();
		await rig.settle();
		expect(rootNames(rig)).toEqual(["alpha", "Mango", "tephra", "zeta"]);
	});

	it("a lower-case vault name sorts among the sources by its letters, not first or last", async () => {
		rig = await makeSourcesRig({ expanded: [], sources, units });
		await setVaultName(rig, "beta");
		expect(rootNames(rig)).toEqual(["alpha", "beta", "tephra", "zeta"]);
	});

	it("a source named exactly like the vault sorts after the vault row", async () => {
		rig = await makeSourcesRig({ expanded: [], sources: [{ name: "tephra", path: "/t", status: "online" }], units: { tephra: [] } });
		await setVaultName(rig, "tephra");
		expect(rootNames(rig)).toEqual(["tephra", "tephra"]);
		expect(rootRows(rig).map((el) => el.dataset.sourceKey)).toEqual(["inbox", "source:tephra"]);
	});

	it("a source called `Notes` (the vault's own key) never makes a second vault row", async () => {
		rig = await makeSourcesRig({ expanded: [], sources: [{ name: "Notes", path: "/n", status: "online" }, { name: "tephra", path: "/t", status: "online" }], units: { tephra: [] } });
		await setVaultName(rig, "Vault");
		expect(rootRows(rig).map((el) => el.dataset.sourceKey)).toEqual(["source:tephra", "inbox"]);
	});
});

describe("G4/G8: collapsed by default, 1-layer unfold in one 28px list", () => {
	it("every source starts collapsed, the vault's included: the list is the root rows alone", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		expect(rootRows(rig)).toHaveLength(3);
		expect(rootRows(rig).every((el) => el.getAttribute("aria-expanded") === "false")).toBe(true);
		expect(drawn(rig)).toHaveLength(3);
		expect(spacerHeight(rig)).toBe(3 * INBOX_ROW_HEIGHT);
		expect(INBOX_ROW_HEIGHT).toBe(28);
	});

	it("clicking a source row unfolds one layer under it, indented, 28px apart, with no second layer", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		sourceRowEl(rig.h, "tephra")!.click();
		await rig.settle();
		expect(rig.fold.expanded.has("tephra")).toBe(true);
		expect(sourceRowEl(rig.h, "tephra")!.getAttribute("aria-expanded")).toBe("true");
		// the vault (folded), tephra and its five top-level entries, whoop (folded)
		expect(spacerHeight(rig)).toBe((3 + 5) * INBOX_ROW_HEIGHT);
		const rows = drawn(rig);
		expect(rows.map((el) => parseFloat(el.style.top))).toEqual(rows.map((_, i) => i * INBOX_ROW_HEIGHT));
		const under = sectionRows(sectionEl(rig.h, "tephra"));
		expect(under).toEqual(["Cargo", "README", "crates", "docs", "scripts"]);
		for (const el of sectionEl(rig.h, "tephra").rows) expect(el.classList.contains("atlas-row-inbox-child")).toBe(true);
		for (const el of rootRows(rig)) expect(el.classList.contains("atlas-row-inbox-child")).toBe(false);
		// a folder under a source stays a module row: nothing of its inside is listed
		expect(rows.some((el) => (el.dataset.selectKey ?? "").includes("Sources/tephra/crates/"))).toBe(false);
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("false");
	});

	it("the chevron and the row both toggle; a second click folds it again", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		sourceRowEl(rig.h, "whoop")!.querySelector<HTMLElement>(".atlas-chevron")!.click();
		await rig.settle();
		expect(sectionEl(rig.h, "whoop").rows).toHaveLength(2);
		sourceRowEl(rig.h, "whoop")!.click();
		await rig.settle();
		expect(sectionEl(rig.h, "whoop").rows).toHaveLength(0);
		expect(rig.fold.expanded.has("whoop")).toBe(false);
	});

	it("unfolding the vault row lists the vault's own top-level units under it", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		sourceRowEl(rig.h, null)!.click();
		await rig.settle();
		expect(rig.fold.expanded.has("notes")).toBe(true);
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["Leg Day", "README", "Weekly Review"]);
	});

	it("rapid repeated clicks end deterministically: five clicks unfold it once, with no row listed twice", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		for (let i = 0; i < 5; i++) sourceRowEl(rig.h, "tephra")!.click();
		await rig.settle();
		await rig.settle();
		expect(rig.fold.expanded.has("tephra")).toBe(true);
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toEqual(["Cargo", "README", "crates", "docs", "scripts"]);
		const keys = drawn(rig).map((el) => el.dataset.selectKey ?? el.dataset.sourceKey);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it("a source that appears later (added, promoted) is collapsed, and the others keep their fold", async () => {
		rig = await makeSourcesRig({ expanded: ["tephra"], sources: [{ name: "tephra", path: "/t", status: "online" }] });
		rig.daemon.sources = [...rig.daemon.sources, { name: "whoop", path: "/w", status: "online" }];
		await rig.push();
		expect(rootNames(rig).length).toBe(3);
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("false");
		expect(sourceRowEl(rig.h, "tephra")!.getAttribute("aria-expanded")).toBe("true");
	});

	it("the fold persists across a reopen: what the store holds starts the next pane unfolded", async () => {
		rig = await makeSourcesRig({ expanded: [] });
		sourceRowEl(rig.h, "tephra")!.click();
		await rig.settle();
		const saved = [...rig.fold.expanded];
		await rig.teardown();
		rig = await makeSourcesRig({ expanded: saved });
		expect(sourceRowEl(rig.h, "tephra")!.getAttribute("aria-expanded")).toBe("true");
		expect(sourceRowEl(rig.h, "whoop")!.getAttribute("aria-expanded")).toBe("false");
		expect(sectionRows(sectionEl(rig.h, "tephra"))).toHaveLength(5);
	});

	it("a source row's missing flag is in the paint signature: a source far below the window repaints when it goes missing", async () => {
		const many = Array.from({ length: 200 }, (_, i) => ({ name: `f${String(i).padStart(3, "0")}.md`, kind: "markdown" as const }));
		rig = await makeSourcesRig({
			expanded: ["aaa"],
			sources: [{ name: "aaa", path: "/a", status: "online" }, { name: "zzz", path: "/z", status: "online" }],
			units: { aaa: many, zzz: [] },
		});
		rig.h.setViewportHeight(300);
		await setVaultName(rig, "Vault");
		const scrollTo = (top: number) => rig!.h.scrollTo(top);
		const bottom = spacerHeight(rig) - 300;
		scrollTo(bottom);
		expect(sourceRowEl(rig.h, "zzz")!.textContent).not.toContain("(missing)");
		scrollTo(0);
		rig.daemon.sources = rig.daemon.sources.map((s) => (s.name === "zzz" ? { ...s, status: "missing" } : s));
		await rig.check();
		await rig.settle();
		scrollTo(bottom);
		expect(sourceRowEl(rig.h, "zzz")!.textContent).toContain("(missing)");
	});
});

describe("E3: before the first Tephra answer", () => {
	it("the vault is already a root row, honouring its fold; the answer adds the other rows with no flat-list flash", async () => {
		rig = await makeSourcesRig({ expanded: ["notes"] });
		let answer!: () => void;
		rig.daemon.gate = new Promise<void>((resolve) => (answer = () => { rig!.daemon.gate = null; resolve(); }));
		release = answer;
		rig.connection.stop();
		rig.connection.start(); // unchecked again, its first source.list held
		await rig.settle();
		expect(rig.connection.getSnapshot()).toMatchObject({ checked: false });
		expect(rootRows(rig).map((el) => el.dataset.sourceKey)).toEqual(["inbox"]);
		expect(sourceRowEl(rig.h, null)!.getAttribute("aria-expanded")).toBe("true");
		expect(sectionRows(sectionEl(rig.h, null))).toEqual(["Leg Day", "README", "Weekly Review"]);
		expect(rig.h.panel().querySelectorAll(".atlas-row-inbox-child")).toHaveLength(3);

		answer();
		await rig.connection.check();
		await rig.settle();
		expect(rootRows(rig).map((el) => el.dataset.sourceKey)).toEqual(["inbox", "source:tephra", "source:whoop"].sort((a, b) => (a === "inbox" ? -1 : b === "inbox" ? 1 : a.localeCompare(b))));
		expect(sourceRowEl(rig.h, null)!.getAttribute("aria-expanded")).toBe("true");
		expect(sourceRowEl(rig.h, "tephra")!.getAttribute("aria-expanded")).toBe("false");
	});
});

describe("E7: a large source costs nothing while folded", () => {
	const big = Array.from({ length: 5000 }, (_, i) => ({ name: `item-${String(i).padStart(4, "0")}.md`, kind: "markdown" as const }));
	const bigRig = () => makeSourcesRig({ expanded: [], sources: [{ name: "big", path: "/b", status: "online" }], units: { big } });
	const resolvedUnder = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([ref]) => ((ref as { path?: string }).path ?? "").startsWith("Sources/big/")).length;

	it("an unfiltered render resolves none of a folded 5,000-unit source's rows, and counts them on its row", async () => {
		rig = await bigRig();
		const resolve = vi.spyOn(AtlasExplorerView.prototype as unknown as { resolveRef: (ref: unknown) => Promise<unknown> }, "resolveRef");
		await rig.h.render();
		expect(resolvedUnder(resolve)).toBe(0);
		expect(sourceRowEl(rig.h, "big")!.querySelector(".atlas-count-badge")?.textContent).toBe("5000");
		expect(drawn(rig)).toHaveLength(2); // the vault's root row and the source's
	});

	it("unfolding it draws only the window at 28px, and the list is as tall as every row", async () => {
		rig = await bigRig();
		rig.h.setViewportHeight(300);
		sourceRowEl(rig.h, "big")!.click();
		await rig.settle();
		expect(spacerHeight(rig)).toBe((2 + 5000) * INBOX_ROW_HEIGHT);
		const rows = drawn(rig);
		expect(rows.length).toBeLessThan(60);
		expect(rows.length).toBeGreaterThan(5);
		expect(rows.every((el) => parseFloat(el.style.top) % INBOX_ROW_HEIGHT === 0)).toBe(true);
	});
});

describe("G1/F5: Tephra off and mobile are the flat vault Inbox, with no Tephra call", () => {
	it("toggle off: no source rows, the vault's units flat, the + goes straight to Add file, Tephra not asked", async () => {
		rig = await makeSourcesRig({ settings: { tephraEnabled: false } });
		const before = tephraCalls(rig);
		const call = vi.spyOn(rig.connection, "call");
		await rig.h.render();
		expect(rootRows(rig)).toHaveLength(0);
		expect(rig.h.panel().querySelector(".atlas-inbox-child, .atlas-row-inbox-child")).toBeNull();
		expect(sectionRows(sectionEl(rig.h, "inbox"))).toEqual([]);
		// the vault's own `Sources/` folder is an ordinary unit while Tephra is off
		expect(drawn(rig).map((el) => el.querySelector(".atlas-row-text")?.textContent)).toEqual(["Leg Day", "README", "Weekly Review", "Sources"]);
		expect(rig.h.inboxHeader().querySelector(".atlas-count-badge")?.textContent).toBe("4");

		const menu = vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(() => {});
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		rig.h.inboxHeader().querySelector<HTMLElement>(".atlas-inbox-add-btn")!.click();
		expect(menu).not.toHaveBeenCalled();
		expect(open).toHaveBeenCalledTimes(1);
		expect(call).not.toHaveBeenCalled();
		expect(tephraCalls(rig)).toBe(before);
	});

	it("mobile: the same, with the toggle on", async () => {
		Platform.isMobile = true;
		rig = await makeSourcesRig();
		const before = tephraCalls(rig);
		const call = vi.spyOn(rig.connection, "call");
		await rig.h.render();
		expect(rootRows(rig)).toHaveLength(0);
		expect(drawn(rig)).toHaveLength(4); // the flat vault Inbox: three notes and the Sources folder
		const open = vi.spyOn(AddFileSuggestModal.prototype, "open").mockImplementation(() => {});
		rig.h.inboxHeader().querySelector<HTMLElement>(".atlas-inbox-add-btn")!.click();
		expect(open).toHaveBeenCalledTimes(1);
		expect(call).not.toHaveBeenCalled();
		expect(tephraCalls(rig)).toBe(before);
	});
});

/** The real `AtlasPlugin` surface the wiring cases use (`persistNow` is private on the class). */
interface PluginLike {
	onload(): Promise<void>;
	onunload(): void;
	persistNow(): Promise<void>;
	isInboxSourceExpanded(key: string): boolean;
	setInboxSourceExpanded(key: string, expanded: boolean): void;
	sourceActions: { removeSource(name: string): void };
	sourcePromoter: { returnToParent(name: string): Promise<void> };
	sourcesFolder: { whenIdle(): Promise<void> };
	tephraController: { getConnection(): { getSnapshot(): { state: string; sources: unknown[] }; check(): Promise<void> } | null };
}
interface WiredPlugin {
	plugin: PluginLike;
	daemon: { sources: Array<{ name: string; path: string; status: string }>; methods: string[] };
	/** Tephra stopped: every request fails as a refused connection does. */
	setDown(down: boolean): void;
	readonly notices: string[];
	saved: Array<Record<string, unknown>>;
	check(): Promise<void>;
	teardown(): Promise<void>;
}
const settleTephra = async () => {
	for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setTimeout(resolve, 5));
};

/**
 * Runs the real `AtlasPlugin.onload` with the Tephra toggle on, against a fake Tephra on an ephemeral port (token in a
 * temp `XDG_DATA_HOME`, vault in a temp dir). `expanded`: the fold keys saved in data.json. `promoted`: sources rooted
 * inside the vault (promoted folders). `keepListed`: sources `source.unregister` / `source.unpromote` answer OK for but
 * go on listing, so only the plugin's own forgetting can drop their key. `refuse`: a method Tephra answers with an error.
 */
async function wirePlugin(options: { expanded: string[]; promoted?: string[]; keepListed?: string[]; refuse?: string }): Promise<WiredPlugin> {
	const dir = mkdtempSync(join(tmpdir(), "atlas-wired-plugin-"));
	const vault = join(dir, "vault");
	mkdirSync(vault, { recursive: true });
	mkdirSync(join(dir, "tephra"), { recursive: true });
	writeFileSync(join(dir, "tephra", "token"), "d".repeat(64));
	const savedXdg = process.env.XDG_DATA_HOME;
	process.env.XDG_DATA_HOME = dir;

	const daemon: WiredPlugin["daemon"] = {
		sources: [
			{ name: "tephra", path: join(dir, "ext", "tephra"), status: "online" },
			{ name: "whoop", path: join(dir, "ext", "whoop"), status: "online" },
			...(options.promoted ?? []).map((name) => ({ name, path: join(vault, "Projects", name), status: "online" })),
		],
		methods: [],
	};
	network.down = false;
	const answer = (method: string) => (params: unknown) => {
		const { name } = params as { name: string };
		daemon.methods.push(method);
		if (options.refuse === method) return { error: { code: -32000, message: "refused for the test" } };
		if (!options.keepListed?.includes(name)) daemon.sources = daemon.sources.filter((s) => s.name !== name);
		return { result: method === "source.unpromote" ? { status: "applied", deferred: 0 } : null };
	};
	const fake = await startFakeTephra({
		port: 0,
		tokenFile: join(dir, "tephra", "token"),
		sources: (() => daemon.sources) as never,
		units: {},
		methods: { "source.unregister": answer("source.unregister"), "source.unpromote": answer("source.unpromote") },
	});

	const app = new App();
	const workspace = app.workspace as unknown as Record<string, unknown>;
	workspace.on ??= vi.fn(() => ({}));
	workspace.getActiveFile ??= () => null; // the backlinks section reads it after each graph sync
	const saved: Array<Record<string, unknown>> = [];
	const plugin = new (AtlasPlugin as unknown as new (app: App, manifest: unknown) => PluginLike & Record<string, unknown>)(app, { id: "atlas", dir: ".obsidian/plugins/atlas" });
	for (const name of ["register", "registerEvent", "registerView", "addCommand", "registerEditorExtension", "registerEditorSuggest", "registerMarkdownPostProcessor", "addSettingTab", "registerDomEvent", "registerInterval"]) {
		if (!plugin[name]) plugin[name] = vi.fn();
	}
	Object.assign(plugin, {
		app,
		getVaultBasePath: () => vault,
		loadData: async () => ({
			settings: { tephraEnabled: true, tephraUrl: `http://127.0.0.1:${fake.port}/rpc`, replaceNativeExplorerOnStartup: false },
			expandedInboxSources: options.expanded,
			hierarchiesVersion: HIERARCHIES_VERSION, // an install already upgraded to hierarchies: the one-time upgrade (and its backup) is not under test here
		}),
		saveData: async (data: Record<string, unknown>) => void saved.push(data),
	});
	Notice.reset();
	await plugin.onload();
	const connection = () => plugin.tephraController.getConnection()!;
	await vi.waitFor(() => expect(connection().getSnapshot().state).toBe("online"));
	return {
		plugin,
		daemon,
		setDown: (down) => void (network.down = down),
		get notices() {
			return Notice.instances.map((n) => n.message);
		},
		saved,
		check: () => connection().check(),
		teardown: async () => {
			document.querySelectorAll(".modal-container").forEach((el) => el.remove());
			network.down = false;
			plugin.onunload();
			connection()?.stop?.();
			// A Sources/ sync may still be writing into the temp vault; removing it first made that sync fail with ENOENT
			// and its notice (a global list) landed in the next test's `notices`.
			await plugin.sourcesFolder.whenIdle();
			await fake.close();
			if (savedXdg === undefined) delete process.env.XDG_DATA_HOME;
			else process.env.XDG_DATA_HOME = savedXdg;
			rmSync(dir, { recursive: true, force: true }); // only the temp dir this made
		},
	};
}

// Atlas-28 (G4): a source's fold key follows the source's life. The wiring is in `AtlasPlugin.onload` and its Tephra
// connection factory (`onSourceRemoved`, `onSourceReturned`, `connection.onCheck` -> `pruneInboxSources`), so these
// cases run the real `onload`: the real controller builds the real connection, `SourceActions` and `SourcePromoter`
// talk to a fake Tephra over HTTP, and the explorer's own fold toggle is the plugin's `setInboxSourceExpanded`.
// Stand-ins: Obsidian (the shared mock), the Tephra daemon and its push channel, and the confirm dialog's click.
describe("G4: the fold key goes with the source (real plugin wiring)", () => {
	let wired: WiredPlugin | null = null;
	afterEach(async () => {
		await wired?.teardown();
		wired = null;
	});

	const unfold = (w: WiredPlugin, ...keys: string[]) => keys.forEach((key) => w.plugin.setInboxSourceExpanded(key, true));
	const expandedKeys = (w: WiredPlugin, ...keys: string[]) => keys.filter((key) => w.plugin.isInboxSourceExpanded(key));
	const confirmWith = async (label: string) => {
		const buttons = [...document.querySelectorAll<HTMLButtonElement>(".modal button")];
		const target = buttons.find((b) => b.textContent === label);
		expect(target, `a "${label}" button in the open dialog`).toBeDefined();
		target!.click();
		await vi.waitFor(() => expect(document.querySelector(".modal")).toBeNull());
	};
	const cancelDialog = () => [...document.querySelectorAll<HTMLButtonElement>(".modal button")].find((b) => b.textContent === "Cancel")!.click();

	it("Remove: the key stays while the dialog is open and when it is cancelled, and goes once the removal succeeds", async () => {
		wired = await wirePlugin({ expanded: ["notes", "tephra", "whoop"], keepListed: ["whoop"] });
		wired.plugin.sourceActions.removeSource("whoop");
		expect(document.querySelector(".modal")?.textContent).toContain("Remove source whoop?");
		expect(expandedKeys(wired, "notes", "tephra", "whoop")).toEqual(["notes", "tephra", "whoop"]);
		cancelDialog();
		await settleTephra();
		expect(wired.daemon.methods.filter((m) => m === "source.unregister")).toEqual([]);
		expect(expandedKeys(wired, "whoop")).toEqual(["whoop"]);

		wired.plugin.sourceActions.removeSource("whoop");
		await confirmWith("Remove");
		await vi.waitFor(() => expect(wired!.daemon.methods).toContain("source.unregister"));
		// Tephra's list still names whoop (stale), so only `onSourceRemoved` can have dropped the key.
		await vi.waitFor(() => expect(expandedKeys(wired!, "whoop")).toEqual([]));
		expect(expandedKeys(wired, "notes", "tephra")).toEqual(["notes", "tephra"]);
	});

	it("Remove refused by Tephra: the key stays", async () => {
		wired = await wirePlugin({ expanded: ["whoop"], refuse: "source.unregister" });
		wired.plugin.sourceActions.removeSource("whoop");
		await confirmWith("Remove");
		await vi.waitFor(() => expect(wired!.daemon.methods).toContain("source.unregister"));
		await settleTephra();
		expect(wired.notices).toEqual([expect.stringContaining("couldn't remove whoop")]);
		expect(expandedKeys(wired, "whoop")).toEqual(["whoop"]);
	});

	it("Return to parent: the key stays until Tephra has unpromoted the source, then goes", async () => {
		wired = await wirePlugin({ expanded: ["notes", "docs"], promoted: ["docs"], keepListed: ["docs"] });
		const done = wired.plugin.sourcePromoter.returnToParent("docs");
		await vi.waitFor(() => expect(document.querySelector(".modal")).not.toBeNull());
		expect(expandedKeys(wired, "notes", "docs")).toEqual(["notes", "docs"]);
		await confirmWith("Return");
		await done;
		expect(wired.daemon.methods).toContain("source.unpromote");
		await settleTephra();
		// Tephra's list still names docs (stale), so only `onSourceReturned` can have dropped the key.
		expect(expandedKeys(wired, "notes", "docs")).toEqual(["notes"]);
	});

	it("Return to parent cancelled, or refused by Tephra: the key stays", async () => {
		wired = await wirePlugin({ expanded: ["docs"], promoted: ["docs"], refuse: "source.unpromote" });
		const cancelled = wired.plugin.sourcePromoter.returnToParent("docs");
		await vi.waitFor(() => expect(document.querySelector(".modal")).not.toBeNull());
		cancelDialog();
		await cancelled;
		expect(wired.daemon.methods).not.toContain("source.unpromote");
		expect(expandedKeys(wired, "docs")).toEqual(["docs"]);

		const refused = wired.plugin.sourcePromoter.returnToParent("docs");
		await vi.waitFor(() => expect(document.querySelector(".modal")).not.toBeNull());
		await confirmWith("Return");
		await refused;
		expect(wired.daemon.methods).toContain("source.unpromote");
		expect(expandedKeys(wired, "docs")).toEqual(["docs"]);
	});

	it("an online check that no longer lists a source prunes its key; the vault's key and the listed sources' keys stay", async () => {
		wired = await wirePlugin({ expanded: ["notes", "tephra", "whoop", "ghost"] });
		await settleTephra();
		// the first online check already dropped `ghost`, which was never listed
		expect(expandedKeys(wired, "notes", "tephra", "whoop", "ghost")).toEqual(["notes", "tephra", "whoop"]);
		wired.daemon.sources = wired.daemon.sources.filter((s) => s.name !== "whoop");
		await wired.check();
		expect(expandedKeys(wired, "notes", "tephra", "whoop")).toEqual(["notes", "tephra"]);
	});

	it("an offline check (Tephra down) prunes nothing, and the keys are still there when it comes back", async () => {
		wired = await wirePlugin({ expanded: ["notes", "tephra", "whoop"] });
		await settleTephra();
		wired.setDown(true);
		await wired.check();
		expect(wired.plugin.tephraController.getConnection()!.getSnapshot()).toMatchObject({ state: "offline", sources: [] });
		expect(expandedKeys(wired, "notes", "tephra", "whoop")).toEqual(["notes", "tephra", "whoop"]);
		wired.setDown(false);
		await wired.check();
		expect(expandedKeys(wired, "notes", "tephra", "whoop")).toEqual(["notes", "tephra", "whoop"]);
	});

	it("a prune is saved: the plugin writes the shorter list to data.json", async () => {
		wired = await wirePlugin({ expanded: ["tephra", "whoop"] });
		await settleTephra();
		wired.daemon.sources = wired.daemon.sources.filter((s) => s.name !== "whoop");
		await wired.check();
		await wired.plugin.persistNow();
		expect(wired.saved.at(-1)?.expandedInboxSources).toEqual(["tephra"]);
	});
});
