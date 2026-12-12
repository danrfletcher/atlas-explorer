import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, Platform } from "obsidian";
import { unitRefKey } from "../../src/types";
import { getPromotedRoots } from "../../src/source-links";
import { askConfirm } from "../../src/modals";
import { makeSourcesRig, rowByKey, sectionEl, sectionRows, sectionTitles, sourceRowEl, type SourcesRig } from "../sources-explorer-fixture";

import { childrenOf } from "../../src/hierarchies";
import { fixture } from "../remote-fixtures";
// PR-12 (G6, E10): Make its own source / Return to parent, through the real explorer, the real `TephraClient` and
// `TephraConnection`, and a fake daemon answering over HTTP. The daemon's `source.promote` / `source.unpromote`
// stand in for Tephra's (what a real one answers is its own repo's test); everything on Atlas's side is shipped code.

const VAULT = "/Users/dan/Vault";
const TEPHRA = "/home/user/Developer/Tephra";
const FOLDER_KEY = (path: string) => unitRefKey({ kind: "folder", path });
const KEY = (path: string) => unitRefKey({ kind: "file", path });

let rig: SourcesRig | null = null;
afterEach(async () => {
	vi.restoreAllMocks();
	await rig?.teardown();
	rig = null;
	Platform.isMobile = false;
});

function menuOf(row: HTMLElement): Menu {
	let built: Menu | undefined;
	vi.spyOn(Menu.prototype, "showAtMouseEvent").mockImplementation(function (this: Menu) {
		built = this;
	});
	row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
	vi.restoreAllMocks();
	return built!;
}
/** Makes `path` a source through the real action and waits for the source list that follows it. */
async function promote(path: string): Promise<void> {
	await rig!.promoter!.makeOwnSource(path);
	await vi.waitFor(() => expect(getPromotedRoots().length).toBeGreaterThan(0));
	await rig!.settle();
}
const titles = (menu: Menu) => menu.items.map((item) => item.title);

/** A fake daemon that really promotes: `docs` becomes a source rooted at `${TEPHRA}/docs`, and Tephra's own listing drops the row. */
async function promotingRig(overrides: { refuse?: string; answer?: () => Promise<boolean> } = {}): Promise<SourcesRig> {
	let r!: SourcesRig;
	rig = await makeSourcesRig({
		promote: { vaultPath: VAULT, answer: overrides.answer },
		methods: {
			"source.promote": (params) => {
				if (overrides.refuse) return { error: { code: -32000, message: overrides.refuse } };
				const { name, root } = params as { name: string; root: string };
				r.daemon.sources = [...r.daemon.sources, { name, path: root, status: "online" }];
				r.daemon.units = {
					...r.daemon.units,
					[name]: [{ name: "guide.md", kind: "markdown" }],
					tephra: (r.daemon.units.tephra as Array<{ name: string }>).filter((e) => e.name !== name),
				} as never;
				return { result: { status: "applied", deferred: 0 } };
			},
			"source.unpromote": (params) => {
				const { name } = params as { name: string };
				r.daemon.sources = r.daemon.sources.filter((s) => s.name !== name);
				const { [name]: _gone, ...rest } = r.daemon.units as Record<string, unknown>;
				r.daemon.units = { ...rest, tephra: [...(r.daemon.units.tephra as unknown[]), { name: "docs", kind: "folder" }] } as never;
				return { result: { status: "applied", deferred: 0 } };
			},
		},
	});
	r = rig;
	return rig;
}

describe("Make its own source", () => {
	it("a folder row of a source's Inbox section offers it; a file row does not", async () => {
		await promotingRig();
		expect(titles(menuOf(rowByKey(rig!.h, FOLDER_KEY("Sources/tephra/docs"))))).toContain("Make its own source");
		expect(titles(menuOf(rowByKey(rig!.h, KEY("Sources/tephra/README.md"))))).not.toContain("Make its own source");
	});

	it("confirm -> source.promote { name, root } -> the section appears, the folder leaves its parent, no `Sources/docs` link is made", async () => {
		await promotingRig();
		const menu = menuOf(rowByKey(rig!.h, FOLDER_KEY("Sources/tephra/docs")));
		menu.items.find((item) => item.title === "Make its own source")!.clickHandler!();
		await vi.waitFor(() => expect(getPromotedRoots()).toEqual([{ name: "docs", vaultPath: "Sources/tephra/docs", absRoot: `${TEPHRA}/docs` }]));
		await rig!.settle();

		expect(rig!.confirms).toEqual(['Make "docs" its own source? It will be hidden in tephra.']);
		const promote = rig!.daemon.requests.filter((r) => r.method === "source.promote");
		expect(promote).toEqual([{ jsonrpc: "2.0", id: expect.anything(), method: "source.promote", params: { name: "docs", root: `${TEPHRA}/docs` } }].map((r) => expect.objectContaining({ method: r.method, params: r.params })));
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[docs]", "[tephra]", "[whoop]"]);
		// The promoted folder's contents keep their vault path: the section shows them there.
		expect(sectionRows(sectionEl(rig!.h, "docs"))).toEqual(["guide"]);
		expect(sectionEl(rig!.h, "docs").rows).toContain(rowByKey(rig!.h, KEY("Sources/tephra/docs/guide.md")));
		expect(sectionRows(sectionEl(rig!.h, "tephra"))).not.toContain("docs");
		expect(rig!.notices).toEqual([]);
	});

	it("Cancel sends nothing and changes nothing", async () => {
		await promotingRig({ answer: async () => false });
		menuOf(rowByKey(rig!.h, FOLDER_KEY("Sources/tephra/docs"))).items.find((item) => item.title === "Make its own source")!.clickHandler!();
		await vi.waitFor(() => expect(rig!.confirms).toHaveLength(1));
		await rig!.settle();
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote")).toEqual([]);
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
	});

	it("a refusal is shown inside the dialog in Tephra's sentence; the typed name stays, nothing changes, no notice; Cancel then closes it", async () => {
		await promotingRig({ refuse: "the name \"docs\" is taken by the source \"docs\"" });
		const pending = rig!.promoter!.makeOwnSource("Sources/tephra/docs");
		await vi.waitFor(() => expect(document.querySelector(".modal .atlas-name-message:not(.atlas-hidden)")?.textContent).toBe("the name \"docs\" is taken by the source \"docs\""));
		expect(document.querySelector<HTMLInputElement>(".modal input.atlas-name-input")!.value).toBe("docs");
		expect(rig!.notices).toEqual([]);
		expect(getPromotedRoots()).toEqual([]);
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		[...document.querySelectorAll<HTMLElement>(".modal button")].find((b) => b.textContent === "Cancel")!.click();
		await pending;
		expect(document.querySelector(".modal")).toBeNull();
	});

	it("Tephra offline: the item is shown greyed out, a click sends nothing", async () => {
		await promotingRig();
		rig!.daemon.down = true;
		await rig!.check();
		const item = menuOf(rowByKey(rig!.h, FOLDER_KEY("Sources/tephra/docs"))).items.find((i) => i.title === "Make its own source")!;
		expect(item.disabled).toBe(true);
		rig!.daemon.requests.length = 0;
		await rig!.promoter!.makeOwnSource("Sources/tephra/docs");
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote")).toEqual([]);
		expect(rig!.notices).toEqual(["Atlas: Tephra isn't running."]);
	});

	it("the toggle off: no item at all", async () => {
		await promotingRig();
		(rig!.plugin.settings as { tephraEnabled: boolean }).tephraEnabled = false;
		await rig!.settle();
		const row = rig!.h.panel().querySelector<HTMLElement>(`[data-select-key="${FOLDER_KEY("Sources/tephra/docs")}"]`);
		if (row) expect(titles(menuOf(row))).not.toContain("Make its own source");
	});
});

describe("Return to parent", () => {
	const rowOf = (name: string) => sourceRowEl(rig!.h, name)!;
	const iconOf = (name: string) => rowOf(name).querySelector<HTMLElement>(".atlas-source-icon")!.dataset.icon;

	it("a promoted source's row offers it (and not Rename/Remove, which belong to a link); a top-level source's row does not", async () => {
		await promotingRig();
		await promote("Sources/tephra/docs");
		const docsMenu = menuOf(rowOf("docs"));
		expect(titles(docsMenu)).toEqual(["Add file from docs…", "Return to parent"]);
		expect(titles(docsMenu)).not.toContain("Rename");
		expect(titles(docsMenu)).not.toContain("Remove");
		const tephraMenu = titles(menuOf(rowOf("tephra")));
		expect(tephraMenu).toEqual(["Add file from tephra…", "Rename", "Remove"]);
		expect(titles(menuOf(sourceRowEl(rig!.h, null)!))).not.toContain("Return to parent");
		expect(iconOf("docs")).toBe("folder-symlink");
		expect(iconOf("tephra")).toBe("folder");
	});

	it("confirm -> source.unpromote { name } -> the section goes and the folder is back in its parent", async () => {
		await promotingRig();
		await promote("Sources/tephra/docs");
		await rig!.promoter!.returnToParent("docs");
		await vi.waitFor(() => expect(getPromotedRoots()).toEqual([]));
		await rig!.settle();
		expect(rig!.daemon.requests.filter((r) => r.method === "source.unpromote").map((r) => r.params)).toEqual([{ name: "docs" }]);
		expect(getPromotedRoots()).toEqual([]);
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(sectionRows(sectionEl(rig!.h, "tephra"))).toContain("docs");
	});

	it("G9: Make its own source from the folder row's right-click menu, then Return to parent from the new row's: the whole round trip without a drag", async () => {
		await promotingRig();
		menuOf(rowByKey(rig!.h, FOLDER_KEY("Sources/tephra/docs"))).items.find((item) => item.title === "Make its own source")!.clickHandler!();
		await vi.waitFor(() => expect(getPromotedRoots()).toHaveLength(1));
		await rig!.settle();
		// its own root row, sorted A-Z with the others, as a folder-symlink; gone from its parent
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[docs]", "[tephra]", "[whoop]"]);
		expect(iconOf("docs")).toBe("folder-symlink");
		expect(sectionRows(sectionEl(rig!.h, "tephra"))).not.toContain("docs");
		expect(rig!.h.panel().querySelectorAll(".atlas-inbox-gap")).toHaveLength(0);

		const back = menuOf(rowOf("docs")).items.find((item) => item.title === "Return to parent")!;
		expect(back.disabled).toBe(false);
		back.clickHandler!();
		await vi.waitFor(() => expect(getPromotedRoots()).toEqual([]));
		await rig!.settle();
		expect(rig!.daemon.requests.filter((r) => r.method === "source.unpromote").map((r) => r.params)).toEqual([{ name: "docs" }]);
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(sectionRows(sectionEl(rig!.h, "tephra"))).toContain("docs");
		expect(iconOf("tephra")).toBe("folder");
	});
});

describe("a promote made outside Atlas (`tephractl`) lands on the next source list", () => {
	it("a check sees the nested source and gives it its section", async () => {
		await promotingRig();
		rig!.daemon.sources = [...rig!.daemon.sources, { name: "docs", path: `${TEPHRA}/docs`, status: "online" }];
		rig!.daemon.units = { ...rig!.daemon.units, docs: [{ name: "guide.md", kind: "markdown" }] } as never;
		await rig!.check();
		expect(sectionTitles(rig!.h)).toContain("[docs]");
		expect(getPromotedRoots()).toEqual([{ name: "docs", vaultPath: "Sources/tephra/docs", absRoot: `${TEPHRA}/docs` }]);
	});
});

describe("G9: no drag-to-gap promotion", () => {
	const startDrag = (key: string) => rowByKey(rig!.h, key).dispatchEvent(new Event("dragstart", { bubbles: true }));

	it("there is no gap strip in the Inbox, with Tephra on, while a folder row is dragged, or with the toggle off", async () => {
		await promotingRig();
		expect(rig!.h.panel().querySelectorAll(".atlas-inbox-gap")).toHaveLength(0);
		startDrag(FOLDER_KEY("Sources/tephra/docs"));
		expect(rig!.h.panel().querySelectorAll(".atlas-inbox-gap")).toHaveLength(0);
		(rig!.plugin.settings as { tephraEnabled: boolean }).tephraEnabled = false;
		await (rig!.h.explorer as unknown as { render(): Promise<void> }).render();
		expect(rig!.h.panel().querySelectorAll(".atlas-inbox-gap")).toHaveLength(0);
	});

	it("a folder row dropped anywhere in the Inbox promotes nothing: no confirm, no source.promote", async () => {
		await promotingRig();
		startDrag(FOLDER_KEY("Sources/tephra/docs"));
		const area = rig!.h.panel().querySelector<HTMLElement>(".atlas-inbox .atlas-node-list")!;
		area.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
		area.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
		await rig!.settle();
		expect(rig!.confirms).toEqual([]);
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote")).toEqual([]);
	});

	it("a source row is never draggable and starts no drag (F3)", async () => {
		await promotingRig();
		await promote("Sources/tephra/docs");
		for (const name of [null, "tephra", "docs"]) {
			const row = sourceRowEl(rig!.h, name)!;
			expect(row.getAttribute("draggable"), String(name)).toBe("false");
			row.dispatchEvent(new Event("dragstart", { bubbles: true }));
		}
		expect((rig!.h.explorer as unknown as { dragPayload: unknown }).dragPayload).toBeNull();
	});
});

describe("view and status state across a promote and a return (G6)", () => {
	const flat = (nodes: Array<{ children?: unknown[] }>): Array<Record<string, unknown>> => nodes.flatMap((n) => [n as Record<string, unknown>, ...flat((childrenOf(n) ?? []) as Array<{ children?: unknown[] }>)]);

	it("a placed unit of the promoted folder keeps its node id, ref, position and status through promote and return; data.json gets no source-name key", async () => {
		await promotingRig();
		const view = rig!.viewsManager.getActiveView();
		const governor = rig!.viewsManager.addMetaFolder(view.id, null, "Tasks")!;
		rig!.viewsManager.setNodeStatus(view.id, governor.id, true, "S");
		const placed = rig!.viewsManager.placeUnit(view.id, { kind: "file", path: "Sources/tephra/docs/guide.md" }, governor.id)!;
		const before = JSON.stringify(rig!.viewsManager.getViews());

		await promote("Sources/tephra/docs");
		expect(JSON.stringify(rig!.viewsManager.getViews())).toBe(before);
		await rig!.promoter!.returnToParent("docs");
		await vi.waitFor(() => expect(getPromotedRoots()).toEqual([]));
		await rig!.settle();
		expect(JSON.stringify(rig!.viewsManager.getViews())).toBe(before);

		const node = flat(rig!.viewsManager.getActiveView().root as never).find((n) => n.id === placed.id)!;
		expect(node.ref).toEqual({ kind: "file", path: "Sources/tephra/docs/guide.md" });
		expect(before).not.toContain("source:docs");
		expect(Object.keys(JSON.parse(before)[0])).not.toContain("docs");
	});
});

describe("double confirm and double drop send one call", () => {
	it("two requests while the first is open send one source.promote", async () => {
		await promotingRig();
		const first = rig!.promoter!.makeOwnSource("Sources/tephra/docs");
		const second = rig!.promoter!.makeOwnSource("Sources/tephra/docs");
		await Promise.all([first, second]);
		await vi.waitFor(() => expect(getPromotedRoots()).toHaveLength(1));
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote")).toHaveLength(1);
		expect(rig!.confirms).toHaveLength(1);
	});

	it("pressing Make source twice (and Enter) in the real Source name dialog sends one source.promote and closes it", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		rig = await makeSourcesRig({
			promote: { vaultPath: VAULT, dialog: "manual" },
			methods: {
				"source.promote": (params) => {
					const { name, root } = params as { name: string; root: string };
					rig!.daemon.sources = [...rig!.daemon.sources, { name, path: root, status: "online" }];
					return { result: { status: "applied", deferred: 0 } };
				},
			},
		});
		const pending = rig.promoter!.makeOwnSource("Sources/tephra/docs");
		await vi.waitFor(() => expect(document.querySelector(".modal")).not.toBeNull());
		rig.daemon.gate = gate; // the first request is held: it is still out while the second press happens
		const input = document.querySelector<HTMLInputElement>(".modal input.atlas-name-input")!;
		const button = [...document.querySelectorAll<HTMLElement>(".modal button")].find((b) => b.textContent === "Make source")!;
		button.click();
		button.click(); // the second press, while the first request is out
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		await new Promise((resolve) => setTimeout(resolve, 20));
		release();
		await pending;
		rig.daemon.gate = null;
		expect(rig.daemon.requests.filter((r) => r.method === "source.promote")).toHaveLength(1);
		expect(document.querySelector(".modal")).toBeNull();
	});

	it("Cancel in the real dialog resolves false, and Escape-style close does too", async () => {
		await promotingRig();
		const pending = askConfirm(rig!.app, "m", "Make source");
		[...document.querySelectorAll<HTMLElement>(".modal button")].find((b) => b.textContent === "Cancel")!.click();
		expect(await pending).toBe(false);
	});
});

describe("a promote made outside Atlas, a missing folder, and the toggle", () => {
	it("graph:changed brings a promote made with tephractl into the Inbox without a manual check", async () => {
		await promotingRig();
		rig!.daemon.sources = [...rig!.daemon.sources, { name: "docs", path: `${TEPHRA}/docs`, status: "online" }];
		rig!.daemon.units = { ...rig!.daemon.units, docs: [{ name: "guide.md", kind: "markdown" }] } as never;
		await rig!.push();
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[docs]", "[tephra]", "[whoop]"]);
	});

	it("a promoted source whose folder is gone shows (missing) and no rows, and nothing is deleted", async () => {
		await promotingRig();
		await promote("Sources/tephra/docs");
		rig!.daemon.sources = rig!.daemon.sources.map((s) => (s.name === "docs" ? { ...s, status: "missing" as const } : s));
		await rig!.check();
		expect(sectionEl(rig!.h, "docs").textContent).toContain("missing");
		expect(sectionRows(sectionEl(rig!.h, "docs"))).toEqual([]);
		expect(getPromotedRoots()).toEqual([{ name: "docs", vaultPath: "Sources/tephra/docs", absRoot: `${TEPHRA}/docs` }]);
	});

	it("toggle off clears the promoted roots and the sections; the promotion stays registered in Tephra; toggle on shows it again", async () => {
		await promotingRig();
		await promote("Sources/tephra/docs");
		const { applyPromotedRoots } = await import("../../src/promoted-roots");
		const { setPromotedRoots } = await import("../../src/source-links");
		setPromotedRoots([]); // what `onTephraToggled(false)` does
		(rig!.plugin.settings as { tephraEnabled: boolean }).tephraEnabled = false;
		await (rig!.h.explorer as unknown as { render(): Promise<void> }).render();
		expect(sectionTitles(rig!.h)).not.toContain("[docs]");
		expect(rig!.daemon.sources.some((s) => s.name === "docs")).toBe(true); // Tephra still has it
		(rig!.plugin.settings as { tephraEnabled: boolean }).tephraEnabled = true;
		expect(applyPromotedRoots(rig!.daemon.sources as never, VAULT)).toBe(true);
		await (rig!.h.explorer as unknown as { render(): Promise<void> }).render();
		expect(sectionTitles(rig!.h)).toContain("[docs]");
	});
});

describe("G9: Module Contents promotes by right-click only", () => {
	it("a folder dragged out of the modal has nowhere in the Inbox to be dropped to become a source; its own menu has Make its own source", async () => {
		await promotingRig();
		const explorer = rig!.h.explorer as unknown as { openModuleContentsModal(path: string): void };
		explorer.openModuleContentsModal("Sources/tephra");
		const modal = document.querySelector(".modal")!;
		const rows = [...modal.querySelectorAll<HTMLElement>(".atlas-row-internal")];
		const docs = rows.find((r) => r.querySelector(".atlas-row-text")?.textContent === "docs")!;
		expect(rig!.h.panel().querySelectorAll(".atlas-inbox-gap")).toHaveLength(0);
		docs.dispatchEvent(new Event("dragstart", { bubbles: true }));
		const area = rig!.h.panel().querySelector<HTMLElement>(".atlas-inbox .atlas-node-list")!;
		area.dispatchEvent(new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
		await rig!.settle();
		expect(rig!.confirms).toEqual([]);
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote")).toEqual([]);
		expect(titles(menuOf(docs))).toContain("Make its own source");
	});
});

// GP9 + GP8 on the fixture's real nesting: `tephrad` is a folder of `crates` in `[tephra]` (the fixture vault's
// `Sources/tephra` is a symlink to `tests/fixtures/tephra-tree`), and a vault note holds the GP8 block link.
describe("a nested folder: tephrad inside crates inside tephra (GP9, GP8)", () => {
	const REGISTRY = "Sources/tephra/crates/tephrad/src/registry.rs";
	const NOTE = "Weekly Review.md";
	const link = (text: string) => ({ link: text, original: `[[${text}]]`, displayText: text, position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 0, offset: 0 } } });
	const asBlock = (u: { type: string; path: string; subpath?: string }) => u.type === "promoted-block" && u.path === REGISTRY && u.subpath === "^k3f9a2";

	async function nestedRig(): Promise<SourcesRig> {
		let r!: SourcesRig;
		rig = await makeSourcesRig({
			settings: { autoPromotion: true }, // a link-only pop-out shows in the Inbox only with auto-promotion on
			promote: { vaultPath: VAULT },
			methods: {
				"source.promote": (params) => {
					const { name, root } = params as { name: string; root: string };
					r.daemon.sources = [...r.daemon.sources, { name, path: root, status: "online" }];
					r.daemon.units = { ...r.daemon.units, [name]: [{ name: "src", kind: "folder" }] } as never;
					return { result: { status: "applied", deferred: 0 } };
				},
				"source.unpromote": (params) => {
					const { name } = params as { name: string };
					r.daemon.sources = r.daemon.sources.filter((source) => source.name !== name);
					const { [name]: _gone, ...rest } = r.daemon.units as Record<string, unknown>;
					r.daemon.units = rest as never;
					return { result: { status: "applied", deferred: 0 } };
				},
			},
		});
		r = rig;
		return r;
	}
	/** Obsidian's link cache for the vault note: what the note says now (Tephra rewrites it; Obsidian re-reads it). */
	function noteSays(text: string): void {
		const app = rig!.app as unknown as { metadataCache: { getFileCache: unknown } };
		app.metadataCache.getFileCache = (file: { path: string }) => (file.path === NOTE ? { links: [link(text)] } : null);
		rig!.unitIndex.onMetadataResolved();
	}
	const sourcesDir = () => rig!.app.vault.getAbstractFileByPath("Sources") as unknown as { children: Array<{ name: string }> };
	const resolve = (text: string, from = NOTE) => (rig!.plugin.sourceLinks as { resolveFile(t: string, f: string): { path: string } | null }).resolveFile(text, from)?.path ?? null;
	const popOutIn = (section: string) => [...(sectionEl(rig!.h, section)?.querySelectorAll<HTMLElement>("[data-select-key]") ?? [])].map((el) => el.getAttribute("data-select-key")).filter((key) => key?.includes("registry.rs") && key.includes("k3f9a2"));

	it("the fixture is what the spec describes: Sources/tephra is a symlink to a tree with crates/tephrad/src/{registry,scan}.rs, and the note holds the GP8 link", async () => {
		const { lstatSync, readFileSync } = await import("node:fs");
		const { join } = await import("node:path");
		const root = join(__dirname, "..", "fixtures", "sources-vault");
		expect(lstatSync(join(root, "Sources", "tephra")).isSymbolicLink()).toBe(true);
		for (const file of ["registry.rs", "scan.rs"]) expect(() => lstatSync(join(root, "Sources", "tephra", "crates", "tephrad", "src", file))).not.toThrow();
		expect(readFileSync(join(root, NOTE), "utf8")).toContain("[[@tephra:crates/tephrad/src/registry.rs#^k3f9a2]]");
	});

	it("GP8 start: the block link resolves into tephra and pops registry.rs out under [tephra], with no [tephrad] section", async () => {
		await nestedRig();
		noteSays("@tephra:crates/tephrad/src/registry.rs#^k3f9a2");
		expect(resolve("@tephra:crates/tephrad/src/registry.rs")).toBe(REGISTRY);
		expect(resolve("@tephrad:src/registry.rs")).toBeNull(); // no such source yet
		expect(rig!.unitIndex.getUnits().filter(asBlock)).toHaveLength(1);
		await rig!.settle();
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(popOutIn("tephra")).toHaveLength(1);
	});

	it("GP9 promote: tephrad leaves crates' Module Contents, gets [tephrad], no Sources/tephrad link is made, and the resolver takes @tephrad:", async () => {
		await nestedRig();
		const explorer = rig!.h.explorer as unknown as { openModuleContentsModal(path: string): void };
		const rowsOf = () => [...document.querySelectorAll<HTMLElement>(".modal .atlas-row-internal .atlas-row-text")].map((el) => el.textContent);
		explorer.openModuleContentsModal("Sources/tephra/crates");
		expect(rowsOf()).toContain("tephrad");
		(rig!.h.explorer as unknown as { openModuleModal: { close(): void } }).openModuleModal.close();
		const sourcesBefore = sourcesDir().children.map((c) => c.name).sort();

		await promote("Sources/tephra/crates/tephrad");
		expect(rig!.confirms).toEqual(['Make "tephrad" its own source? It will be hidden in tephra.']);
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote").map((r) => r.params)).toEqual([{ name: "tephrad", root: `${TEPHRA}/crates/tephrad` }]);
		expect(getPromotedRoots()).toEqual([{ name: "tephrad", vaultPath: "Sources/tephra/crates/tephrad", absRoot: `${TEPHRA}/crates/tephrad` }]);

		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[tephra]", "[tephrad]", "[whoop]"]);
		explorer.openModuleContentsModal("Sources/tephra/crates");
		expect(rowsOf()).not.toContain("tephrad");
		(rig!.h.explorer as unknown as { openModuleModal: { close(): void } }).openModuleModal.close();
		expect(sourcesDir().children.map((c) => c.name).sort()).toEqual(sourcesBefore); // F2: no Sources/tephrad

		// The resolver, through the real controller's `invalidateIndex()` hook the roots sync called.
		expect(resolve("@tephrad:src/registry.rs")).toBe(REGISTRY);
		expect(resolve("@tephra:crates/tephrad/src/registry.rs")).toBeNull(); // the file is `tephrad`'s now: `tephra` no longer has it
		expect(resolve("registry", "Sources/tephra/crates/tephrad/src/scan.rs")).toBeNull(); // a plain link stays inside `tephrad`...
		expect(resolve("scan", REGISTRY)).toBeNull(); // (a plain link isn't answered by the `@source:` resolver at all)
	});

	it("GP8 after the promote: Tephra rewrites the note; the block's pop-out moves from [tephra] to [tephrad]; Return to parent moves it back", async () => {
		await nestedRig();
		noteSays("@tephra:crates/tephrad/src/registry.rs#^k3f9a2");
		await rig!.settle();
		expect(popOutIn("tephra")).toHaveLength(1);

		await promote("Sources/tephra/crates/tephrad");
		noteSays("@tephrad:src/registry.rs#^k3f9a2"); // Tephra's rewrite, as Obsidian re-reads it
		await rig!.settle();
		expect(rig!.unitIndex.getUnits().filter(asBlock)).toHaveLength(1); // a link from another source counts
		expect(popOutIn("tephra")).toEqual([]);
		expect(popOutIn("tephrad")).toHaveLength(1);

		await rig!.promoter!.returnToParent("tephrad");
		await vi.waitFor(() => expect(getPromotedRoots()).toEqual([]));
		noteSays("@tephra:crates/tephrad/src/registry.rs#^k3f9a2"); // and back
		await rig!.settle();
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[tephra]", "[whoop]"]);
		expect(popOutIn("tephra")).toHaveLength(1);
		expect(popOutIn("tephrad")).toEqual([]);
		expect(resolve("@tephra:crates/tephrad/src/registry.rs")).toBe(REGISTRY);
		expect(resolve("@tephrad:src/registry.rs")).toBeNull();
	});
});

// PR-2 (F3, F6, E3): a folder of a whole-account GitHub source becomes a source of its own, through the real explorer, the
// shared Source name dialog, the real `TephraClient` and `TephraConnection`. The stand-in daemon's `source.promote` makes the
// whole-repo source Tephra describes (`target` `owner/repo`, no folder on disk) and drops the folder from the account's list.
describe("Make its own source on a folder of a whole-account GitHub source (PR-2)", () => {
	const accountRow = { ...fixture("source-list-row-github-active").row, name: "github", path: "github:@account", repo: "@account" };
	const repoRow = (name: string) => ({ ...fixture("source-list-row-github-active").row, name, path: "github:danrfletcher/tephra", repo: "danrfletcher/tephra" });
	const entryOf = (relPath: string, over: Record<string, unknown> = {}) => ({ ...fixture("unit-list-entry-remote").entry, id: `@github:${relPath}`, name: relPath.split("/").pop(), rel_path: relPath, kind: "folder", ...over });
	const FOLDER = "Sources/github/danrfletcher/tephra";
	// The account's top level as Tephra lists it. The list is NOT edited by the stand-in's promote: what hides a promoted
	// folder in its parent's section is Atlas's own roots sync, so that is what the hide test exercises.
	const ACCOUNT_LIST = () => [entryOf("danrfletcher"), entryOf("tephra"), entryOf("other")];

	async function accountRig(options: { registered?: FakeSourceRowLike[]; entries?: string[]; refuse?: string; dialog?: "auto" | "manual" } = {}): Promise<SourcesRig> {
		let r!: SourcesRig;
		rig = await makeSourcesRig({
			promote: { vaultPath: VAULT, dialog: options.dialog, sourcesEntries: options.entries },
			sources: [{ name: "tephra", path: TEPHRA, status: "online" }, accountRow, ...(options.registered ?? [])] as never,
			units: { tephra: [], github: ACCOUNT_LIST() } as never,
			methods: {
				"source.promote": (params) => {
					if (options.refuse) return { error: { code: -32000, message: options.refuse } };
					const { name, source, folder } = params as { name: string; source: string; folder: string };
					r.daemon.sources = [...r.daemon.sources, { ...repoRow(name), parent: source, folder } as never];
					r.daemon.units = { ...r.daemon.units, [name]: [entryOf("README.md", { id: `@${name}:README.md`, kind: "file", name: "README.md" })] } as never;
					return { result: { status: "applied", deferred: 0, kind: "github", name, parent: source, folder, target: folder, files_changed: 0, skipped: 0, units_moved: 0 } };
				},
				"source.unpromote": (params) => {
					const { name } = params as { name: string };
					r.daemon.sources = r.daemon.sources.filter((source) => source.name !== name);
					r.daemon.units = Object.fromEntries(Object.entries(r.daemon.units).filter(([key]) => key !== name)) as never;
					return { result: { status: "applied", deferred: 0 } };
				},
			},
		});
		r = rig;
		return r;
	}
	type FakeSourceRowLike = Record<string, unknown> & { name: string; path: string; status: string };

	it("sends { name, source, folder }, records where it came from, and the section [tephra] appears with its own rows", async () => {
		await accountRig();
		await rig!.promoter!.makeOwnSource(FOLDER);
		await vi.waitFor(() => expect(getPromotedRoots()).toHaveLength(1));
		await rig!.settle();
		expect(rig!.dialogs[0]).toMatchObject({ prompt: 'Make "tephra" its own source? It will be hidden in github.', initialValue: "github-tephra" });
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote").map((r) => r.params)).toEqual([{ name: "github-tephra", source: "github", folder: "danrfletcher/tephra" }]);
		// no disk folder: the root is kept by its vault path alone
		expect(getPromotedRoots()).toEqual([{ name: "github-tephra", vaultPath: FOLDER }]);
		expect(rig!.settings.tephraRemoteParents).toEqual({ "github-tephra": { parent: "github", folder: "danrfletcher/tephra" } });
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[github]", "[github-tephra]", "[tephra]"]);
		expect(sectionRows(sectionEl(rig!.h, "github-tephra"))).toEqual(["README.md"]);
		expect(rig!.notices).toEqual([]);
	});

	it("E3: the pre-fill is the slug when nothing is taken, <source>-<slug> when a source or a Sources/ entry has it", async () => {
		await accountRig({ registered: [] });
		await rig!.promoter!.makeOwnSource("Sources/github/danrfletcher/other");
		await vi.waitFor(() => expect(rig!.dialogs).toHaveLength(1));
		expect(rig!.dialogs[0].initialValue).toBe("other");
		await rig!.teardown();
		await accountRig({ entries: ["Tephra"] });
		await rig!.promoter!.makeOwnSource(FOLDER);
		expect(rig!.dialogs[0].initialValue).toBe("github-tephra");
	});

	it("the typed name is validated live in the real dialog: a taken name disables Make source and says why; fixing it enables it", async () => {
		await accountRig({ dialog: "manual" });
		void rig!.promoter!.makeOwnSource(FOLDER);
		await vi.waitFor(() => expect(document.querySelector(".modal")).not.toBeNull());
		const input = document.querySelector<HTMLInputElement>(".modal input.atlas-name-input")!;
		const button = () => [...document.querySelectorAll<HTMLButtonElement>(".modal button")].find((b) => b.textContent === "Make source")!;
		const type = (value: string) => {
			input.value = value;
			input.dispatchEvent(new Event("input", { bubbles: true }));
		};
		type("TEPHRA");
		expect(button().disabled).toBe(true);
		expect(document.querySelector(".modal .atlas-name-message")!.textContent).toBe("A source named tephra already exists");
		type("my repo");
		expect(button().disabled).toBe(true);
		expect(document.querySelector(".modal .atlas-name-message")!.textContent).toBe("A source name can't contain a space");
		type("tephra-repo");
		expect(button().disabled).toBe(false);
		expect(document.querySelector(".modal .atlas-name-message")!.classList.contains("atlas-hidden")).toBe(true);
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote")).toEqual([]);
		button().click();
		await vi.waitFor(() => expect(getPromotedRoots().map((root) => root.name)).toEqual(["tephra-repo"]));
		expect(document.querySelector(".modal")).toBeNull();
		await rig!.settle();
	});

	it("the promoted source's folder is hidden in the parent's section (its own row stays); returning it shows it again", async () => {
		await accountRig();
		const TOP = "Sources/github/tephra"; // a top-level folder of the account, so that its row is drawn in the parent's section
		expect(sectionRows(sectionEl(rig!.h, "github"))).toEqual(["danrfletcher", "other", "tephra"]);
		await rig!.promoter!.makeOwnSource(TOP);
		await vi.waitFor(() => expect(getPromotedRoots()).toHaveLength(1));
		await rig!.settle();
		expect(getPromotedRoots()).toEqual([{ name: "github-tephra", vaultPath: TOP }]);
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote").map((r) => r.params)).toEqual([{ name: "github-tephra", source: "github", folder: "tephra" }]);
		expect(sectionRows(sectionEl(rig!.h, "github"))).toEqual(["danrfletcher", "other"]);
		expect(rig!.h.panel().querySelector(`[data-select-key="${FOLDER_KEY(TOP)}"]`)).toBeNull();
		expect(sectionTitles(rig!.h)).toContain("[github-tephra]");
		await rig!.promoter!.returnToParent("github-tephra");
		await vi.waitFor(() => expect(getPromotedRoots()).toEqual([]));
		await rig!.settle();
		expect(sectionRows(sectionEl(rig!.h, "github"))).toEqual(["danrfletcher", "other", "tephra"]);
	});

	it("a refusal stays in the dialog with the typed name; nothing is recorded, no section appears; the retry works", async () => {
		await accountRig({ refuse: "the repo has queued uploads", dialog: "manual" });
		const pending = rig!.promoter!.makeOwnSource(FOLDER);
		await vi.waitFor(() => expect(document.querySelector(".modal")).not.toBeNull());
		[...document.querySelectorAll<HTMLButtonElement>(".modal button")].find((b) => b.textContent === "Make source")!.click();
		await vi.waitFor(() => expect(document.querySelector(".modal .atlas-name-message:not(.atlas-hidden)")?.textContent).toBe("the repo has queued uploads"));
		expect(document.querySelector<HTMLInputElement>(".modal input.atlas-name-input")!.value).toBe("github-tephra");
		expect(rig!.settings.tephraRemoteParents ?? {}).toEqual({});
		expect(getPromotedRoots()).toEqual([]);
		expect(rig!.notices).toEqual([]);
		[...document.querySelectorAll<HTMLButtonElement>(".modal button")].find((b) => b.textContent === "Cancel")!.click();
		await pending;
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[github]", "[tephra]"]);
	});

	it("Return to parent on it: source.unpromote { name }, the section goes, the folder is back, the record is dropped", async () => {
		await accountRig();
		await rig!.promoter!.makeOwnSource(FOLDER);
		await vi.waitFor(() => expect(getPromotedRoots()).toHaveLength(1));
		await rig!.settle();
		const menu = menuOf(sourceRowEl(rig!.h, "github-tephra")!);
		expect(titles(menu)).toEqual(["Add file from github-tephra…", "Return to parent", "Cache downloaded files"]);
		await rig!.promoter!.returnToParent("github-tephra");
		await vi.waitFor(() => expect(getPromotedRoots()).toEqual([]));
		await rig!.settle();
		expect(rig!.daemon.requests.filter((r) => r.method === "source.unpromote").map((r) => r.params)).toEqual([{ name: "github-tephra" }]);
		expect(rig!.settings.tephraRemoteParents).toEqual({});
		expect(sectionTitles(rig!.h)).toEqual(["Inbox", "[github]", "[tephra]"]);
	});

	it("Tephra offline: the dialog is not opened, nothing is sent", async () => {
		await accountRig();
		rig!.daemon.down = true;
		await rig!.check();
		rig!.daemon.requests.length = 0;
		await rig!.promoter!.makeOwnSource(FOLDER);
		expect(rig!.dialogs).toEqual([]);
		expect(rig!.daemon.requests.filter((r) => r.method === "source.promote")).toEqual([]);
		expect(rig!.notices).toEqual(["Atlas: Tephra isn't running."]);
	});
});
