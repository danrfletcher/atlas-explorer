import { App, Menu, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type AtlasPlugin from "./main";
import { rewritePathString } from "./types";
import { normalizeHexColor } from "./statuses";
import { closeActivePopup, openColorPickerPopup } from "./status-popup";
import { TEPHRA_INSTALL_COMMAND, TEPHRA_REPO_URL, isUsableSourceName, type TephraSource } from "./tephra-client";
import type { TephraSnapshot } from "./tephra-connection";
import { renderCacheLimitSection, renderRemoteSourceRows } from "./settings-remote";

export interface AtlasSettings {
	poolFolder: string;
	excludedFolders: string[];
	/** Folders whose files are never auto-promoted into the inbox by a link or embed. Files there
	 * still show in the explorer and can still be added by hand with "+". Read through
	 * `normalizeNoAutoPromoteFolders`, never directly, so a hand-edited `data.json` is covered too. */
	noAutoPromoteFolders: string[];
	interfaceNoteAcceptAltNames: boolean;
	replaceNativeExplorerOnStartup: boolean;
	blockDisplayLength: number;
	defaultViewId: string;
	/** F8 follow-up (Dan's live drag-and-drop testing feedback): folders/modules are first-class
	 * citizens whose internal organization Atlas doesn't otherwise touch, so filing a file/block
	 * into one via drag is a deliberate exception — gated by a confirm dialog when this is on. */
	confirmAddToModule: boolean;
	/** PR 14: status-dot glow effect, ported from the reference plugin's own toggle. Lives under
	 * the "Status" settings tab even though it's stored alongside the rest of settings, same as
	 * every other simple on/off toggle in this file. */
	glowEnabled: boolean;
	/** PR 15: when a status dot replaces a row's normal icon, keep that icon visible shrunk down
	 * inside the dot instead of hiding it outright. */
	retainIcons: boolean;
	/** PR 15 (Dan-found follow-up): which color a retained icon uses — `true` matches the app
	 * background (a "cut out of the dot" look), `false` matches normal text color. Only meaningful
	 * when `retainIcons` is on. */
	retainIconMatchBackground: boolean;
	/** PR-1.F2: turns the open-note highlight (file/module/block/Item rows, `.is-active`) off and
	 * back on. Read live by `updateActiveHighlight` itself, not just hidden via CSS, so turning it
	 * off truly adds no class and turning it back on re-applies at once. Absent in an old
	 * `data.json` (pre-PR-1.F1/F2) resolves to on, via `Object.assign` against `DEFAULT_SETTINGS`. */
	highlightOpenNote: boolean;
	/** PR-1.S1 (G1): toggles the embedded MCP server on/off. Synced across devices like every other
	 * setting here — the port and bearer token it needs to actually run are device-local, in
	 * `McpTokenStore`, never in this object. Off by default: the server never starts for a vault
	 * no one has opted into exposing. */
	mcpServerEnabled: boolean;
	/** PR-1 (G1): whether a link or embed from another note may put an item in the inbox. Off by
	 * default: the inbox holds only manual promotions and "added" items. Read live by
	 * `UnitIndex.isSuppressedFromInbox`; it never unplaces anything and never changes how links
	 * resolve. Absent in an old `data.json` resolves to off, via `normalizeAutoPromotion`. */
	autoPromotion: boolean;
	/** G16: the master switch, "Turn on Tephra multi-data source vault" in the Tephra settings tab. Off by
	 * default; off means Atlas works exactly as it did before Tephra (no client, no timer, no link hook).
	 * While true on desktop, Atlas connects to Tephra and teaches Obsidian's link resolution about
	 * `[[@source:path]]` (or, if that can't be done, renders those links itself). Written only by
	 * `TephraController.setEnabled`; read through `normalizeTephraSettings`, so a hand-edited `data.json`
	 * without a real boolean loads as off. */
	tephraEnabled: boolean;
	/** G15: per-source settings, keyed by Tephra source name. A source with no entry is on for everything
	 * (`showInSearch` defaults to true). Entries are never removed by Atlas here: PR-3 cleans one up
	 * together with the source's `Sources/` link. */
	tephraSourceSettings: Record<string, TephraSourceSetting>;
	/** G9 (PR-1, internal, no UI): force the Q13 fallback renderer even when the link-resolution hook
	 * would install — for checking the fallback live. Only meaningful while `tephraEnabled` is on. */
	tephraLinkFallback: boolean;
	/** G2/R3-3/E13: the `Sources/<name>` folder links Atlas made, by source name, with the target each was
	 * given. This record is what "Atlas owns this link" means: Atlas replaces or removes only a link listed
	 * here, and `Sources/` is Atlas's only while every entry in it is a link listed here. Read through
	 * `normalizeTephraLinks`. */
	tephraLinks: Record<string, string>;
	/** PR-12 (G6/R5): the promoted sources (folders made their own source) Tephra last listed, by source name,
	 * with the folder's vault path and absolute path. Kept so that, with Tephra down at startup, the resolver, the
	 * `[[` popup and the Inbox still know them (`@tephrad:` links resolve; `[tephrad]` shows "(Tephra offline)"),
	 * as `tephraLinks` does for top-level sources. Rewritten on every online source list. Not a view, a status or
	 * a manual promotion: the views' data holds no source name. Read through `normalizeTephraPromotedRoots`. */
	tephraPromotedRoots: Record<string, { vaultPath: string; absRoot?: string }>;
	/** PR-2 (F3): where each promoted GitHub or Drive source was promoted from (the source it left and the folder's path
	 * inside it), by source name. Tephra's `source.list` gives a remote source no parent, so Atlas writes the link when
	 * its own promote succeeds and clears it on Return to parent (`RemoteParentLink`). Not a view, a status or a manual
	 * promotion. Read through `normalizeTephraRemoteParents`. */
	tephraRemoteParents: Record<string, { parent: string; folder: string }>;
	/** G2/R3-2: the Obsidian Excluded files entries Atlas added, by source name. Toggle-off removes exactly
	 * these and no entry the user wrote. Read through `normalizeTephraExcludes`. */
	tephraExcludes: Record<string, string[]>;
	/** Advanced, no UI: a loopback `http://127.0.0.1:<port>` address for Tephra instead of the default
	 * port, set by hand in `data.json` (to run a second Tephra on a scratch port). Anything that isn't a
	 * loopback http address is ignored, because the Tephra token is sent to this address. Read through
	 * `resolveTephraRpcUrl`. */
	tephraUrl?: string;
	/** G11 (PR-10): what Obsidian's "Automatically update internal links" (`alwaysUpdateLinks`) was before
	 * Atlas switched it off for the Tephra toggle. `null` or absent: Atlas has saved nothing and manages
	 * nothing. Written before the setting is changed, put back (and cleared) only when the toggle goes off,
	 * never on unload. Read through `normalizeSavedLinkSetting`. */
	tephraSavedLinkSetting?: SavedLinkSetting | null;
}

/** The saved `alwaysUpdateLinks`: `present: false` means the key was not in the vault config at all. */
export type SavedLinkSetting = { present: false } | { present: true; value: boolean };

/** G11: `tephraSavedLinkSetting` from a hand-edited `data.json`: only the two exact shapes count, else null. */
export function normalizeSavedLinkSetting(raw: unknown): SavedLinkSetting | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const { present, value } = raw as { present?: unknown; value?: unknown };
	if (present === false) return { present: false };
	if (present === true && typeof value === "boolean") return { present: true, value };
	return null;
}

export interface TephraSourceSetting {
	/** "Show in Obsidian search & graph": off means `Sources/<name>/` is in Obsidian's Excluded files. */
	showInSearch: boolean;
}

export const DEFAULT_TO_DELETE_FOLDER = "_to_delete";
export const DEFAULT_POOL_FOLDER = "_pool";

export const DEFAULT_SETTINGS: AtlasSettings = {
	poolFolder: DEFAULT_POOL_FOLDER,
	excludedFolders: [],
	noAutoPromoteFolders: [],
	interfaceNoteAcceptAltNames: false,
	replaceNativeExplorerOnStartup: true,
	blockDisplayLength: 80,
	defaultViewId: "default",
	confirmAddToModule: true,
	glowEnabled: false,
	retainIcons: false,
	retainIconMatchBackground: false,
	highlightOpenNote: true,
	mcpServerEnabled: false,
	autoPromotion: false,
	tephraEnabled: false,
	tephraSourceSettings: {},
	tephraLinkFallback: false,
	tephraLinks: {},
	tephraPromotedRoots: {},
	tephraRemoteParents: {},
	tephraExcludes: {},
};

/** PR-1 (G1): anything in `data.json` that isn't a real boolean (absent, a string, `null`...) is off,
 * the safe default, rather than being coerced by truthiness (`"false"` must not turn it on). */
export function normalizeAutoPromotion(raw: unknown): boolean {
	return typeof raw === "boolean" ? raw : false;
}

/** G16: only a real `true` turns a Tephra switch on; absent, a string like `"true"`, `"yes"`, `null`... are off. */
export function normalizeTephraFlag(raw: unknown): boolean {
	return raw === true;
}

/** G15: a hand-edited `data.json` can hold anything for `tephraSourceSettings` (`5`, `null`, an array...):
 * only a plain object counts, otherwise `{}`. Entries that aren't objects are dropped; a missing or
 * non-boolean `showInSearch` is the default (on). Always returns a fresh object, never `DEFAULT_SETTINGS`'. */
export function normalizeTephraSourceSettings(raw: unknown): Record<string, TephraSourceSetting> {
	const result: Record<string, TephraSourceSetting> = {};
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
	for (const [name, entry] of Object.entries(raw)) {
		if (name === "__proto__" || typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
		const showInSearch = (entry as { showInSearch?: unknown }).showInSearch;
		result[name] = { showInSearch: typeof showInSearch === "boolean" ? showInSearch : true };
	}
	return result;
}

/** G15/G16: the three Tephra keys of a loaded `settings` object, each made safe. */
export function normalizeTephraSettings(raw: { tephraEnabled?: unknown; tephraSourceSettings?: unknown; tephraLinkFallback?: unknown }): Pick<AtlasSettings, "tephraEnabled" | "tephraSourceSettings" | "tephraLinkFallback"> {
	return {
		tephraEnabled: normalizeTephraFlag(raw.tephraEnabled),
		tephraSourceSettings: normalizeTephraSourceSettings(raw.tephraSourceSettings),
		tephraLinkFallback: normalizeTephraFlag(raw.tephraLinkFallback),
	};
}

/** G2: `tephraLinks` from a hand-edited `data.json`. Only a plain object counts; an entry survives only when
 * its key is one safe path segment (it becomes a path under `Sources/`, so `..` or `a/b` must never get
 * through) and its value is an absolute path. Always a fresh object. */
export function normalizeTephraLinks(raw: unknown): Record<string, string> {
	const result: Record<string, string> = {};
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
	for (const [name, target] of Object.entries(raw)) {
		if (!isUsableSourceName(name) || typeof target !== "string" || !target.startsWith("/")) continue;
		result[name] = target;
	}
	return result;
}

/** R5: `tephraPromotedRoots` from a hand-edited `data.json`. An entry survives only with a usable source name, a
 * relative vault path with no `..`/empty segment, and an absolute path. Always a fresh object. */
export function normalizeTephraPromotedRoots(raw: unknown): Record<string, { vaultPath: string; absRoot?: string }> {
	const result: Record<string, { vaultPath: string; absRoot?: string }> = {};
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
	for (const [name, entry] of Object.entries(raw)) {
		if (!isUsableSourceName(name) || typeof entry !== "object" || entry === null) continue;
		const { vaultPath, absRoot } = entry as { vaultPath?: unknown; absRoot?: unknown };
		// A promoted GitHub or Drive source has no folder on disk (PR-2): no `absRoot`. A local one needs an absolute one.
		if (typeof vaultPath !== "string" || (absRoot !== undefined && (typeof absRoot !== "string" || !absRoot.startsWith("/")))) continue;
		if (vaultPath === "" || vaultPath.startsWith("/") || vaultPath.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) continue;
		result[name] = absRoot === undefined ? { vaultPath } : { vaultPath, absRoot: absRoot as string };
	}
	return result;
}

/** PR-2 (F3): `tephraRemoteParents` from a hand-edited `data.json`. An entry survives only with a usable source name, a
 * usable parent name other than itself, and a relative folder path with no `..`/empty segment. Always a fresh object. */
export function normalizeTephraRemoteParents(raw: unknown): Record<string, { parent: string; folder: string }> {
	const result: Record<string, { parent: string; folder: string }> = {};
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
	for (const [name, entry] of Object.entries(raw)) {
		if (!isUsableSourceName(name) || typeof entry !== "object" || entry === null) continue;
		const { parent, folder } = entry as { parent?: unknown; folder?: unknown };
		if (typeof parent !== "string" || typeof folder !== "string" || parent === name || !isUsableSourceName(parent)) continue;
		if (folder === "" || folder.startsWith("/") || folder.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) continue;
		result[name] = { parent, folder };
	}
	return result;
}

/** R3-2: `tephraExcludes` from a hand-edited `data.json`: a plain object of string lists, with a safe key. */
export function normalizeTephraExcludes(raw: unknown): Record<string, string[]> {
	const result: Record<string, string[]> = {};
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
	for (const [name, list] of Object.entries(raw)) {
		if (!isUsableSourceName(name) || !Array.isArray(list)) continue;
		const entries = list.filter((entry): entry is string => typeof entry === "string" && entry !== "");
		if (entries.length > 0) result[name] = entries;
	}
	return result;
}

/** True unless the source's own setting says off: a source Atlas hasn't seen yet shows in search & graph. */
export function showsInSearch(settings: Pick<AtlasSettings, "tephraSourceSettings">, sourceName: string): boolean {
	const entry = Object.prototype.hasOwnProperty.call(settings.tephraSourceSettings, sourceName) ? settings.tephraSourceSettings[sourceName] : undefined;
	return entry?.showInSearch !== false;
}

/** PR-1.F2: a hand-edited `data.json` can hold any JSON value for `highlightOpenNote` (a string,
 * a number, `null`...). The one stated rule: anything that isn't a real boolean falls back to the
 * default (on), rather than throwing or being coerced by truthiness. Also covers the key being
 * absent entirely (`undefined`), same outcome as `Object.assign` against `DEFAULT_SETTINGS` would
 * already give, so this is safe to apply unconditionally after that assign. */
export function normalizeHighlightOpenNote(raw: unknown): boolean {
	return typeof raw === "boolean" ? raw : true;
}

/** Turns a raw `noAutoPromoteFolders` value (a textarea's lines, or whatever `data.json` holds) into
 * clean vault-relative folder paths: trims, strips leading/trailing `/`, drops blanks, and drops the
 * pool folder (free blocks are never auto-promoted anyway, so it can't be listed). Anything that
 * isn't an array of strings yields `[]`. Always returns a new array. */
export function normalizeNoAutoPromoteFolders(raw: unknown, poolFolder: string): string[] {
	if (!Array.isArray(raw)) return [];
	const pool = normalizeFolderPath(poolFolder);
	const result: string[] = [];
	for (const entry of raw) {
		if (typeof entry !== "string") continue;
		const folder = normalizeFolderPath(entry);
		if (folder === "" || folder === pool || result.includes(folder)) continue;
		result.push(folder);
	}
	return result;
}

/** Rewrites listed folders for a vault rename or move (exact path or `old/` prefix, the same rule
 * `rewritePathString` applies to refs). Returns the new list only when something changed, so the
 * caller can skip a save. Callers assign and persist the result before any index rebuild runs. */
export function rewriteNoAutoPromoteFolders(folders: readonly string[], oldPath: string, newPath: string): string[] | null {
	const rewritten = folders.map((folder) => rewritePathString(folder, oldPath, newPath));
	return rewritten.some((folder, i) => folder !== folders[i]) ? rewritten : null;
}

function normalizeFolderPath(path: string): string {
	return path.trim().replace(/^\/+|\/+$/g, "");
}

/** True when `path` is a listed folder or sits under one. Case-sensitive, like `isExcluded`. */
export function isCoveredByNoAutoPromote(path: string, folders: readonly string[]): boolean {
	return folders.some((folder) => path === folder || path.startsWith(`${folder}/`));
}

/** Dot-folders + the pool folder + `_to_delete`, computed once against the live vault root. */
export function computeDefaultExcludedFolders(app: App, poolFolder: string): string[] {
	const rootFolders = app.vault
		.getRoot()
		.children.filter((child) => "children" in child)
		.map((child) => child.path);
	const dotFolders = rootFolders.filter((path) => path.startsWith("."));
	return Array.from(new Set([...dotFolders, poolFolder, DEFAULT_TO_DELETE_FOLDER]));
}

type SettingsTabId = "basic" | "status" | "tephra";

/** The vault itself is a Tephra source named `notes`; its row has no per-source toggles (G15). */
export const TEPHRA_VAULT_SOURCE_NAME = "notes";

export class AtlasSettingTab extends PluginSettingTab {
	/** Not persisted — resets to "Basic" each time the settings panel is reopened, same as any
	 * other Obsidian settings tab's in-session UI state. */
	private activeTab: SettingsTabId = "basic";
	/** Stops the live updates of the Tephra tab's connection section; set while that tab is on screen. */
	private stopTephraUpdates: (() => void) | null = null;

	constructor(app: App, private plugin: AtlasPlugin) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		this.releaseTephraUpdates();
		containerEl.empty();

		const tabBar = containerEl.createDiv({ cls: "atlas-settings-tabs" });
		this.renderTabButton(tabBar, "basic", "Basic");
		this.renderTabButton(tabBar, "status", "Status");
		this.renderTabButton(tabBar, "tephra", "Tephra");

		const body = containerEl.createDiv({ cls: "atlas-settings-body" });
		if (this.activeTab === "basic") this.renderBasicTab(body);
		else if (this.activeTab === "tephra") this.renderTephraTab(body);
		else this.renderStatusTab(body);
	}

	/** PR-9 (G13): selects a tab before the panel is opened (the status bar opens it on the Tephra tab). If this
	 * tab is already on screen it redraws at once; otherwise Obsidian's own `display()` call will draw it. */
	showTab(id: SettingsTabId): void {
		this.activeTab = id;
		if (this.containerEl.isConnected) this.display();
	}

	/** Closing the settings window: the Tephra tab's live updates must not outlive it. */
	hide(): void {
		this.releaseTephraUpdates();
	}

	private releaseTephraUpdates(): void {
		this.stopTephraUpdates?.();
		this.stopTephraUpdates = null;
	}

	private renderTabButton(tabBar: HTMLElement, id: SettingsTabId, label: string): void {
		const btn = tabBar.createEl("button", { text: label, cls: "atlas-settings-tab" });
		if (this.activeTab === id) btn.addClass("is-active");
		btn.addEventListener("click", () => {
			if (this.activeTab === id) return;
			this.activeTab = id;
			this.display();
		});
	}

	// ---------- Basic tab (everything that existed before PR 14) ----------

	private renderBasicTab(containerEl: HTMLElement): void {
		new Setting(containerEl)
			.setName("Pool folder")
			.setDesc("Where free blocks live. Created on demand the first time you add a block.")
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_POOL_FOLDER)
					.setValue(this.plugin.settings.poolFolder)
					.onChange(async (value) => {
						const oldPoolFolder = this.plugin.settings.poolFolder;
						const newPoolFolder = value.trim() || DEFAULT_POOL_FOLDER;
						this.plugin.settings.poolFolder = newPoolFolder;
						await this.plugin.saveSettings();
						await this.plugin.handlePoolFolderChanged(oldPoolFolder, newPoolFolder);
					})
			);

		new Setting(containerEl)
			.setName("Excluded folders")
			.setDesc(
				"One per line. These never appear in the explorer, and their files never appear in any inbox — except files in the pool folder, which still show as free blocks."
			)
			.addTextArea((text) =>
				text
					.setPlaceholder(".obsidian\n.git\n.trash")
					.setValue(this.plugin.settings.excludedFolders.join("\n"))
					.onChange(async (value) => {
						this.plugin.settings.excludedFolders = value
							.split("\n")
							.map((line) => line.trim())
							.filter((line) => line.length > 0);
						await this.plugin.saveSettings();
						this.plugin.unitIndex.rebuild();
					})
			);

		new Setting(containerEl)
			.setName("Never auto-promote from these folders")
			.setDesc(
				"One per line. Files here still show in the explorer and can be added with +, but links and embeds never promote them into the inbox. The pool folder can't be listed."
			)
			.addTextArea((text) =>
				text
					.setPlaceholder("Attachments")
					.setValue(this.plugin.settings.noAutoPromoteFolders.join("\n"))
					.onChange(async (value) => {
						// Always a fresh array: the shared DEFAULT_SETTINGS entry must never change.
						this.plugin.settings.noAutoPromoteFolders = normalizeNoAutoPromoteFolders(
							value.split("\n"),
							this.plugin.settings.poolFolder
						);
						await this.plugin.saveSettings();
						this.plugin.unitIndex.rebuild();
					})
			);

		new Setting(containerEl)
			.setName("Auto-promote linked items")
			.setDesc("When on, a file, folder or block that another note links to or embeds appears in the inbox on its own. When off (the default), the inbox holds only what you add with + or promote by hand. Items already placed in a view stay where they are either way, and the 'Never auto-promote from these folders' list still applies when this is on.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.autoPromotion).onChange(async (value) => {
					this.plugin.settings.autoPromotion = value;
					await this.plugin.saveSettings();
					this.plugin.refreshExplorerViews();
				})
			);

		new Setting(containerEl)
			.setName("Interface note convention")
			.setDesc("A folder's interface note is always <Folder>/<Folder>.md. Also accept index.md / README.md as a fallback.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.interfaceNoteAcceptAltNames).onChange(async (value) => {
					this.plugin.settings.interfaceNoteAcceptAltNames = value;
					await this.plugin.saveSettings();
					this.plugin.unitIndex.rebuild();
				})
			);

		new Setting(containerEl)
			.setName("Replace native explorer on startup")
			.setDesc("Make Atlas the active view in the left sidebar on launch. The native explorer stays available as a tab.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.replaceNativeExplorerOnStartup).onChange(async (value) => {
					this.plugin.settings.replaceNativeExplorerOnStartup = value;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Block display length")
			.setDesc("How many characters of a free block's first line to show in the explorer.")
			.addText((text) =>
				text.setValue(String(this.plugin.settings.blockDisplayLength)).onChange(async (value) => {
					const parsed = Number.parseInt(value, 10);
					if (Number.isFinite(parsed) && parsed > 0) {
						this.plugin.settings.blockDisplayLength = parsed;
						await this.plugin.saveSettings();
					}
				})
			);

		new Setting(containerEl)
			.setName("Confirm before adding a unit to a module")
			.setDesc(
				"Dragging a file or block onto a module files it into that module on disk — a deliberate exception to Atlas never otherwise touching a module's internal organization. When on, asks first. When off, it happens immediately."
			)
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.confirmAddToModule).onChange(async (value) => {
					this.plugin.settings.confirmAddToModule = value;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Highlight the open note")
			.setDesc("Give the row(s) standing for the note open in the editor a visible highlight — the file row, its module's row if it's the interface note, and any of its blocks. Turn off to go back to no highlight.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.highlightOpenNote).onChange(async (value) => {
					this.plugin.settings.highlightOpenNote = value;
					await this.plugin.saveSettings();
					this.plugin.refreshExplorerViews();
				})
			);

		new Setting(containerEl)
			.setName("Default view on launch")
			// Only "Default" exists until F9 (views) ships — the dropdown is wired up now so it needs
			// no rework later, it just has one option today.
			.setDesc("Which view Atlas opens to when the vault loads.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("default", "Default")
					.setValue(this.plugin.settings.defaultViewId)
					.onChange(async (value) => {
						this.plugin.settings.defaultViewId = value;
						await this.plugin.saveSettings();
					})
			);

		this.renderMcpServerSection(containerEl);
	}

	// ---------- MCP server (PR-1.S1) ----------

	/** G1/F5: the toggle, port and token live here. On mobile, the section renders a short note
	 * and nothing else — `AtlasPlugin` never even constructs the server or does token work there,
	 * so there is genuinely nothing to show (F5: "no listener, port or token work happens on
	 * mobile at all"). */
	private renderMcpServerSection(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("MCP server").setHeading();

		if (Platform.isMobile) {
			containerEl.createEl("p", {
				text: "The MCP server (which lets an agent read Atlas over a local endpoint) runs on desktop only.",
				cls: "setting-item-description",
			});
			return;
		}

		containerEl.createEl("p", {
			text: "Lets an agent (running on this same machine) read Atlas's vault identity over a local endpoint. The port and token below are specific to this device and never leave it.",
			cls: "setting-item-description",
		});

		new Setting(containerEl)
			.setName("Enable MCP server")
			.setDesc("Starts a localhost-only MCP endpoint other agents on this machine can call.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.mcpServerEnabled).onChange(async (value) => {
					this.plugin.settings.mcpServerEnabled = value;
					await this.plugin.saveSettings();
					if (value) await this.plugin.mcpServer?.start();
					else await this.plugin.mcpServer?.stop();
					this.display();
				})
			);

		// G1: the port/token row only ever shows once the server is actually meant to be running —
		// matching "never starts until enabled", rather than inviting a copy/use of a token for a
		// server that isn't listening.
		if (!this.plugin.settings.mcpServerEnabled) return;

		const credentials = this.plugin.mcpTokenStore.get();

		new Setting(containerEl)
			.setName("Port")
			.setDesc(
				"127.0.0.1 only — never reachable from another device. 1024–65535. Committed on blur or Enter (not every keystroke), and restarts the server if it's enabled."
			)
			.addText((text) => {
				text.setValue(String(credentials.port));
				let pendingValue = String(credentials.port);
				text.onChange((value) => {
					pendingValue = value;
				});
				// R12: the previous version committed (and restarted) on every keystroke, so typing
				// "30000" character by character bound 3000 along the way — and if some in-range
				// prefix happened to already be taken, the server was left stopped by a port the
				// user never actually chose, with no further commit to recover since the final
				// keystroke saw `isRunning() === false` and skipped the restart. Deferring the
				// commit to blur/Enter means only the value the user actually settled on is ever
				// validated, stored or bound.
				const commitPort = async () => {
					const parsed = Number.parseInt(pendingValue, 10);
					if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) return;
					const current = this.plugin.mcpTokenStore.get();
					if (parsed === current.port) return;
					this.plugin.mcpTokenStore.set({ ...current, port: parsed });
					// R12: restart against the user's own saved intent (`settings.mcpServerEnabled`),
					// not `isRunning()` — a prior failed start (e.g. the old port was taken) leaves
					// `isRunning()` false even though the user's intent is "on"; reading intent
					// instead means fixing the port by committing a free one still brings the server
					// up, rather than leaving it silently off because of a stale `isRunning()` read.
					if (this.plugin.settings.mcpServerEnabled) {
						await this.plugin.mcpServer?.stop();
						await this.plugin.mcpServer?.start();
					}
				};
				text.inputEl.addEventListener("blur", () => void commitPort());
				text.inputEl.addEventListener("keydown", (evt) => {
					if (evt.key !== "Enter") return;
					evt.preventDefault();
					void commitPort();
				});
			});

		new Setting(containerEl)
			.setName("Token")
			.setDesc("Device-local bearer token every request must present. Regenerating it rejects the old value at once.")
			.addText((text) => {
				text.setValue(credentials.token);
				text.setDisabled(true);
			})
			.addExtraButton((btn) =>
				btn
					.setIcon("copy")
					.setTooltip("Copy token")
					.onClick(() => {
						void navigator.clipboard.writeText(this.plugin.mcpTokenStore.get().token);
						new Notice("Atlas: MCP token copied to the clipboard.");
					})
			)
			.addButton((btn) =>
				btn.setButtonText("Regenerate").onClick(() => {
					this.plugin.mcpTokenStore.regenerate();
					new Notice("Atlas: MCP token regenerated — the old token no longer works.");
					this.display();
				})
			);
	}

	// ---------- Tephra tab (G15/G16) ----------

	/** G15/G16: the explanation, the master toggle, and — only while the toggle is on — the connection
	 * status and the list of Tephra sources. Atlas never starts or installs Tephra from here (F7): the tab
	 * only shows the command. On mobile the toggle is disabled and Atlas behaves as with it off. */
	private renderTephraTab(containerEl: HTMLElement): void {
		// PR-10 (G11): opening the Tephra tab puts Obsidian's link updating back off if Dan turned it on. A no-op with the toggle off.
		void this.plugin.tephraLinkSetting?.ensureOff();
		const intro = containerEl.createEl("p", { cls: "setting-item-description atlas-tephra-intro" });
		intro.appendText(
			"Tephra is a local program that indexes any number of folders (\"sources\") on this Mac, including code repositories and other vaults, into one link graph. With it on, Atlas lists each source and can link between them. "
		);
		this.createRepoLink(intro);

		const isMobile = Platform.isMobile;
		if (isMobile) {
			containerEl.createEl("p", {
				text: "Tephra runs on a Mac only. On this device Atlas behaves as if this switch were off.",
				cls: "setting-item-description atlas-tephra-mobile-note",
			});
		}

		const enabled = this.plugin.settings.tephraEnabled && !isMobile;
		new Setting(containerEl)
			.setName("Turn on Tephra multi-data source vault")
			.setDesc("Off by default. While off, Atlas works exactly as it did before Tephra: no connection, no background checks, no changes to your links.")
			.addToggle((toggle) => {
				toggle.setValue(enabled);
				if (isMobile) toggle.setDisabled(true);
				toggle.onChange(async (value) => {
					await this.plugin.setTephraEnabled(value);
					this.display();
				});
			});

		containerEl.createEl("p", {
			text: "Turn this switch off before uninstalling Atlas. Atlas's Tephra changes are only undone when it is switched off here; uninstalling or disabling Atlas leaves them in place.",
			cls: "setting-item-description atlas-tephra-uninstall-note",
		});

		if (!enabled) return;

		const live = containerEl.createDiv({ cls: "atlas-tephra-live" });
		const connection = this.plugin.tephraConnection;
		const render = (snapshot: TephraSnapshot) => this.renderTephraLive(live, snapshot);
		render(connection?.getSnapshot() ?? { state: "off", checked: false, sources: [], error: null });
		if (connection) {
			// The 10 s check can change the status or the list while this tab is open: redraw only this section.
			const unsubscribe = connection.onChange((snapshot) => {
				const scroller = containerEl.closest(".vertical-tab-content");
				const scrollTop = scroller?.scrollTop ?? 0;
				render(snapshot);
				if (scroller) scroller.scrollTop = scrollTop;
			});
			this.stopTephraUpdates = unsubscribe;
		}
	}

	private createRepoLink(parent: HTMLElement): void {
		const link = parent.createEl("a", { text: TEPHRA_REPO_URL, href: TEPHRA_REPO_URL });
		link.setAttribute("target", "_blank");
		link.setAttribute("rel", "noopener");
	}

	private renderTephraLive(containerEl: HTMLElement, snapshot: TephraSnapshot): void {
		containerEl.empty();
		const status = containerEl.createDiv({ cls: "atlas-tephra-connection" });
		if (snapshot.state === "online") {
			status.addClass("is-online");
			status.createSpan({ text: "Connected to Tephra." });
		} else if (!snapshot.checked) {
			status.createSpan({ text: "Checking for Tephra…" });
			return;
		} else {
			status.addClass("is-offline");
			status.createEl("p", { text: "Tephra isn't running." });
			const help = status.createEl("p", { cls: "setting-item-description" });
			help.appendText("To install and start it, run ");
			help.createEl("code", { text: TEPHRA_INSTALL_COMMAND });
			help.appendText(" in a terminal. See ");
			this.createRepoLink(help);
			help.appendText(". Atlas checks again every 10 seconds, so this updates on its own once Tephra starts.");
			return;
		}

		new Setting(containerEl).setName("Sources").setHeading();
		if (snapshot.sources.length === 0) {
			containerEl.createEl("p", { text: "Tephra has no sources yet.", cls: "setting-item-description" });
			return;
		}
		for (const source of snapshot.sources) this.renderTephraSource(containerEl, source);
		// PR-13 (G14): the cache limit, once there is a GitHub or Drive source to hold downloaded files.
		const remote = this.plugin.remote;
		if (remote && snapshot.sources.some((source) => source.remote)) renderCacheLimitSection(containerEl, remote);
	}

	private renderTephraSource(containerEl: HTMLElement, source: TephraSource): void {
		const card = containerEl.createDiv({ cls: "atlas-tephra-source" });
		const row = new Setting(card).setName(source.name).setDesc(source.path).setClass("atlas-tephra-source-row");
		row.controlEl?.createSpan({ text: source.status, cls: `atlas-tephra-source-status is-${source.status}` });
		if (source.name === TEPHRA_VAULT_SOURCE_NAME) return; // the vault: no toggles
		renderRemoteSourceRows(card, source, this.plugin.tephraConnection?.getSnapshot().state === "online", this.plugin.remote ?? null);

		new Setting(card)
			.setName("Show in Obsidian search & graph")
			.setDesc(`When off, Sources/${source.name}/ is added to Obsidian's Excluded files.`)
			.setClass("atlas-tephra-source-setting")
			.addToggle((toggle) =>
				toggle.setValue(showsInSearch(this.plugin.settings, source.name)).onChange(async (value) => {
					this.plugin.settings.tephraSourceSettings[source.name] = { showInSearch: value };
					await this.plugin.saveSettings();
					// The Excluded files entry and Atlas's record of it change inside the Sources folder's job chain, which
					// reads the setting when it reconciles: a sync already running can't undo this with a stale value.
					await this.plugin.sourcesFolder.resync();
				})
			);
	}

	// ---------- Status tab (PR 14: data model + settings only, no tree rendering/assignment yet) ----------

	private renderStatusTab(containerEl: HTMLElement): void {
		containerEl.createEl("p", {
			text: "Define named status sets here. Assigning a status set to an item happens from its right-click menu in the explorer (coming in a later PR) — this tab only manages the sets themselves.",
			cls: "setting-item-description",
		});

		this.renderStatusSets(containerEl);
		this.renderColorPalette(containerEl);
		this.renderDesign(containerEl);
	}

	private renderStatusSets(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Status sets").setHeading();

		const statusesManager = this.plugin.statusesManager;
		for (const set of statusesManager.getStatusSets()) {
			const wrapper = containerEl.createDiv({ cls: "atlas-status-set-card" });

			new Setting(wrapper)
				.setName("Status set name")
				.addText((text) =>
					text.setValue(set.name).onChange((value) => {
						statusesManager.renameStatusSet(set.id, value);
					})
				)
				.addExtraButton((btn) =>
					btn
						.setIcon("trash")
						.setTooltip("Delete status set")
						.onClick(() => {
							statusesManager.deleteStatusSet(set.id);
							this.display();
						})
				);

			const list = wrapper.createDiv({ cls: "atlas-status-list" });
			set.statuses.forEach((status, idx) => {
				const isDefault = status.id === set.defaultStatusId;
				const row = new Setting(list).setClass("atlas-status-row");

				// PR 14 fix (Dan-found while testing PR 16): this used to be a bare native
				// `<input type="color">`, which only ever offers the OS color picker — the shared
				// Color Palette below was never actually reachable from here despite the section's
				// own description claiming it's "offered by every status-color picker." Now a
				// clickable swatch that opens the real palette-grid-plus-custom popup, matching the
				// reference plugin's own equivalent.
				const swatch = row.controlEl.createDiv({ cls: "atlas-status-swatch" });
				swatch.setCssStyles({ backgroundColor: normalizeHexColor(status.color) });
				swatch.setAttribute("role", "button");
				swatch.setAttribute("aria-label", "Change color");
				swatch.addEventListener("click", () => {
					openColorPickerPopup({
						anchor: swatch,
						palette: statusesManager.getColorPalette(),
						currentColor: normalizeHexColor(status.color),
						onPick: (hex) => {
							statusesManager.updateStatus(set.id, status.id, { color: hex });
							swatch.setCssStyles({ backgroundColor: hex });
						},
						onSaveToPalette: (hex) => {
							// Reviewer-caught (A22): matching the existing dedicated "Add color to
							// palette" button's own behavior a few sections down, which already calls
							// this.display() after the same addPaletteColor call — without it, the
							// separate always-visible Color Palette section below wouldn't show the
							// new swatch until something unrelated triggered a re-render. Closing the
							// popup first (rather than leaving it open, matching the reference
							// plugin's own behavior) avoids a worse problem `display()` would
							// otherwise introduce here: it rebuilds this exact row's swatch element,
							// so a still-open popup's `onPick` would go on updating a now-detached
							// node instead of the fresh one — full re-render and an anchored popup
							// staying open don't mix safely in this settings panel's architecture.
							closeActivePopup();
							statusesManager.addPaletteColor(hex);
							this.display();
						},
					});
				});

				row.addText((text) =>
					text.setValue(status.label).onChange((value) => {
						statusesManager.updateStatus(set.id, status.id, { label: value });
					})
				);

				const badges = row.controlEl.createDiv({ cls: "atlas-status-badges" });
				if (isDefault) badges.createSpan({ cls: "atlas-status-badge", text: "Default" });
				if (status.isCompleted) badges.createSpan({ cls: "atlas-status-badge", text: "Completed" });
				if (status.isCancelled) badges.createSpan({ cls: "atlas-status-badge", text: "Cancelled" });

				// Completed/cancelled + reorder + default all fold into one "more actions" menu
				// instead of a row of toggles — a full toggle-plus-label pair per flag didn't fit in
				// the settings panel's actual width (measured live: ~645px of controls in a ~300px
				// row), the same space-budget problem the reference plugin's own "more actions" popup
				// solves for the identical set of actions. Reusing Atlas's own `Menu` import (already
				// used elsewhere, e.g. the explorer's row context menus) rather than adding a new
				// popup utility just for this.
				row.addExtraButton((btn) => {
					btn.setIcon("more-vertical").setTooltip("More actions");
					btn.onClick(() => {
						const menu = new Menu();
						const rect = btn.extraSettingsEl.getBoundingClientRect();
						if (!isDefault) {
							menu.addItem((item) =>
								item
									.setTitle("Make default")
									.setIcon("star")
									.onClick(() => {
										statusesManager.setDefaultStatus(set.id, status.id);
										this.display();
									})
							);
						}
						menu.addItem((item) =>
							item
								.setTitle(status.isCompleted ? "Unmark as completed" : "Mark as completed")
								.setIcon("check-circle")
								.onClick(() => {
									statusesManager.setStatusCompleted(set.id, status.id, !status.isCompleted);
									this.display();
								})
						);
						menu.addItem((item) =>
							item
								.setTitle(status.isCancelled ? "Unmark as cancelled" : "Mark as cancelled")
								.setIcon("x-circle")
								.onClick(() => {
									statusesManager.setStatusCancelled(set.id, status.id, !status.isCancelled);
									this.display();
								})
						);
						menu.addSeparator();
						menu.addItem((item) =>
							item
								.setTitle("Move up")
								.setIcon("arrow-up")
								.setDisabled(idx === 0)
								.onClick(() => {
									const order = set.statuses.map((s) => s.id);
									[order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
									statusesManager.reorderStatuses(set.id, order);
									this.display();
								})
						);
						menu.addItem((item) =>
							item
								.setTitle("Move down")
								.setIcon("arrow-down")
								.setDisabled(idx === set.statuses.length - 1)
								.onClick(() => {
									const order = set.statuses.map((s) => s.id);
									[order[idx + 1], order[idx]] = [order[idx], order[idx + 1]];
									statusesManager.reorderStatuses(set.id, order);
									this.display();
								})
						);
						menu.addSeparator();
						menu.addItem((item) =>
							item
								.setTitle("Remove status")
								.setIcon("trash")
								.onClick(() => {
									statusesManager.removeStatus(set.id, status.id);
									this.display();
								})
						);
						menu.showAtPosition({ x: rect.left, y: rect.bottom });
					});
				});
			});

			new Setting(wrapper).addButton((btn) =>
				btn.setButtonText("Add status").onClick(() => {
					statusesManager.addStatus(set.id, "New status", "#888888");
					this.display();
				})
			);
		}

		new Setting(containerEl).addButton((btn) =>
			btn
				.setButtonText("New status set")
				.setCta()
				.onClick(() => {
					statusesManager.createStatusSet("New status set");
					this.display();
				})
		);
	}

	private renderColorPalette(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Color palette").setHeading();
		containerEl.createEl("p", {
			text: "Shared swatches offered by every status-color picker above, in addition to a fully custom color.",
			cls: "setting-item-description",
		});

		const statusesManager = this.plugin.statusesManager;
		const grid = containerEl.createDiv({ cls: "atlas-palette-grid" });
		for (const hex of statusesManager.getColorPalette()) {
			const item = grid.createDiv({ cls: "atlas-palette-item" });
			const swatch = item.createDiv({ cls: "atlas-palette-swatch" });
			swatch.setCssStyles({ backgroundColor: hex });
			swatch.setAttribute("title", hex);
			const removeBtn = item.createSpan({ cls: "atlas-palette-remove", text: "×" });
			removeBtn.setAttribute("role", "button");
			removeBtn.setAttribute("aria-label", `Remove ${hex} from palette`);
			removeBtn.addEventListener("click", () => {
				statusesManager.removePaletteColor(hex);
				this.display();
			});
		}

		const addWrapper = containerEl.createDiv({ cls: "atlas-palette-add" });
		const colorInput = addWrapper.createEl("input", { type: "color" });
		colorInput.value = "#888888";
		const addBtn = addWrapper.createEl("button", { text: "Add color to palette" });
		addBtn.addEventListener("click", () => {
			statusesManager.addPaletteColor(colorInput.value);
			this.display();
		});
	}

	private renderDesign(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Design").setHeading();

		new Setting(containerEl)
			.setName("Glow")
			.setDesc("Adds a soft glow around status dots.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.glowEnabled).onChange(async (value) => {
					this.plugin.settings.glowEnabled = value;
					await this.plugin.saveSettings();
					this.plugin.refreshExplorerViews();
				})
			);

		new Setting(containerEl)
			.setName("Retain icons")
			.setDesc("When a status is assigned, keep the item's normal icon visible, shrunk down inside the status dot, instead of replacing it outright.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.retainIcons).onChange(async (value) => {
					this.plugin.settings.retainIcons = value;
					await this.plugin.saveSettings();
					this.plugin.refreshExplorerViews();
				})
			);

		new Setting(containerEl)
			.setName("Retained icon color")
			.setDesc("Only matters when \"Retain icons\" is on. Match the icon to normal text color, or to the app's background color.")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("text", "Match text color")
					.addOption("background", "Match background color")
					.setValue(this.plugin.settings.retainIconMatchBackground ? "background" : "text")
					.onChange(async (value) => {
						this.plugin.settings.retainIconMatchBackground = value === "background";
						await this.plugin.saveSettings();
						this.plugin.refreshExplorerViews();
					})
			);
	}
}
