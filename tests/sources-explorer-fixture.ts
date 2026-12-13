/** PR-4 (G1): the real explorer against the `tests/fixtures/sources-vault/` vault and a Tephra answering over HTTP.
 *
 * Real: `UnitIndex`, `ViewsManager`, `AtlasExplorerView` (its `onOpen` subscriptions, `render()`, row wiring, drag
 * and drop, menus, "+"), `TephraClient`, `TephraConnection` and the vault-side wiring `main.ts` uses
 * (`refreshExplorersOnTephraChange`). Stand-ins: Obsidian itself (the shared mock, seeded with the fixture's files
 * as real `TFile`/`TFolder`s), jsdom's missing layout (the section harness), the Tephra daemon (PR-2's fake server,
 * on an ephemeral port, now also answering `unit.list`) and its push channel (`push()` is what a `graph:changed`
 * frame looks like to the client). Not a `*.test.ts` file, so vitest's include glob skips it. */
import { RemoteServices } from "../src/remote-services";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { App } from "obsidian";
import { refreshExplorersOnTephraChange } from "../src/explorer-view";
import { DEFAULT_SETTINGS, type AtlasSettings } from "../src/settings";
import { TephraClient, type TephraRequestFn, type TephraSocketFn, type TephraSocketParams } from "../src/tephra-client";
import { TephraConnection } from "../src/tephra-connection";
import { UnitIndex } from "../src/unit-index";
import { bindPromotedRoots } from "../src/promoted-roots";
import { SourcePromoter } from "../src/source-promote";
import { openNameDialog, type NameDialogOptions } from "../src/name-dialog";
import { SourceLinkController } from "../src/source-link-controller";
import { setPromotedRoots } from "../src/source-links";
import { ViewsManager } from "../src/views";
import { startFakeTephra } from "./fixtures/fake-tephra-server.mjs";
import { makeSectionHarness, SectionHarness } from "./explorer-header-fixtures";
import { seedPaths, sourcesVaultPaths } from "./sources-vault";
import { makeStatusesManager } from "./unit/explorer-view-sort-truncate-helpers";

export interface FakeEntry {
	name: string;
	kind: "folder" | "markdown" | "file";
}
export type FakeListing = Array<FakeEntry | Record<string, unknown>> | { entries: Array<FakeEntry | Record<string, unknown>>; offline: boolean };
export interface FakeSourceRow {
	name: string;
	path: string;
	status: string;
	/** PR-13: a remote source's `source.list` row carries more fields (kind, counts, cache flag), passed through as they are. */
	[field: string]: unknown;
}

/** The top-level entries of `Sources/<name>/` in the fixture vault, as Tephra's `unit.list` reports them. */
export function fixtureEntries(name: string, paths: readonly string[] = sourcesVaultPaths()): FakeEntry[] {
	const root = `Sources/${name}/`;
	const byName = new Map<string, FakeEntry>();
	for (const path of paths) {
		if (!path.startsWith(root)) continue;
		const rest = path.slice(root.length);
		const slash = rest.indexOf("/");
		const entry = slash === -1 ? rest : rest.slice(0, slash);
		byName.set(entry, { name: entry, kind: slash !== -1 ? "folder" : rest.endsWith(".md") ? "markdown" : "file" });
	}
	return [...byName.values()];
}

export interface SourcesRig {
	h: SectionHarness;
	app: App;
	settings: AtlasSettings;
	unitIndex: UnitIndex;
	viewsManager: ViewsManager;
	connection: TephraConnection;
	/** What the fake daemon answers; change it, then `push()` or `check()`. `down`: every request fails as a stopped
	 * Tephra's would (connection refused; set it before `check()`, or at the start with the `down` option). `gate`:
	 * requests wait on it before they are answered, so a test can hold a check in flight. */
	daemon: {
		sources: FakeSourceRow[];
		units: Record<string, FakeListing>;
		requests: Array<{ method: string; params: unknown }>;
		down: boolean;
		gate: Promise<void> | null;
	};
	plugin: Record<string, unknown>;
	/** Atlas-28: the fold state the rig's `isInboxSourceExpanded` / `setInboxSourceExpanded` read and write, as
	 * `AtlasPlugin` keeps `expandedInboxSources`. `saves` counts the writes that changed it. */
	fold: { expanded: Set<string>; saves: number };
	/** PR-12: the promoter wired as `main.ts` wires it (null unless the rig was made with the `promote` option), and
	 * what it said to the user (Notices) and asked (confirm texts, answered with `promote.answer`). */
	promoter: SourcePromoter | null;
	notices: string[];
	/** The texts a confirm showed: Return to parent's question, and (PR-2) the static prompt of each Source name dialog. */
	confirms: string[];
	/** PR-2: the options each Source name dialog of Make its own source was opened with. */
	dialogs: NameDialogOptions[];
	/** A `graph:changed` frame on the push channel, then everything it sets going (the check, the queued render). */
	push: (params?: Record<string, unknown>) => Promise<void>;
	/** One Tephra check (as a focus check does), then the render it queues. */
	check: () => Promise<void>;
	/** Waits for the explorer's queued and in-flight renders. */
	settle: () => Promise<void>;
	teardown: () => Promise<void>;
}

const TOKEN = "c".repeat(64);
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function makeSourcesRig(
	options: {
		sources?: FakeSourceRow[];
		settings?: Partial<AtlasSettings>;
		vaultPaths?: readonly string[];
		units?: Record<string, FakeListing>;
		down?: boolean;
		/** PR-12: the daemon's own RPC methods (`source.promote`, `source.unpromote`), as `startFakeTephra` takes them. */
		methods?: Record<string, (params: unknown) => unknown>;
		/** PR-12: wire the promoted-roots sync and the promoter as `main.ts` does. `answer` is what the confirm says.
		 * PR-2: Make its own source opens the real Source name dialog (`openNameDialog`). `dialog: "auto"` (the default)
		 * answers it the way `answer` says: Make source with the pre-filled name (or `typed`), or Cancel. `"manual"`
		 * leaves it open for the test to type into and press (`.modal`). `sourcesEntries`: what `Sources/` holds. */
		promote?: { vaultPath?: string; answer?: () => Promise<boolean>; dialog?: "auto" | "manual"; typed?: string; sourcesEntries?: string[] };
		/** Atlas-28: the fold keys (`notes` or a source name) that start unfolded. Omitted: every source is unfolded, so a
		 * test that reads a source's rows sees them; pass `[]` to start as a new install does, all folded. */
		expanded?: string[];
		/** Atlas-28: wire `plugin.remote` (`RemoteServices`) as `main.ts` does, over the rig's connection: what Keep
		 * downloaded and Cache downloaded files act through. Its refresh re-checks Tephra, as `main.ts`'s does. */
		remoteServices?: boolean;
	} = {}
): Promise<SourcesRig> {
	const vaultPaths = options.vaultPaths ?? sourcesVaultPaths();
	const app = new App();
	seedPaths(app, vaultPaths);
	(app.workspace as unknown as { on: unknown }).on = vi.fn(() => ({}));
	const settings: AtlasSettings = { ...DEFAULT_SETTINGS, tephraEnabled: true, ...options.settings };
	const unitIndex = new UnitIndex(app, settings, [], {}, [], []);
	unitIndex.rebuild();
	const viewsManager = new ViewsManager(app, [], "", () => {});

	const dir = mkdtempSync(join(tmpdir(), "atlas-sources-rig-"));
	const tokenFile = join(dir, "token");
	writeFileSync(tokenFile, TOKEN);
	const daemon: SourcesRig["daemon"] = {
		sources: options.sources ?? [
			{ name: "tephra", path: "/home/user/Developer/Tephra", status: "online" },
			{ name: "whoop", path: "/home/user/Documents/Whoop", status: "online" },
		],
		units: options.units ?? { tephra: fixtureEntries("tephra", vaultPaths), whoop: fixtureEntries("whoop", vaultPaths) },
		requests: [],
		down: options.down ?? false,
		gate: null,
	};
	const fake = await startFakeTephra({ port: 0, tokenFile, sources: (() => daemon.sources) as never, units: (() => daemon.units) as never, methods: options.methods ?? {} });
	const request: TephraRequestFn = async ({ url, method, headers, body }) => {
		daemon.requests.push(JSON.parse(body) as { method: string; params: unknown });
		if (daemon.gate) await daemon.gate; // a test holds the answer (an unfinished first check)
		if (daemon.down) throw new Error("connect ECONNREFUSED 127.0.0.1:4812"); // Tephra stopped: the client reads this as `network`
		const response = await fetch(url.replace(":4812", `:${fake.port}`), { method, headers, body });
		return { status: response.status, text: await response.text() } as Awaited<ReturnType<TephraRequestFn>>;
	};
	let socket: TephraSocketParams | null = null;
	const openSocket: TephraSocketFn = async (params) => {
		socket = params;
		return { kind: "open", handle: { close: () => {} } };
	};
	const client = new TephraClient({ request, tokenPath: () => tokenFile, openSocket });
	const connection = new TephraConnection(client);
	const notices: string[] = [];
	const confirms: string[] = [];
	const dialogs: NameDialogOptions[] = [];

	// With no `expanded` option every key is unfolded unless a test folds it: the set then holds the folded ones.
	const unfoldAll = options.expanded === undefined;
	const fold = { expanded: new Set<string>(options.expanded ?? []), saves: 0 };
	const plugin: Record<string, unknown> = {
		app,
		settings,
		isInboxSourceExpanded: (key: string) => (unfoldAll ? !fold.expanded.has(key) : fold.expanded.has(key)),
		setInboxSourceExpanded: (key: string, expanded: boolean) => {
			const has = fold.expanded.has(key);
			const wantIn = unfoldAll ? !expanded : expanded;
			if (has === wantIn) return;
			if (wantIn) fold.expanded.add(key);
			else fold.expanded.delete(key);
			fold.saves++;
		},
		unitIndex,
		viewsManager,
		statusesManager: makeStatusesManager(),
		folderSourcePathStore: { get: () => undefined },
		apiHeadersStore: { get: () => undefined, set: () => {}, delete: () => {}, getAll: () => ({}) },
		freeBlockTextCache: undefined,
		flushSave: vi.fn(async () => {}),
		saveManualPromotions: vi.fn(),
		isModuleFolderExpanded: vi.fn(() => false),
		setModuleFolderExpanded: vi.fn(),
		isModuleItemHidden: vi.fn(() => false),
		moduleHiddenBy: vi.fn(() => null),
		setModuleItemHidden: vi.fn(),
		isShowHiddenInModule: vi.fn(() => false),
		setShowHiddenInModule: vi.fn(),
		tephraConnection: connection,
		getVaultBasePath: () => options.promote?.vaultPath ?? "",
	};
	if (options.remoteServices) {
		plugin.remote = new RemoteServices({
			getConnection: () => connection,
			dataDir: () => dir,
			noCloneSlot: (name) => connection.getSnapshot().sources.find((source) => source.name === name)?.remote?.noCloneSlot === true,
			vaultHasFile: (path) => app.vault.getAbstractFileByPath(path) !== null,
			ensureLinks: async () => {},
			openVaultFile: async () => false,
			openUrl: () => {},
			notify: (message) => {
				notices.push(message);
				return () => {};
			},
			confirm: async (message) => {
				confirms.push(message);
				return true;
			},
			sleep: async () => {},
			refresh: () => connection.requestCheck(),
		});
	}
	let promoter: SourcePromoter | null = null;
	let unbindRoots: () => void = () => {};
	let sourceLinks: SourceLinkController | null = null;
	if (options.promote) {
		const answer = options.promote.answer ?? (async () => true);
		promoter = new SourcePromoter({
			getConnection: () => connection,
			getVaultPath: () => options.promote?.vaultPath || null,
			confirm: async (message) => {
				confirms.push(message);
				return answer();
			},
			app,
			// The real dialog `main.ts` opens. Auto: the user answers as `answer` says, as soon as it is on screen.
			openNameDialog: (dialogOptions) => {
				dialogs.push(dialogOptions);
				if (dialogOptions.prompt !== undefined) confirms.push(dialogOptions.prompt);
				const result = openNameDialog(app, dialogOptions);
				if (options.promote?.dialog !== "manual") {
					void (async () => {
						const modal = [...document.querySelectorAll<HTMLElement>(".modal")].at(-1)!;
						const input = modal.querySelector<HTMLInputElement>("input.atlas-name-input")!;
						if (options.promote?.typed !== undefined) {
							input.value = options.promote.typed;
							input.dispatchEvent(new Event("input", { bubbles: true }));
						}
						const label = (await answer()) ? dialogOptions.confirmLabel : "Cancel";
						[...modal.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === label)!.click();
					})();
				}
				return result;
			},
			fs: { readdir: async () => options.promote?.sourcesEntries ?? [] },
			getRemoteParents: () => settings.tephraRemoteParents ?? {},
			setRemoteParents: (next) => {
				settings.tephraRemoteParents = { ...next };
			},
			notify: (message) => void notices.push(message),
		});
		plugin.sourcePromoter = promoter;
		// The real link controller: the resolver and its path table, as `main.ts` builds them (G9).
		sourceLinks = new SourceLinkController(app, () => ({ tephraEnabled: true, tephraLinkFallback: false }));
		sourceLinks.sync();
		plugin.sourceLinks = sourceLinks;
		// The same subscription `main.ts` makes, ahead of the explorer's own refresh, and the same two reactions.
		unbindRoots = bindPromotedRoots(connection, {
			getVaultPath: () => options.promote?.vaultPath || null,
			getRemoteParents: () => settings.tephraRemoteParents ?? {},
			onChanged: () => {
				sourceLinks?.invalidateIndex();
				unitIndex.onSourceRootsChanged();
			},
		});
	}
	const h = makeSectionHarness({ real: plugin });
	h.setViewportHeight(100_000); // the Inbox is one virtual list now: draw every row unless a test narrows the window
	const explorer = h.explorer as unknown as {
		leaf: unknown;
		registerEvent: unknown;
		registerDomEvent: (el: EventTarget, type: string, cb: (evt: Event) => void, opts?: boolean | AddEventListenerOptions) => void;
		onOpen: () => Promise<void>;
		onClose: () => Promise<void>;
		awaitRenderSettled: () => Promise<void>;
	};
	const removers: Array<() => void> = [];
	explorer.leaf = {};
	explorer.registerEvent = vi.fn();
	explorer.registerDomEvent = (el, type, cb, opts) => {
		el.addEventListener(type, cb, opts);
		removers.push(() => el.removeEventListener(type, cb, opts));
	};
	// The same subscription `main.ts` makes, over the one pane that is open.
	const unsubscribe = refreshExplorersOnTephraChange(connection, () => [h.explorer]);
	connection.start();
	await connection.check();
	await explorer.onOpen();

	const settle = async () => {
		// A queued render is a zero-delay `window.setTimeout`; `tick` is a zero-delay Node timeout. On a loaded machine
		// the two can fire in either order, so a single tick can return before the render was even started and
		// `awaitRenderSettled` would find nothing to wait on. A second round picks up a render the first one missed.
		for (let round = 0; round < 2; round++) {
			await tick();
			await explorer.awaitRenderSettled();
		}
	};
	// A check can be running that the caller did not start: the push channel opening asks for one, and a check asked
	// for while another runs is queued to start the moment that one ends (`recheckQueued`). Joining one check is not
	// enough, so `check()` and `push()` wait until none is running before the render is awaited: its answer is what
	// the render shows. (`settle()` alone never waits on a check: some tests hold the first one at the gate.)
	const checkedAndSettled = async () => {
		await connection.check();
		while (connection.isChecking()) await connection.check();
		await settle();
	};
	await settle(); // `onOpen` queues its first render
	return {
		h,
		app,
		settings,
		unitIndex,
		viewsManager,
		connection,
		daemon,
		plugin,
		fold,
		promoter,
		notices,
		confirms,
		dialogs,
		settle,
		check: checkedAndSettled,
		push: async (params = { source: "tephra" }) => {
			if (!socket) throw new Error("Tephra's push channel was never opened");
			socket.onText(JSON.stringify({ jsonrpc: "2.0", method: "graph:changed", params }));
			await checkedAndSettled(); // joins the check the push started, and any queued behind it
		},
		teardown: async () => {
			unsubscribe();
			unbindRoots();
			sourceLinks?.dispose();
			setPromotedRoots([]);
			connection.stop();
			await explorer.onClose().catch(() => {});
			for (const remove of removers) remove();
			h.teardown();
			await fake.close();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

/** Atlas-28: the Inbox is one section whose root rows are the sources. These helpers keep the per-source reading the
 * tests were written against: `sectionEl(h, name)` is a view of one source's root row and the unit rows drawn under it
 * (`name` null: the vault's root row), and `sectionEl(h, "inbox")` the Inbox header alone. */
const inboxRows = (h: SectionHarness): HTMLElement[] =>
	[...h.panel().querySelectorAll<HTMLElement>(".atlas-inbox-spacer > .atlas-row")].sort((a, b) => parseFloat(a.style.top || "0") - parseFloat(b.style.top || "0"));
export const sourceRowEl = (h: SectionHarness, name: string | null): HTMLElement | null =>
	h.panel().querySelector<HTMLElement>(`.atlas-row-inbox-source[data-source-key="${name === null ? "inbox" : `source:${name}`}"]`);
/** The unit rows drawn under a source's root row, in order. */
export const rowsUnder = (h: SectionHarness, name: string | null): HTMLElement[] => {
	const rows = inboxRows(h);
	const at = rows.findIndex((el) => el === sourceRowEl(h, name));
	if (at === -1) return [];
	const out: HTMLElement[] = [];
	for (const el of rows.slice(at + 1)) {
		if (el.classList.contains("atlas-row-inbox-source")) break;
		out.push(el);
	}
	return out;
};
export interface SectionView {
	/** The source's root row (the Inbox header for `inbox`): where its right-click menu and markers live. */
	header: HTMLElement;
	rows: HTMLElement[];
	querySelector: <T extends HTMLElement = HTMLElement>(selector: string) => T | null;
	querySelectorAll: <T extends HTMLElement = HTMLElement>(selector: string) => T[];
	readonly textContent: string;
	readonly outerHTML: string;
}
export const sectionEl = (h: SectionHarness, name: string | null): SectionView => {
	const root = name === null ? sourceRowEl(h, null) : sourceRowEl(h, name);
	const header = (root ?? h.panel().querySelector<HTMLElement>(".atlas-inbox > .atlas-section-header"))!;
	const rows = root ? rowsUnder(h, name) : [];
	const parts = root ? [root, ...rows] : [];
	const search = <T extends HTMLElement>(selector: string): T[] => {
		const scoped = selector.replace(/^:scope > /, "");
		if (scoped === ".atlas-section-header" || scoped === ".atlas-meta-children") return scoped === ".atlas-section-header" ? [header as T] : [];
		const hits: T[] = [];
		for (const part of parts) {
			if (part.matches(scoped)) hits.push(part as T);
			hits.push(...part.querySelectorAll<T>(scoped));
		}
		return hits;
	};
	return {
		header,
		rows,
		querySelector: <T extends HTMLElement>(selector: string) => search<T>(selector)[0] ?? null,
		querySelectorAll: <T extends HTMLElement>(selector: string) => search<T>(selector),
		get textContent() {
			return parts.map((el) => el.textContent ?? "").join("");
		},
		get outerHTML() {
			return parts.map((el) => el.outerHTML).join("");
		},
	};
};
/** Rows' text under one source's root row. */
export const sectionRows = (section: SectionView): string[] => section.rows.map((el) => el.querySelector(".atlas-row-text")?.textContent ?? "");
/** The Inbox header's title, then one `[name]` for each Tephra source row (the vault's root row has none). */
export const sectionTitles = (h: SectionHarness): string[] => [
	...[...h.panel().querySelectorAll(".atlas-inbox > .atlas-section-header .atlas-section-title")].map((el) => el.textContent ?? ""),
	...[...h.panel().querySelectorAll<HTMLElement>(".atlas-row-inbox-source")].filter((el) => el.dataset.sourceKey !== "inbox").map((el) => `[${el.querySelector(".atlas-row-text")?.textContent ?? ""}]`),
];
export const rowByKey = (h: SectionHarness, key: string): HTMLElement => h.panel().querySelector<HTMLElement>(`.atlas-inbox [data-select-key="${key}"]`)!;
