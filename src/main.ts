import { Debouncer, FileSystemAdapter, Notice, Platform, Plugin, TAbstractFile, TFile, TFolder, WorkspaceLeaf, debounce } from "obsidian";
import {
	AtlasSettingTab,
	AtlasSettings,
	DEFAULT_SETTINGS,
	computeDefaultExcludedFolders,
	normalizeAutoPromotion,
	normalizeHighlightOpenNote,
	normalizeNoAutoPromoteFolders,
	normalizeSavedLinkSetting,
	normalizeTephraExcludes,
	normalizeTephraLinks,
	normalizeTephraPromotedRoots,
	normalizeTephraRemoteParents,
	normalizeTephraSettings,
	showsInSearch,
	rewriteNoAutoPromoteFolders,
} from "./settings";
import { UnitIndex, sanitizeHiddenModuleItems, sanitizeShowHiddenModules } from "./unit-index";
import { AddedItem, UnitRef, View } from "./types";
import { registerAddBlockCommand } from "./commands";
import { AtlasLinkSuggest } from "./link-suggest";
import { applySuggesterPrecedence, removeSuggesterPrecedence } from "./suggester-precedence";
import { FreeBlockTextCache, freeBlockLivePreviewPlugin, registerBlockLinkDisplayPostProcessor } from "./block-link-display";
import { SourceLinkController } from "./source-link-controller";
import { TephraClient, TEPHRA_RPC_URL, resolveTephraDataDir, resolveTephraRpcUrl, type TephraSource } from "./tephra-client";
import { TephraConnection } from "./tephra-connection";
import { TephraController } from "./tephra-controller";
import { TephraStatusBar } from "./tephra-status-bar";
import { TephraStarter } from "./tephra-start";
import { SourcesFolder } from "./sources-folder";
import { SourceActions } from "./source-actions";
import { SourceRenamer } from "./source-rename";
import { SourcePromoter } from "./source-promote";
import { bindPromotedRoots } from "./promoted-roots";
import { prunedRemoteParents } from "./remote-parents";
import type { RemoteParentLinks } from "./source-roots";
import { getPromotedRoots, setPromotedRoots, type PromotedRootLike } from "./source-links";
import { captureRenameTabs, type RenameTabLeaf } from "./source-rename-tabs";
import { renameWindowFoldPaths } from "./fold-state";
import { remapSourceStores, sourcePrefix } from "./source-rename-remap";
import { pruneExpandedInboxSources, sanitizeExpandedInboxSources } from "./inbox-sections";
import { pickFolder } from "./pick-folder";
import { askConfirm, ConfirmModal } from "./modals";
import { SourceDeleteClassifier } from "./source-delete-classifier";
import { isInSourcesFolder, skipsSourcesFolder } from "./sources-path";
import { nodeSourcesFs, existsOnDisk, realPath } from "./sources-fs";
import { RemoteServices } from "./remote-services";
import { RemoteSwitcherModal } from "./remote-quick-switcher";
import { withRemoteLinkRoots } from "./remote-paths";
import type { RemoteKind } from "./remote-model";
import { openSourceFile } from "./source-open";
import * as os from "os";
import { vaultExcludeConfig } from "./source-excludes";
import { refreshExcludedFilesPane } from "./tephra-exclude";
import { registerTephraTeardown } from "./tephra-teardown";
import { obsidianTephraRequest } from "./tephra-request-obsidian";
import { openNodeWebSocket } from "./tephra-socket-node";
import { registerBrokenSourceLinkHover } from "./source-link-hover";
import { registerSourceLinkFallbackPostProcessor, sourceLinkLivePreviewPlugin } from "./source-link-fallback";
import { ViewsManager } from "./views";
import { HIERARCHIES_VERSION } from "./hierarchies";
import { backupDataFile, migrateHierarchies, needsHierarchyMigration } from "./hierarchy-migration";
import { FolderLiveRefresh } from "./folder-live-refresh";
import { parentFolderPath } from "./folder-source";
import { ATLAS_VIEW_TYPE, AtlasExplorerView, refreshExplorersOnTephraChange } from "./explorer-view";
import { registerSortIcons } from "./sort";
import { registerF10Commands } from "./f10-commands";
import { closeNameDialog, openNameDialog } from "./name-dialog";
import { closeRemoteAddDialog } from "./remote-add-modal";
import { GraduationController } from "./graduation";
import { noticeIfLinksNotUpdated } from "./links-notice";
import { TephraLinkSetting, readStoredVaultConfig } from "./tephra-link-setting";
import { TephraRenameQueue, reportQueueWriteErrorOnce, resolveTephraRenameQueuePath } from "./tephra-rename-queue";
import { nodeQueueStorage } from "./tephra-rename-queue-fs";
import { TephraRenameForwarder } from "./tephra-rename-forwarder";
import { registerTestHarness } from "./test-harness";
import { DEFAULT_COLOR_PALETTE, StatusSet, StatusesManager } from "./statuses";
import { ApiHeadersStore } from "./api-headers-store";
import { FolderSourcePathStore } from "./folder-source-path-store";
import { resolveOutsidePath } from "./folder-source-outside";
import { FolderSourceOutsideWatchers } from "./folder-source-outside-watcher";
import { ApiSourceController } from "./api-source-controller";
import { CsvSourceController } from "./csv-source-controller";
import { MarkdownTableSourceController } from "./markdown-table-source-controller";
import { ExternalMoveDetector } from "./external-move";
import { McpTokenStore } from "./mcp-token-store";
import { McpServer, shouldAutoStartMcpServer } from "./mcp-server";
import { createAtlasStatusTool } from "./mcp-tools";
import { McpTool } from "./mcp-protocol";
import { createGetNodeStatusTool, createListNodesTool, createListStatusSetsTool, createListViewsTool, createSetNodeStatusTool } from "./mcp-status-tools";
import { createAddNodeTool, createCreateFolderTool, createMoveNodeTool, createRemoveNodeTool, createRenameFolderTool } from "./mcp-arrange-tools";
import { RENDER_LOG_FILE, RenderLog, withRenderCause } from "./render-log";
import { ATLAS_LINKS_VIEW_TYPE, openBacklinkRow, TephraBacklinksSection } from "./backlinks-section";
import { AtlasLinksView } from "./atlas-links-view";
import { TephraGraphSync } from "./tephra-graph-sync";

interface AtlasData {
	settings: AtlasSettings;
	manualPromotions: UnitRef[];
	views: View[];
	activeViewId: string;
	/** PR 10: vault paths of module-internal subfolders currently expanded in a Module Contents
	 * modal — a flat set is enough since folder paths are already unique/absolute across the vault,
	 * no need to key by module. Absence = collapsed (the default for a folder never opened before). */
	expandedModuleFolders: string[];
	/** Atlas-28: fold keys (`notes` for the vault, else `source.name`) of the unfolded root source rows in the Inbox
	 * when Tephra is on. Global across views. Absent = every source collapsed. */
	expandedInboxSources: string[];
	/** PR 14: named status sets, ported from the reference plugin's own model. */
	statusSets: StatusSet[];
	/** PR 14: shared/global palette offered by every status-color picker. */
	colorPalette: string[];
	/** PR-2: per-view dismiss state (view id -> dismissed refs) plus one separate global-scope set —
	 * a global dismiss is a single entry here, never enumerated into every view's own map. */
	dismissedByView: Record<string, UnitRef[]>;
	dismissedGlobal: UnitRef[];
	/** PR-2: units manually added to the inbox via "+", distinct from `manualPromotions`. */
	addedItems: AddedItem[];
	/** PR-2 (G2): module path -> vault paths of items hidden inside that module's Module Contents
	 * modal. Absent in a `data.json` written before this existed (read as nothing hidden). */
	hiddenModuleItems: Record<string, string[]>;
	/** Show hidden in Module contents (PR-4 of "Hierarchies per item"): view id -> module path -> true, for the
	 * modules whose hidden rows are shown (dimmed) in that view. Off is simply absent, so a `data.json` from
	 * before this key existed reads as off everywhere. */
	showHiddenModuleItems?: Record<string, Record<string, true>>;
	/** Hierarchies per item (PR-1): set once the stored views are in the hierarchies shape. Absent on a
	 * `data.json` written before the upgrade, and left absent when the upgrade could not run (its backup
	 * could not be written), so the next load tries again. */
	hierarchiesVersion?: number;
}

/** Prefix of the `folderLiveRefresh` key for a module's Disk repaint (as opposed to a Folder source's node id). */
const DISK_REFRESH_KEY_PREFIX = "disk:";

export default class AtlasPlugin extends Plugin {
	declare settings: AtlasSettings;
	manualPromotions: UnitRef[];
	/** PR-2: staged at load time, then handed to `UnitIndex`, which becomes authoritative — same
	 * lifecycle as `manualPromotions` above. */
	private dismissedByView: Record<string, UnitRef[]>;
	private dismissedGlobal: UnitRef[];
	private addedItems: AddedItem[];
	private hiddenModuleItems: Record<string, string[]>;
	/** Runtime form of `AtlasData.showHiddenModuleItems` (view id -> module path -> true). */
	private showHiddenModuleItems: Record<string, Record<string, true>> = {};
	/** PR 10: runtime form of `AtlasData.expandedModuleFolders` — a `Set` for O(1) membership checks
	 * from the modal, which re-checks every visible subfolder's expanded state on each open. */
	private expandedModuleFolders: Set<string>;
	/** Atlas-28: runtime form of `AtlasData.expandedInboxSources`. */
	private expandedInboxSources: Set<string>;
	unitIndex: UnitIndex;
	viewsManager: ViewsManager;
	statusesManager: StatusesManager;
	/** G13: device-local (never-synced) storage for API data-source request headers. */
	apiHeadersStore: ApiHeadersStore;
	/** PR-5 (G6/F6): device-local (never-synced) storage for Outside-Vault Folder source absolute
	 * paths — its own store, separate from `apiHeadersStore`, so the two never interact. */
	folderSourcePathStore: FolderSourcePathStore;
	/** PR-2 (G6/G9): live watchers on the active view's Outside-Vault Folder sources, one per folder. */
	outsideFolderWatchers: FolderSourceOutsideWatchers;
	/** G1/G6/G11: the fetch → map → merge → persist pipeline for API-backed Folders. */
	apiSourceController: ApiSourceController;
	/** PR-7 (G17-G19/G21-G23): the read → parse → map → merge → persist pipeline for CSV-backed
	 * Folders — a vault file read stands in for `apiSourceController`'s HTTP fetch. */
	csvSourceController: CsvSourceController;
	/** PR-8 (G17-G20/G22-G24): the read → parse → map → merge → persist pipeline for Markdown-Table-
	 * backed Folders — same shape as `csvSourceController`, with a parsed table's rows standing in for
	 * CSV's own parsed rows. */
	markdownTableSourceController: MarkdownTableSourceController;
	/** Public so the explorer (F8/F11) can reuse it instead of re-reading free-block files on every render. */
	freeBlockTextCache: FreeBlockTextCache;
	private linkSuggest: AtlasLinkSuggest;
	/** G9: installs the `[[@source:path]]` link-resolution hook (or the Q13 fallback renderer) while
	 * `settings.tephraEnabled` is on. Public: the fallback renderers read its mode. */
	sourceLinks: SourceLinkController;
	/** G16: owns the Tephra connection. Nothing is built or started unless the toggle is on and this is
	 * desktop; `onunload` only stops its timer. */
	tephraController: TephraController;
	/** PR-10 (G11): keeps Obsidian's "Automatically update internal links" off while the toggle is on, and puts it back on the off path. */
	tephraLinkSetting: TephraLinkSetting;
	/** PR-10 (G11): sends every vault rename to Tephra through the on-disk queue. Inert while the toggle is off. */
	tephraRenames: TephraRenameForwarder;
	/** PR-9 (G13): the status-bar item. It exists only while the Tephra toggle is on (it follows the live connection). */
	tephraStatusBar: TephraStatusBar;
	/** PR-9 (F7): runs `tephractl daemon start`, and only when Dan clicks Start in the status bar. */
	tephraStarter: TephraStarter;
	/** The Atlas settings tab; kept so the status bar can open it on its Tephra tab. */
	private settingTab: AtlasSettingTab;
	/** PR-8 (G10): "Also linked from (Tephra)" in the Backlinks panel, or in the Atlas Links pane. */
	tephraBacklinks: TephraBacklinksSection;
	/** PR-8 (G12): Tephra's non-note edges for the unit index; in memory only. */
	tephraGraphSync: TephraGraphSync;
	/** G2: the `Sources/<name>` links, the vault `.gitignore` line and Atlas's Excluded files entries. */
	sourcesFolder: SourcesFolder;
	/** PR-5 (G3, G5): the Inbox's "Add source…" and a source header's "Remove". */
	sourceActions: SourceActions;
	/** PR-13 (G14): remote-source open, "Keep downloaded" and the calls the explorer and settings tab share. */
	remote: RemoteServices;
	/** PR-11 (G4): a source header's "Rename", and a rename Tephra announces. */
	sourceRenamer: SourceRenamer;
	sourcePromoter: SourcePromoter;
	/** PR-2: remote parent links the last trusted source list did not support; see `pruneRemoteParents`. */
	private staleRemoteParents = new Set<string>();
	/** R3-4: tells deletes Atlas or a missing source caused from the user's own. */
	sourceDeleteClassifier: SourceDeleteClassifier;
	graduation: GraduationController;
	private persistDebounced: Debouncer<[], void>;
	/** PR-1 (G5): debounced live refresh for Inside-Vault Folder sources. Plugin-wide, not per leaf, so
	 * two open Atlas leaves never mean two refreshes of the same source. */
	private folderLiveRefresh = new FolderLiveRefresh((nodeId) => this.refreshInsideFolderSource(nodeId));
	/** PR-1.S1 (T1): pairs a `delete` with a later `create` of the same name/kind as an external move
	 * (e.g. a shell `mv`), which Obsidian reports as delete+create rather than `rename`. */
	private externalMoveDetector = new ExternalMoveDetector();
	/** PR-1.S1 (Q1/G1/F6): device-local storage for the embedded MCP server's port and bearer
	 * token — never synced, same pattern as `apiHeadersStore`/`folderSourcePathStore`. */
	mcpTokenStore: McpTokenStore;
	/** PR-1.S1 (F5): only ever constructed on desktop — `null` on mobile, where there is no
	 * listener, port or token work at all. */
	mcpServer: McpServer | null = null;
	/** PR-1 (render log): plugin-wide, so two open Atlas leaves share one log. Backed by
	 * `<plugin dir>/render-log.json` — never `data.json`. */
	renderLog: RenderLog;

	async onload() {
		const loaded = (await this.loadData()) as AtlasData | null;
		const upgrade = await this.upgradeToHierarchies(loaded);
		const data = upgrade.data;
		this.hierarchiesVersion = upgrade.version;
		this.loadFromData(data);
		this.seedPromotedRoots(); // R5: before the index, the resolver and the Inbox read them
		this.renderLog = new RenderLog(this.app.vault.adapter, `${this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`}/${RENDER_LOG_FILE}`);
		await this.renderLog.load();

		this.persistDebounced = debounce(() => void this.persistNow(), 500, true);

		this.unitIndex = new UnitIndex(
			this.app,
			this.settings,
			this.manualPromotions,
			this.dismissedByView,
			this.dismissedGlobal,
			this.addedItems,
			this.hiddenModuleItems
		);
		this.viewsManager = new ViewsManager(
			this.app,
			data?.views ?? [],
			data?.activeViewId ?? "",
			() => this.persistDebounced()
		);
		// PR-4 (T1): keeps `UnitIndex` in sync with every Folder source's currently-managed refs, so
		// those children resolve as real units (G3) instead of the generic missing-ref fallback. Runs
		// once now for whatever's already in `data.json` from a prior session, then again on every
		// `ViewsManager` change (refresh, save, rename-rewrite) — not gated on either refresh toggle,
		// since already-placed managed children need to resolve on load even if neither is on.
		const syncFolderSourceUnits = () => this.unitIndex.setFolderSourceRefs(this.viewsManager.getFolderSourceManagedRefs());
		this.viewsManager.onChange(syncFolderSourceUnits);
		syncFolderSourceUnits();
		this.statusesManager = new StatusesManager(
			data?.statusSets ?? [],
			data?.colorPalette ?? [...DEFAULT_COLOR_PALETTE],
			() => this.persistDebounced()
		);
		// A structural conversion is saved at once, not through the 500 ms debounce, so a quick reload
		// cannot lose it (the backup is already in place at this point).
		if (upgrade.migrated) await this.flushSave();
		this.graduation = new GraduationController({
			vault: this.app.vault,
			fileManager: this.app.fileManager,
			scheduler: { setTimeout: (cb, ms) => window.setTimeout(cb, ms), clearTimeout: (handle) => window.clearTimeout(handle as number) },
			getPoolFolder: () => this.settings.poolFolder,
			getExcludedFolders: () => this.settings.excludedFolders,
			skipsSources: () => skipsSourcesFolder(this.settings, Platform.isMobile),
			notify: (message, durationMs) => void new Notice(message, durationMs),
			afterMove: () => void noticeIfLinksNotUpdated(this.app, undefined, () => this.tephraActive()),
			// R3-6: with the toggle on, a pool rename waits for Tephra's acknowledgement, not Obsidian's link rewrite.
			tephraAcks: {
				isActive: () => this.tephraActive(),
				whenAcknowledged: (oldPath, newPath, cb) => this.tephraRenames.whenAcknowledged(oldPath, newPath, cb),
			},
			onHiddenMove: (oldPath, newPath) => this.handleHiddenMove(oldPath, newPath),
			openDialog: (options) => openNameDialog(this.app, options),
		});
		this.apiHeadersStore = new ApiHeadersStore(this.app);
		this.folderSourcePathStore = new FolderSourcePathStore(this.app);
		this.outsideFolderWatchers = new FolderSourceOutsideWatchers({
			isResolved: (path) => resolveOutsidePath(path),
			onRescan: (nodeId) => this.refreshOutsideFolderSource(nodeId),
		});
		// Rebuilt on every views change: a new or re-pointed source, and a view switch, all reach here through `onChange`.
		this.viewsManager.onChange(() => this.syncOutsideFolderWatchers());
		this.syncOutsideFolderWatchers();
		this.apiSourceController = new ApiSourceController();
		this.csvSourceController = new CsvSourceController();
		this.markdownTableSourceController = new MarkdownTableSourceController();
		this.settingTab = new AtlasSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.linkSuggest = new AtlasLinkSuggest(this);
		this.registerEditorSuggest(this.linkSuggest);

		this.freeBlockTextCache = new FreeBlockTextCache(this);
		this.freeBlockTextCache.register();
		registerBlockLinkDisplayPostProcessor(this);
		this.registerEditorExtension([freeBlockLivePreviewPlugin(this, this.freeBlockTextCache)]);
		// G9: with `tephraEnabled` off both of these return at once; they render only in fallback mode.
		this.sourceLinks = new SourceLinkController(
			this.app,
			// Mobile behaves as with the toggle off, whatever a synced data.json says.
			() => ({ tephraEnabled: this.settings.tephraEnabled && !Platform.isMobile, tephraLinkFallback: this.settings.tephraLinkFallback }),
			() => this.app.workspace.updateOptions() // re-runs editor extensions so live preview picks up the new mode
		);
		this.sourceDeleteClassifier = new SourceDeleteClassifier({
			getLinkTargets: () => this.settings.tephraLinks,
			targetExists: existsOnDisk,
			getPromotedRoots: () => getPromotedRoots(),
		});
		this.sourcesFolder = new SourcesFolder({
			fs: nodeSourcesFs,
			getVaultPath: () => this.getVaultBasePath() || null,
			isMobile: () => Platform.isMobile,
			records: {
				getLinks: () => this.settings.tephraLinks,
				setLinks: (next) => {
					this.settings.tephraLinks = next;
				},
				getExcludes: () => this.settings.tephraExcludes,
				setExcludes: (next) => {
					this.settings.tephraExcludes = next;
				},
				save: () => this.flushSave(),
			},
			excludeConfig: () => vaultExcludeConfig(this.app.vault as unknown as Parameters<typeof vaultExcludeConfig>[0]),
			showsInSearch: (name) => showsInSearch(this.settings, name),
			classifier: this.sourceDeleteClassifier,
			notify: (message) => void new Notice(message, 10_000),
			onExcludesChanged: () => refreshExcludedFilesPane(this.app),
		});
		this.sourceActions = new SourceActions({
			app: this.app,
			getConnection: () => this.tephraConnection,
			pickFolder,
			getVaultPath: () => this.getVaultBasePath() || null,
			fs: nodeSourcesFs,
			realpath: realPath,
			sourcesFolder: this.sourcesFolder,
			confirm: (message, confirmLabel, onConfirm) => new ConfirmModal(this.app, message, confirmLabel, onConfirm).open(),
			notify: (message) => void new Notice(message, 10_000),
			linkSources: (sources) => this.linkSourcesOf(sources),
			onSourceRemoved: (name) => this.forgetInboxSource(name),
		});
		this.remote = new RemoteServices({
			getConnection: () => this.tephraConnection,
			dataDir: () => resolveTephraDataDir(process.env, os.homedir()),
			noCloneSlot: (name) => {
				const snapshot = this.tephraConnection?.getSnapshot();
				const sources = snapshot !== undefined && snapshot.sources.length > 0 ? snapshot.sources : (this.tephraConnection?.getLastSources() ?? []);
				return sources.find((source) => source.name === name)?.remote?.noCloneSlot === true;
			},
			vaultHasFile: (path) => this.app.vault.getAbstractFileByPath(path) instanceof TFile,
			ensureLinks: async () => {
				const snapshot = this.tephraConnection?.getSnapshot();
				if (snapshot?.state === "online") await this.sourcesFolder.sync(this.linkSourcesOf(snapshot.sources));
			},
			openVaultFile: async (path, newTab) => {
				const file = this.app.vault.getAbstractFileByPath(path);
				if (!(file instanceof TFile)) return false;
				await openSourceFile(this.app, file, newTab);
				return true;
			},
			openUrl: (url) => void window.open(url, "_blank"),
			notify: (message, sticky) => {
				const notice = new Notice(message, sticky ? 0 : 10_000);
				return () => notice.hide();
			},
			confirm: (message, confirmLabel) => askConfirm(this.app, message, confirmLabel),
			sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
			refresh: () => {
				this.tephraConnection?.requestCheck();
				for (const leaf of this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE)) {
					if (leaf.view instanceof AtlasExplorerView) leaf.view.refreshForTephra();
				}
			},
		});
		this.sourceRenamer = new SourceRenamer({
			app: this.app,
			getConnection: () => this.tephraConnection,
			getVaultPath: () => this.getVaultBasePath() || null,
			fs: nodeSourcesFs,
			swapSource: (oldName, newName, sourceRoot) => this.sourcesFolder.swapSource(oldName, newName, sourceRoot),
			remap: (oldName, newName) => this.remapSourcePaths(oldName, newName),
			prepareTabs: (oldName, newName) => captureRenameTabs(this.renameTabsDeps(), oldName, newName),
			afterRename: (oldName, newName) => {
				for (const leaf of this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE)) {
					const view = leaf.view;
					if (view instanceof AtlasExplorerView) view.renameSourceSection(oldName, newName);
				}
			},
			notify: (message) => void new Notice(message, 10_000),
		});
		this.sourcePromoter = new SourcePromoter({
			getConnection: () => this.tephraConnection,
			getVaultPath: () => this.getVaultBasePath() || null,
			confirm: (message, confirmLabel) => askConfirm(this.app, message, confirmLabel),
			app: this.app,
			fs: nodeSourcesFs,
			getRemoteParents: () => this.getRemoteParents(),
			setRemoteParents: (next) => this.setRemoteParents(next),
			notify: (message) => void new Notice(message, 10_000),
			onSourceReturned: (name) => this.forgetInboxSource(name),
		});
		// G16/R3-3: the toggle's off path unlinks what Atlas linked and removes the entries Atlas excluded. Never
		// run on unload (E8): only `TephraController.setEnabled(false)` reaches the registry.
		this.register(registerTephraTeardown({ name: "Sources folder links", run: () => this.sourcesFolder.teardown() }));
		const tephraOn = () => this.tephraActive();
		this.tephraLinkSetting = new TephraLinkSetting({
			getConfig: (key) => (this.app.vault as unknown as { getConfig(key: string): unknown }).getConfig(key),
			getStoredConfig: (key) => readStoredVaultConfig(this.app.vault, key),
			setConfig: (key, value) => (this.app.vault as unknown as { setConfig(key: string, value: unknown): void }).setConfig(key, value),
			getSaved: () => normalizeSavedLinkSetting(this.settings.tephraSavedLinkSetting),
			setSaved: (saved) => {
				this.settings.tephraSavedLinkSetting = saved;
			},
			save: () => this.flushSave(),
			isActive: tephraOn,
			isMobile: () => Platform.isMobile,
			onError: (message, error) => {
				console.error("[Atlas]", message, error);
				new Notice(message, 10_000);
			},
		});
		// Restored on the toggle's off path only; never on unload (E8).
		this.register(registerTephraTeardown({ name: "Obsidian link-update setting", run: () => this.tephraLinkSetting.restore() }));
		this.tephraRenames = new TephraRenameForwarder({
			queue: new TephraRenameQueue({
				storage: nodeQueueStorage,
				path: this.tephraRenameQueuePath(),
				now: () => Date.now(),
				onCorrupt: ({ asidePath, reason }) => {
					console.error(`[Atlas] The Tephra rename queue was ${reason}; ${asidePath ? `kept aside as ${asidePath}` : "it could not be moved aside"}.`);
					new Notice(`Atlas: the saved list of renames waiting for Tephra was damaged (${reason}). It was ${asidePath ? "kept aside" : "left in place"} and a new one started. Links for renames made while Tephra was off may need a fix.`, 15_000);
				},
				onWriteError: reportQueueWriteErrorOnce({
					log: (error) => console.error("[Atlas] couldn't write the Tephra rename queue", error),
					notify: (message) => void new Notice(message, 15_000),
				}),
			}),
			scheduler: { setTimeout: (cb, ms) => window.setTimeout(cb, ms), clearTimeout: (handle) => window.clearTimeout(handle as number) },
			now: () => Date.now(),
			isActive: tephraOn,
			getConnection: () => this.tephraConnection,
			getVaultRoot: () => this.getVaultBasePath() || null,
			notify: (message) => void new Notice(message, 10_000),
			log: (message, detail) => console.warn(message, detail ?? ""),
		});
		this.tephraBacklinks = new TephraBacklinksSection({
			app: this.app,
			isEnabled: tephraOn,
			getConnection: () => this.tephraConnection,
			includeCrossSourceNotes: () => this.sourceLinks.getMode() === "fallback",
			open: (path, line, newTab) => void openBacklinkRow(this.app, path, line, newTab),
		});
		this.tephraGraphSync = new TephraGraphSync({
			setEdges: (edges) => this.unitIndex.setTephraEdges(edges),
			clearEdges: () => this.unitIndex.clearTephraEdges(),
			afterRefresh: (promotionsChanged) => {
				this.tephraBacklinks.refresh(true);
				if (promotionsChanged) this.refreshExplorerViews();
			},
		});
		this.tephraStarter = new TephraStarter({ check: () => this.tephraConnection?.check() ?? Promise.resolve() });
		this.tephraStatusBar = new TephraStatusBar({
			addItem: () => this.addStatusBarItem(),
			openSettings: () => this.openTephraSettings(),
			start: () => void this.tephraStarter.start(), // F7: a click on Start is the only caller
		});
		this.tephraController = new TephraController({
			getEnabled: () => this.settings.tephraEnabled,
			setEnabled: (enabled) => {
				this.settings.tephraEnabled = enabled;
			},
			save: () => this.flushSave(),
			isMobile: () => Platform.isMobile,
			// E13: refuse before anything is saved, connected or changed, and say which path is in the way.
			beforeEnable: async () => {
				const verdict = await this.sourcesFolder.checkCanEnable();
				if (!verdict.ok) {
					new Notice(`Atlas: Tephra is not turned on. "${verdict.path}" in your vault is in the way: ${verdict.reason}. Move or rename it, then try again.`, 12_000);
				}
				return verdict.ok;
			},
			createConnection: () => {
				const url = resolveTephraRpcUrl(this.settings.tephraUrl);
				if (typeof this.settings.tephraUrl === "string" && this.settings.tephraUrl.trim() !== "" && url === TEPHRA_RPC_URL) {
					console.warn("[Atlas] Using Tephra's default address: `tephraUrl` in data.json is not a loopback http address (http://127.0.0.1:<port>, localhost or [::1]).");
				}
				const connection = new TephraConnection(new TephraClient({ request: obsidianTephraRequest, openSocket: openNodeWebSocket, url }));
				// Every finished check, changed or not (a `.gitignore` edit changes nothing in `source.list`): offline
				// creates nothing and the next online check tries again.
				connection.onCheck((snapshot) => {
					if (snapshot.state === "online") void this.sourcesFolder.sync(this.linkSourcesOf(snapshot.sources));
					// Atlas-28 (G4): a source Tephra no longer lists loses its fold key, but only on a real answer.
					this.pruneInboxSources(snapshot);
					this.pruneRemoteParents(snapshot);
				});
				// PR-12 (G6): the promoted roots come from every source list Atlas reads, before anything draws from them
				// (registered ahead of the explorer refresh below), so a promote made by anyone, `tephractl` included, lands.
				bindPromotedRoots(connection, {
					getVaultPath: () => this.getVaultBasePath() || null,
					getRemoteParents: () => this.getRemoteParents(),
					onChanged: (roots) => this.onPromotedRootsChanged(roots),
				});
				// PR-11 (E6): a rename made with `tephractl` runs the same remap and swap as Atlas's own.
				connection.onSourceRenamed((oldName, newName) => this.sourceRenamer.onRenamed(oldName, newName));
				// PR-4 (G1/E5): sections appear, go, turn "(missing)" or come back with the source list.
				refreshExplorersOnTephraChange(connection, () => this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE).map((leaf) => leaf.view));
				this.tephraGraphSync.bind(connection); // PR-8: edges on first online and per `graph:changed` burst
				// PR-9 (G13): the status bar follows this connection; Tephra answering by itself ends "starting", and a
				// drop empties the Backlinks section (it re-fills when graph sync sees Tephra online again).
				this.tephraStatusBar.attach(connection, this.tephraStarter);
				connection.onOnlineChange((online) => {
					if (online) this.tephraStarter.cancel();
					else this.tephraBacklinks.refresh(true);
				});
				// PR-10 (G11): every finished check that finds Tephra online sends what is queued, oldest first. Not only a
				// change to online: a send that failed while Tephra stayed up (a timeout) is tried again at the next check.
				connection.onCheck((snapshot) => {
					if (snapshot.state === "online") this.tephraRenames.kick();
				});
				return connection;
			},
			reportTeardownFailures: (failures) => {
				for (const failure of failures) console.error(`[Atlas] Tephra clean-up step "${failure.name}" failed`, failure.error);
				new Notice(`Atlas: ${failures.length} Tephra clean-up step(s) failed (${failures.map((f) => f.name).join(", ")}). See the developer console.`);
			},
			afterChange: (enabled) => this.onTephraToggled(enabled),
		});
		registerSourceLinkFallbackPostProcessor(this);
		registerBrokenSourceLinkHover(this); // E3: hover text for a broken or ambiguous `@source:` link
		// Installed now, not only at layout-ready, so the startup link-resolution pass already sees the
		// hook; `sync()` runs again at layout-ready to add the leaf-level guard once a leaf exists.
		this.sourceLinks.sync();
		this.registerEditorExtension([sourceLinkLivePreviewPlugin(this)]);
		// G16: builds the connection only when the saved toggle is on and this isn't mobile.
		if (skipsSourcesFolder(this.settings, Platform.isMobile)) this.sourcesFolder.start();
		this.tephraController.startIfEnabled();
		// PR-10 (G11): a toggle that is on at load reads the queue, and puts Obsidian's link updating back off if Dan turned it on.
		if (this.tephraActive()) {
			this.tephraRenames.load();
			void this.tephraLinkSetting.ensureOff();
		}
		// G2/E6/G13: Obsidian regaining focus asks Tephra for a fresh source list (and so a `Sources/` sync and the
		// status bar's answer). That listener belongs to the connection (`TephraConnection.start()` adds it, `stop()`
		// removes it), so with the toggle off there is no focus handler at all. The connection's own `graph:changed` push channel (`openNodeWebSocket`) lands on the same check. E6 is met in
		// two bounds: a push is followed within 5 s (about a second in practice); Tephra (dev b04c1cf) sends no
		// push for `source.register` / `source.unregister`, so those are seen at the next 10 s check (within 12 s)
		// or on focus (within 2 s). The 5 s bound for those two needs a Tephra change, tracked on the Tephra side.

		// PR-2 (T12): must run before registerView() below registers the view factory, so the
		// G13 indicator and the "Sort children…" menu item resolve a real icon the very first
		// time any view renders — see ATLAS_SORT_AZ_ICON_ID's doc comment in sort.ts.
		registerSortIcons();

		this.registerView(ATLAS_VIEW_TYPE, (leaf) => new AtlasExplorerView(leaf, this));
		// PR-8 (G10): the fallback pane for "Also linked from (Tephra)"; empty while the toggle is off.
		this.registerView(ATLAS_LINKS_VIEW_TYPE, (leaf) => new AtlasLinksView(leaf, () => this.tephraBacklinks.refresh(true)));
		this.addCommand({
			id: "open-links-pane",
			name: "Open Links pane",
			checkCallback: (checking) => {
				if (!this.settings.tephraEnabled || Platform.isMobile) return false;
				if (!checking) void this.activateLinksPane();
				return true;
			},
		});
		this.registerEvent(this.app.workspace.on("file-open", () => this.tephraBacklinks.refresh()));
		this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.tephraBacklinks.refresh()));
		this.registerEvent(this.app.workspace.on("layout-change", () => this.tephraBacklinks.refresh())); // a Backlinks panel opened

		this.app.workspace.onLayoutReady(() => {
			this.unitIndex.rebuild();
			void this.freeBlockTextCache.populateAll();
			// Deferred until layout is ready so the native `[[` suggester is already registered —
			// see docs/decisions.md for why this reorder is needed and how it degrades safely.
			applySuggesterPrecedence(this.app, this.linkSuggest);
			this.sourceLinks.sync(); // G9: after layout, so the workspace and a leaf exist to patch
			if (this.settings.replaceNativeExplorerOnStartup) {
				void this.activateExplorerView();
			}
		});

		this.registerEvent(this.app.vault.on("create", (file) => this.onVaultCreateEvent(file)));
		this.registerEvent(this.app.vault.on("delete", (file) => this.onVaultDeleteEvent(file)));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.onVaultRenameEvent(file, oldPath)));
		this.registerEvent(this.app.vault.on("modify", (file) => this.onVaultModifyEvent(file)));
		this.registerEvent(
			this.app.metadataCache.on("resolved", () => {
				this.viewsManager.onMetadataResolved();
				this.unitIndex.onMetadataResolved();
				this.graduation.handleResolved();
			})
		);

		registerAddBlockCommand(this);
		registerF10Commands(this);
		// PR-13 (G14): the Quick Switcher style entry for files of GitHub and Drive sources, including ones not downloaded.
		// Available only with the Tephra toggle on and a remote source listed (G16: with it off the command does not exist).
		this.addCommand({
			id: "open-remote-file",
			name: "Open remote file…",
			checkCallback: (checking) => {
				const kinds = this.remoteSourceKinds();
				if (kinds.size === 0) return false;
				if (!checking) new RemoteSwitcherModal(this.app, { caller: this.remote.caller, remoteKinds: () => this.remoteSourceKinds(), open: (target) => void this.remote.opener.open(target, false) }).open();
				return true;
			},
		});

		// PR-1.S1 (F5): the MCP server (its listener, port and token work) is constructed only on
		// desktop — `mcpServer` stays `null` on mobile, so nothing in this block ever runs there.
		void this.initMcpServer();

		if (__ATLAS_TEST__) this.register(registerTestHarness(this));
	}

	/** PR-1.S1 (F5/G1/R4): constructs the device-local token store and, on desktop only, the MCP
	 * server itself, then auto-starts it when `mcpServerEnabled` is on — the single place this
	 * gating runs, so a test can drive exactly this method instead of re-implementing the
	 * `if (!Platform.isMobile) {...}` check inline (and so it actually proves what `onload` does). */
	private async initMcpServer(): Promise<void> {
		this.mcpTokenStore = new McpTokenStore(this.app);
		if (Platform.isMobile) return; // F5: no listener, port or token work at all on mobile
		this.mcpServer = this.createMcpServer();
		if (shouldAutoStartMcpServer(this.settings.mcpServerEnabled, Platform.isMobile)) {
			await this.mcpServer.start();
		}
	}

	/** PR-1.S1 (G8): builds the server with the one tool this PR ships — `atlas_status`. Later PRs
	 * (PR-2.F1/PR-3.F1) register their own tools on this same map, not a new server instance. */
	private createMcpServer(): McpServer {
		const tools = new Map<string, McpTool>();
		tools.set(
			"atlas_status",
			createAtlasStatusTool({
				getVaultName: () => this.app.vault.getName(),
				getVaultPath: () => this.getVaultBasePath(),
				getPluginVersion: () => this.manifest.version,
				getToolNames: () => Array.from(tools.keys()),
			})
		);
		// PR-2.F1 (G2/G3/G7): the read and status-write tools, registered on this same map — they
		// inherit the bearer-token check and JSON-RPC transport `atlas_status` already has for free,
		// since both go through the one `McpServer.handleRequest` path.
		const statusToolsContext = {
			getViewsManager: () => this.viewsManager,
			getStatusesManager: () => this.statusesManager,
			getVaultName: () => this.app.vault.getName(),
			getVaultPath: () => this.getVaultBasePath(),
			getFolderSourcePath: (nodeId: string) => this.folderSourcePathStore.get(nodeId),
			// PR-13 (G12): what a Disk listing reads, the same three rules and Show hidden the explorer's Disk uses.
			getDiskEnv: () => ({
				vault: this.app.vault,
				rules: {
					isHidden: (path: string) => this.isModuleItemHidden(path),
					isPromotedRoot: (path: string) => getPromotedRoots().some((root) => root.vaultPath === path),
					isExcluded: (path: string) => this.unitIndex.isExcludedPath(path),
				},
				showHidden: (viewId: string, modulePath: string) => this.isShowHiddenInModule(viewId, modulePath),
			}),
		};
		tools.set("list_views", createListViewsTool(statusToolsContext));
		tools.set("list_nodes", createListNodesTool(statusToolsContext));
		tools.set("list_status_sets", createListStatusSetsTool(statusToolsContext));
		tools.set("get_node_status", createGetNodeStatusTool(statusToolsContext));
		tools.set("set_node_status", createSetNodeStatusTool(statusToolsContext));
		// PR-3.F1 (G4/G5/G6): the five arranging tools, registered on this same map — they share
		// the status tools' own vault identity and never touch the filesystem (F2/F3).
		const arrangeToolsContext = {
			getViewsManager: () => this.viewsManager,
			getVaultName: () => this.app.vault.getName(),
			getVaultPath: () => this.getVaultBasePath(),
			getVault: () => this.app.vault,
			getUnitIndex: () => this.unitIndex,
			getMetadataCache: () => this.app.metadataCache,
			promoteUnit: (ref: UnitRef) => {
				this.unitIndex.addManualPromotion(ref);
				void this.saveManualPromotions();
			},
			forgetDeviceLocalSourceState: (nodeId: string) => this.forgetDeviceLocalSourceState(nodeId),
		};
		tools.set("add_node", createAddNodeTool(arrangeToolsContext));
		tools.set("move_node", createMoveNodeTool(arrangeToolsContext));
		tools.set("remove_node", createRemoveNodeTool(arrangeToolsContext));
		tools.set("create_folder", createCreateFolderTool(arrangeToolsContext));
		tools.set("rename_folder", createRenameFolderTool(arrangeToolsContext));
		return new McpServer({
			getToken: () => this.mcpTokenStore.get().token,
			getPort: () => this.mcpTokenStore.get().port,
			tools,
			getServerInfo: () => ({ name: this.manifest.id, version: this.manifest.version }),
			notify: (message) => void new Notice(message),
			logError: (message, err) => console.error(message, err),
		});
	}

	/** The vault's absolute filesystem path (desktop only — mobile's adapter isn't a
	 * `FileSystemAdapter`, and the MCP server never runs there anyway). */
	getVaultBasePath(): string {
		const adapter = this.app.vault.adapter;
		return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : "";
	}

	/** A vault `modify` event. PR-1 (G5): deliberately never queues a folder refresh — a child's content
	 * edit changes no row, so only create, delete and rename reach `scheduleInsideFolderRefresh`. */
	onVaultModifyEvent(file: TAbstractFile): void {
		this.graduation.handleModify();
		// G21: a saved `.csv` file re-triggers every CSV-sourced node pointed at it, same as the
		// view-load/every-N-minutes triggers already do for API sources. PR-8: a saved `.md` file
		// does the same for every Markdown-Table-sourced node pointed at it.
		this.notifyCsvOrMarkdownTableFileChanged(file.path);
	}

	/** PR-7 (R4 fix)/PR-8: shared by `onVaultModifyEvent` and `onVaultDeleteEvent` — re-triggers every
	 * CSV-/Markdown-Table-sourced node pointed at `path` in every open explorer view. Gated by
	 * extension before walking any view tree at all — every other vault event (images, canvases, an
	 * ordinary note with no table, anything non-`.csv`/`.md`) used to pay that walk for nothing.
	 * `notifyCsvFileModified` can only ever match a `.csv` source; `notifyMarkdownTableFileModified`
	 * can only ever match a `.md` one — neither source type is ever configured with any other
	 * extension. A deleted file's own controller sees it the same way a dead API URL would (its
	 * `getAbstractFileByPath` lookup simply fails), so reusing this on delete needs no separate
	 * "missing" handling — it's the same refresh path, just triggered one event earlier than the next
	 * view-load/timer/manual refresh would have caught it (PR-7 R6). */
	private notifyCsvOrMarkdownTableFileChanged(path: string): void {
		const isCsv = path.endsWith(".csv");
		const isMd = path.endsWith(".md");
		if (!isCsv && !isMd) return;
		for (const leaf of this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE)) {
			if (leaf.view instanceof AtlasExplorerView) {
				if (isCsv) leaf.view.notifyCsvFileModified(path);
				if (isMd) leaf.view.notifyMarkdownTableFileModified(path);
			}
		}
	}

	/** PR-1 (G5): a vault `create` event — the index picks the new file up, and any Inside-Vault Folder
	 * source it is a direct child of refreshes live. PR-1.S1 (T1): also checks whether this pairs with
	 * a recent `delete` of the same name and kind at a different path — an external move Obsidian
	 * reports as delete+create instead of `rename` — and if so, replays the same reconciliation
	 * `onVaultRenameEvent` runs for an in-app rename. */
	onVaultCreateEvent(file: TAbstractFile): void {
		this.unitIndex.onVaultCreate(file);
		this.scheduleInsideFolderRefresh([file.path]);
		// R3-4: a file Obsidian finds under a linked source is never one half of an external move.
		if (isInSourcesFolder(file.path) && skipsSourcesFolder(this.settings, Platform.isMobile)) return;
		const oldPath = this.externalMoveDetector.matchCreate(file);
		if (oldPath !== null) this.onVaultRenameEvent(file, oldPath);
	}

	/** PR-1 (G5): a vault `delete` event. The live refresh is queued after the view's own delete handling,
	 * so the placeholder/mode reconciliation has already run by the time the folder re-reads. */
	onVaultDeleteEvent(file: TAbstractFile): void {
		// R3-4: a delete Atlas caused (it unlinked a folder or excluded a path), or one that a missing source
		// caused (its folder is gone or its drive is out), is not the user deleting a note. Nothing that tracks
		// the file may react: no promotion loss, no graduation, no placeholder `noteRef` clearing, no external
		// move pairing. View nodes keep their refs and show the greyed missing row; they resolve again when the
		// files return. An Inside-Vault Folder source still refreshes. A real delete under a linked source
		// (`classify` answers "real") goes on below like any other. Not gated on the toggle: Obsidian reports the
		// deletes of a toggle-off unlink after the setting has already gone off, and they must still be expected.
		if (isInSourcesFolder(file.path) && this.sourceDeleteClassifier.classify(file.path) !== "real") {
			this.scheduleInsideFolderRefresh([file.path]);
			return;
		}
		this.unitIndex.onVaultDelete(file.path);
		if (this.unitIndex.pruneHiddenModuleItems(file.path)) this.persistDebounced(); // PR-2: no orphaned hidden entries
		this.graduation.handleDelete(file);
		// G27: clears any placeholder row's noteRef pointing at the deleted file — additive
		// alongside the two existing calls above, which this leaves untouched.
		this.viewsManager.onVaultDelete(file.path);
		this.scheduleInsideFolderRefresh([file.path]);
		// PR-7 (R6 fix): deleting a CSV/Markdown Table source's own backing file used to leave its red
		// "missing" dot showing only at the next view-load, timer tick or manual refresh. Same trigger
		// `onVaultModifyEvent` already uses for a save — see its own doc comment for why this needs no
		// separate "missing" handling.
		this.notifyCsvOrMarkdownTableFileChanged(file.path);
		this.externalMoveDetector.onDelete(file);
	}

	/** PR-1 (G5): a vault `rename` event. The live refresh is queued only after `viewsManager.onVaultRename`
	 * has run (rewrites refs, detaches a move-out) — it's a debounced timer, so it can never fire inline. */
	onVaultRenameEvent(file: TAbstractFile, oldPath: string): void {
		// PR-10 (G11): first, so the rename is on disk in the queue before anything below can throw. Inert with the toggle off.
		this.tephraRenames?.record(oldPath, file.path, file instanceof TFolder);
		this.rewriteNoAutoPromoteOnRename(oldPath, file.path); // before onVaultRename: its folder branch rebuilds the index
		const promotionsChanged = this.unitIndex.onVaultRename(file, oldPath);
		this.viewsManager.onVaultRename(oldPath, file.path); // saves itself if anything changed
		this.scheduleInsideFolderRefresh([oldPath, file.path]);
		if (this.onModuleFolderRename(oldPath, file.path)) this.persistDebounced();
		// Pop-out panes keep folds of their own (fold-state.ts), saved with the layout; their paths follow the rename too.
		if (renameWindowFoldPaths(oldPath, file.path)) this.app.workspace.requestSaveLayout();
		if (promotionsChanged) this.persistDebounced();
		this.graduation.handleRename(file, oldPath); // last: only records the file and schedules the move for a later tick
	}

	/** PR-1 (G5): queues a live refresh for every Inside-Vault Folder source in the active view whose
	 * folder is the direct parent of one of `paths` — exact, case-sensitive match. A child's content
	 * edit never reaches here (only create/delete/rename do), and a grandchild's events never match. */
	private scheduleInsideFolderRefresh(paths: string[]): void {
		const parents = new Set(paths.map(parentFolderPath));
		const view = this.viewsManager.getActiveView();
		for (const nodeId of this.viewsManager.getInsideFolderSourceNodeIds(view.id, parents)) {
			this.folderLiveRefresh.schedule(nodeId);
		}
		// PR-5: a module showing Disk repaints through the same debounce, so a burst of creates is one repaint. Its key
		// carries a prefix so it can never collide with (or be taken for) a Folder source's node id.
		for (const nodeId of this.viewsManager.getDiskShownNodeIds(view.id, parents)) {
			this.folderLiveRefresh.schedule(`${DISK_REFRESH_KEY_PREFIX}${nodeId}`);
		}
	}

	/** PR-1 (G5): the debounced refresh itself — always the active view, same as every other source trigger. */
	private refreshInsideFolderSource(nodeId: string): void {
		if (nodeId.startsWith(DISK_REFRESH_KEY_PREFIX)) {
			// A Disk hierarchy stores nothing to refresh: the rows are read from the vault at render, so a repaint is all it needs.
			withRenderCause("folder-source-refresh", () => this.viewsManager.notifyChange());
			return;
		}
		const view = this.viewsManager.getActiveView();
		withRenderCause("folder-source-refresh", () => this.viewsManager.refreshFolderSource(view.id, nodeId));
	}

	/** PR-2 (G9): keeps the watcher registry in step with the active view's Outside-Vault sources. Mobile
	 * never watches (G7: outside sources don't run on mobile, and there is no fallback). */
	private syncOutsideFolderWatchers(): void {
		const sources = new Map<string, string>();
		if (!Platform.isMobile) {
			const view = this.viewsManager.getActiveView();
			for (const nodeId of this.viewsManager.getOutsideFolderSourceNodeIds(view.id)) {
				sources.set(nodeId, this.folderSourcePathStore.get(nodeId));
			}
		}
		this.outsideFolderWatchers.sync(sources);
	}

	/** PR-2 (G6): a watcher event's rescan for one source — the same refresh window focus runs, for one node. */
	private refreshOutsideFolderSource(nodeId: string): void {
		const view = this.viewsManager.getActiveView();
		withRenderCause("folder-source-refresh", () => this.viewsManager.refreshFolderSource(view.id, nodeId, this.folderSourcePathStore.get(nodeId)));
	}

	onunload() {
		this.folderLiveRefresh.cancelAll(); // PR-1 (G5): nothing fires after the plugin is gone
		this.externalMoveDetector?.cancelAll(); // PR-1.S1 (T1): same — no stray pairing after unload
		void this.mcpServer?.stop(); // PR-1.S1 (G1): stops the listener; any in-flight response still completes
		this.outsideFolderWatchers?.closeAll(); // PR-2 (G9): every watcher closes with the plugin
		this.graduation?.dispose(); // before closing the dialog, so a dismissed one doesn't revert or move anything
		closeNameDialog();
		closeRemoteAddDialog(); // PR-13: an open Add GitHub / Add Google Drive dialog goes with the plugin
		removeSuggesterPrecedence(this.app, this.linkSuggest);
		this.sourcesFolder?.dispose(); // E8: stops new syncs only; no link, `.gitignore` line or Excluded entry changes
		this.sourceRenamer?.dispose(); // PR-11 (E8): a rename in the middle is not rolled back or finished; the next load reconciles to Tephra's list
		this.tephraStatusBar?.hide(); // PR-9: the item goes with the plugin; nothing else changes
		this.tephraStarter?.cancel();
		this.tephraRenames?.dispose(); // PR-10 (E8): stops timers; the queue file and Obsidian's link setting stay as they are
		this.tephraController?.dispose(); // E8: stops the timer only; the teardown steps run on the toggle's off path alone
		this.tephraGraphSync?.unbind(false); // PR-8: stops following Tephra; nothing is written
		this.tephraBacklinks?.detach(); // removes the section from the Backlinks panel
		this.sourceLinks?.dispose(); // E8: removes the in-memory patch only — no files or settings change
		this.persistDebounced?.run(); // flush any pending save rather than losing up to 500ms of drags
		void this.renderLog?.dispose(); // render log: write what's pending; a rejected write is swallowed inside
		console.debug("[Atlas] unloading");
	}

	/** The Tephra toggle finished flipping (on after the save, off after the teardown). Public so a test can drive
	 * the exact code the controller runs. The unit index reads the toggle live, but only a rebuild reclassifies
	 * the vault-root folders: a `Sources/` that exists while the toggle is off (the empty one E13 accepts, or one
	 * left when a teardown unlink failed) is a module until the toggle goes on, and a leftover user `Sources/`
	 * becomes one again when it goes off. So both directions rebuild, then repaint the open explorers. */
	onTephraToggled(enabled: boolean): void {
		if (!enabled) setPromotedRoots([]); // the promotion stays registered in Tephra; Atlas just stops showing it (G16)
		if (enabled) {
			this.seedPromotedRoots(true); // Tephra may be down: the last known roots stand until it answers
			this.sourcesFolder.start();
			// PR-10 (G11): the old value is saved before Obsidian's setting is switched off. Renames made while the
			// toggle was off are not queued, and so are not sent now; ones queued before it went off still are.
			this.tephraRenames?.load();
			void this.tephraLinkSetting?.enable();
			this.tephraRenames?.kick();
		}
		else this.tephraGraphSync.unbind(); // PR-8: forgets the in-memory edges and recomputes
		this.tephraBacklinks.refresh(true); // PR-8: adds the section on, removes it (and any request in flight) off
		const before = this.sourceLinks.getMode();
		this.sourceLinks.sync();
		// A runtime switch into the Q13 fallback doesn't re-render open editors (docs/decisions.md, PR-1).
		if (this.sourceLinks.getMode() === "fallback" && before !== "fallback") {
			new Notice("Atlas: reload Obsidian for [[@source:…]] links to render.");
		}
		this.unitIndex.rebuild();
		this.refreshExplorerViews();
	}

	/** PR-8 (G10): opens the Atlas Links pane in the right sidebar, reusing one that's open. */
	async activateLinksPane(): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(ATLAS_LINKS_VIEW_TYPE)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getRightLeaf(false);
			await leaf?.setViewState({ type: ATLAS_LINKS_VIEW_TYPE, active: true });
		}
		if (leaf) await workspace.revealLeaf(leaf);
	}

	/** PR 15 fix: re-renders every open Atlas explorer leaf — used by the settings tab right after a
	 * display-only toggle (Glow, Retain icons, Retained icon color) that nothing else would trigger
	 * a re-render for. More than one leaf is possible if the view is split. */
	refreshExplorerViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE)) {
			if (leaf.view instanceof AtlasExplorerView) leaf.view.refresh();
		}
	}

	/** Opens the Atlas explorer in the left sidebar, reusing an existing leaf if one's already open. */
	async activateExplorerView(): Promise<void> {
		const { workspace } = this.app;
		let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(ATLAS_VIEW_TYPE)[0] ?? null;
		if (!leaf) {
			leaf = workspace.getLeftLeaf(false);
			await leaf?.setViewState({ type: ATLAS_VIEW_TYPE, active: true });
		}
		if (leaf) workspace.revealLeaf(leaf);
	}

	private loadFromData(data: AtlasData | null): void {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data?.settings);
		// Always a fresh, normalised array: `Object.assign` above would otherwise share DEFAULT_SETTINGS' array.
		this.settings.tephraLinks = normalizeTephraLinks(data?.settings?.tephraLinks);
		this.settings.tephraPromotedRoots = normalizeTephraPromotedRoots(data?.settings?.tephraPromotedRoots);
		this.settings.tephraRemoteParents = normalizeTephraRemoteParents(data?.settings?.tephraRemoteParents);
		this.settings.tephraExcludes = normalizeTephraExcludes(data?.settings?.tephraExcludes);
		this.settings.noAutoPromoteFolders = normalizeNoAutoPromoteFolders(data?.settings?.noAutoPromoteFolders, this.settings.poolFolder);
		// PR-1.F2: a hand-edited non-boolean value must not throw and falls back to the default (on),
		// rather than being carried through by the plain `Object.assign` above.
		this.settings.highlightOpenNote = normalizeHighlightOpenNote(this.settings.highlightOpenNote);
		// PR-1 (G1): a missing or non-boolean value (an upgrade from a data.json without the key) is off.
		this.settings.autoPromotion = normalizeAutoPromotion(this.settings.autoPromotion);
		// G15/G16: an old or hand-edited data.json: only a real `true` turns Tephra on; a non-object
		// `tephraSourceSettings` is `{}`.
		Object.assign(this.settings, normalizeTephraSettings(this.settings));
		this.manualPromotions = data?.manualPromotions ?? [];
		this.dismissedByView = data?.dismissedByView ?? {};
		this.dismissedGlobal = data?.dismissedGlobal ?? [];
		this.addedItems = data?.addedItems ?? [];
		this.hiddenModuleItems = sanitizeHiddenModuleItems(data?.hiddenModuleItems);
		this.showHiddenModuleItems = sanitizeShowHiddenModules(data?.showHiddenModuleItems);
		this.expandedModuleFolders = new Set(data?.expandedModuleFolders ?? []);
		this.expandedInboxSources = new Set(sanitizeExpandedInboxSources(data?.expandedInboxSources));
		if (!data) {
			this.settings.excludedFolders = computeDefaultExcludedFolders(this.app, this.settings.poolFolder);
		}
	}

	/** G16: the Tephra toggle. Turning it off runs the registered teardown steps first; see `TephraController`. */
	setTephraEnabled(enabled: boolean): Promise<void> {
		const settled = this.tephraController.setEnabled(enabled);
		// PR-9 (G13): off removes the status-bar item in this same tick, not after the teardown; on with a connection
		// already live (an off flip collapsed into this on) puts it back. A fresh connection attaches in `createConnection`.
		if (!enabled) {
			this.tephraStatusBar?.hide();
			closeRemoteAddDialog(); // G16: its Add button would still call Tephra through the connection it opened with
		} else {
			const connection = this.tephraConnection;
			if (connection && this.tephraStatusBar) this.tephraStatusBar.attach(connection, this.tephraStarter);
		}
		return settled;
	}

	/** PR-9 (G13): opens Atlas's settings on the Tephra tab (the status bar's online item). Uses Obsidian's own
	 * settings modal (`app.setting`, not in the public typings), and does nothing if this build doesn't have it. */
	openTephraSettings(): void {
		this.settingTab.showTab("tephra");
		const setting = (this.app as unknown as { setting?: { open?: () => void; openTabById?: (id: string) => unknown } }).setting;
		setting?.open?.();
		setting?.openTabById?.(this.manifest.id);
	}

	/** PR-2 (F3): the record of where promoted remote sources came from, in the form `computeSourceRoots` reads. */
	getRemoteParents(): RemoteParentLinks {
		return this.settings.tephraRemoteParents ?? {};
	}

	/** PR-2 (F3): replaces the record. Saved at once: a quick reload after a promote must not lose it. */
	setRemoteParents(next: RemoteParentLinks): void {
		this.settings.tephraRemoteParents = { ...next };
		void this.flushSave();
	}

	/** PR-2 (F3): drops the links of sources Tephra no longer lists (or whose parent it no longer lists), but only from
	 * an answer that can be trusted (online and past the first check), as `pruneInboxSources` does, and only once two
	 * such answers in a row agree: a check already running when Atlas's own promote returned may predate the new
	 * source, and one stale list must not cost the link. */
	private pruneRemoteParents(snapshot: { state: string; checked: boolean; sources: readonly { name: string }[] }): void {
		if (snapshot.state !== "online" || !snapshot.checked) return;
		const links = this.getRemoteParents();
		const kept = prunedRemoteParents(links, snapshot.sources.map((source) => source.name));
		const stale = new Set(kept === null ? [] : Object.keys(links).filter((name) => !(name in kept)));
		const confirmed = [...stale].filter((name) => this.staleRemoteParents.has(name));
		this.staleRemoteParents = stale;
		if (confirmed.length === 0) return;
		this.setRemoteParents(Object.fromEntries(Object.entries(links).filter(([name]) => !confirmed.includes(name))));
	}

	/** PR-12 (R5): keeps the promoted roots Tephra last listed in `settings.tephraPromotedRoots` (outside the views),
	 * so a start with Tephra down still knows them. Saved at once: a quick reload must not lose them. */
	private rememberPromotedRoots(roots: readonly PromotedRootLike[]): void {
		const next: Record<string, { vaultPath: string; absRoot?: string }> = {};
		for (const root of roots) next[root.name] = root.absRoot === undefined ? { vaultPath: root.vaultPath } : { vaultPath: root.vaultPath, absRoot: root.absRoot };
		this.settings.tephraPromotedRoots = next;
		void this.flushSave();
	}

	/** PR-12 (G6): the promoted roots changed (a promote or return, by Atlas or `tephractl`). Everything that maps a
	 * vault path to a Tephra id or back reads them, so the Backlinks section for the open file is asked again too:
	 * its id for the same file just changed (`@tephra:crates/tephrad/src/x.rs` <-> `@tephrad:src/x.rs`), and Tephra
	 * may send no `graph:changed` for it. */
	private onPromotedRootsChanged(roots: readonly PromotedRootLike[]): void {
		this.rememberPromotedRoots(roots);
		this.sourceLinks?.invalidateIndex();
		this.unitIndex?.onSourceRootsChanged();
		this.tephraBacklinks?.refresh(true);
	}

	/** PR-12 (R5): the last known promoted roots, in memory, until Tephra answers with the real ones. Only while
	 * the toggle is on (G16: off, no promoted section and no `@tephrad:` resolution). */
	private seedPromotedRoots(active: boolean = this.tephraActive()): void {
		if (!active) return;
		const saved = this.settings?.tephraPromotedRoots ?? {};
		setPromotedRoots(Object.entries(saved).map(([name, entry]) => ({ name, vaultPath: entry.vaultPath, ...(entry.absRoot === undefined ? {} : { absRoot: entry.absRoot }) })));
	}

	/** True while the Tephra toggle is on and this is desktop: mobile behaves as with the toggle off. */
	tephraActive(): boolean {
		return this.settings.tephraEnabled && !Platform.isMobile;
	}

	/** PR-10: where the Tephra rename queue lives: the plugin's own folder (`manifest.dir`, which may not be named after the id). */
	private tephraRenameQueuePath(): string {
		return resolveTephraRenameQueuePath({
			basePath: this.getVaultBasePath(),
			configDir: this.app.vault.configDir,
			manifestDir: this.manifest.dir,
			manifestId: this.manifest.id,
		});
	}

	/** PR-13: the names and kinds of the GitHub and Drive sources Tephra lists now; empty with the toggle off. */
	private remoteSourceKinds(): Map<string, RemoteKind> {
		const kinds = new Map<string, RemoteKind>();
		const snapshot = this.settings.tephraEnabled ? this.tephraConnection?.getSnapshot() : undefined;
		if (snapshot?.state !== "online") return kinds;
		for (const source of snapshot.sources) if (source.remote) kinds.set(source.name, source.remote.kind);
		return kinds;
	}

	/** PR-13: the source list as the `Sources/` link code sees it. A remote source's `path` is `github:…` or `drive:…`;
	 * it links to its cache folder once that folder exists, and has no link before that. */
	private linkSourcesOf(sources: TephraSource[]): TephraSource[] {
		return withRemoteLinkRoots(sources, resolveTephraDataDir(process.env, os.homedir()), existsOnDisk);
	}

	/** The live Tephra connection, or null while the toggle is off (or on mobile). */
	get tephraConnection(): TephraConnection | null {
		return this.tephraController?.getConnection() ?? null;
	}

	/** Hierarchies per item (PR-1): the version key `persistNow` writes. Undefined while the stored data is
	 * still in the old shape because the upgrade could not run. */
	private hierarchiesVersion: number | undefined;

	/** The one-time upgrade of stored views to hierarchies. The previous `data.json` is written to a backup
	 * file in the plugin folder first, through the vault adapter; when that write fails the upgrade does
	 * not run and the old data stays loaded (and is saved in its old shape, without the version key). It
	 * never writes to a note or any other vault file. */
	private async upgradeToHierarchies(loaded: AtlasData | null): Promise<{ data: AtlasData | null; version: number | undefined; migrated: boolean }> {
		if (!needsHierarchyMigration(loaded)) {
			// Nothing stored yet (a fresh install) starts in the new shape; stored data with the key keeps it.
			const stored = (loaded as { hierarchiesVersion?: unknown } | null)?.hierarchiesVersion;
			return { data: loaded, version: typeof stored === "number" ? stored : HIERARCHIES_VERSION, migrated: false };
		}
		const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		const backedUp = await backupDataFile(this.app.vault.adapter, dir);
		if (!backedUp) {
			new Notice("Atlas could not back up its data, so it did not upgrade it. Your data is unchanged.", 10_000);
			return { data: loaded, version: undefined, migrated: false };
		}
		try {
			const result = migrateHierarchies(loaded);
			return { data: result.data as AtlasData, version: HIERARCHIES_VERSION, migrated: result.migrated };
		} catch (err) {
			console.error("[Atlas] Upgrading to hierarchies failed; the old data stays loaded.", err);
			return { data: loaded, version: undefined, migrated: false };
		}
	}

	/** Saves right away and drops any pending debounced save: for changes that must survive an immediate reload. */
	async flushSave(): Promise<void> {
		this.persistDebounced.cancel();
		await this.persistNow();
	}

	private async persistNow(): Promise<void> {
		await this.saveData({
			settings: this.settings,
			manualPromotions: this.unitIndex.getManualPromotions(),
			views: this.viewsManager.getViews(),
			activeViewId: this.viewsManager.getActiveViewId(),
			expandedModuleFolders: Array.from(this.expandedModuleFolders),
			expandedInboxSources: Array.from(this.expandedInboxSources),
			statusSets: this.statusesManager.getStatusSets(),
			colorPalette: this.statusesManager.getColorPalette(),
			dismissedByView: this.unitIndex.getDismissedByView(),
			dismissedGlobal: this.unitIndex.getDismissedGlobal(),
			addedItems: this.unitIndex.getAddedItems(),
			hiddenModuleItems: this.unitIndex.getHiddenModuleItems(),
			showHiddenModuleItems: sanitizeShowHiddenModules(this.showHiddenModuleItems),
			hierarchiesVersion: this.hierarchiesVersion,
		} satisfies AtlasData);
	}

	/** PR-2 (G2): hides or unhides one item of a module's contents. Plugin data only; saved through the
	 * debounced persist, so a run of quick changes writes once. A hide is recorded under
	 * the module being viewed; an unhide clears the item from every module's list, so a row never reads
	 * "visible" while the item is still hidden through another module (`UnitIndex.isModuleItemHidden`). */
	setModuleItemHidden(modulePath: string, itemPath: string, hidden: boolean): void {
		const changed = hidden
			? this.unitIndex.setModuleItemHidden(modulePath, itemPath, true)
			: this.unitIndex.unhideItemEverywhere(itemPath);
		if (changed) this.persistDebounced();
	}

	/** PR-2 (G2): whether `itemPath` itself is hidden, in whichever module it was hidden from. The row menu's
	 * Hide / Unhide and the modal's vanishing rows read this, so they agree with what the inbox does with the item. */
	isModuleItemHidden(itemPath: string): boolean {
		return this.unitIndex.isItemHiddenInAnyModule(itemPath);
	}

	/** The hidden-list entry that hides `path` (itself or a folder above it), or null. Lets a module
	 * opened directly show that it is hidden as a whole, as the inbox treats it. */
	moduleHiddenBy(path: string): string | null {
		return this.unitIndex.findHiddenCover(path);
	}

	/** Whether hidden rows are shown (dimmed) in `modulePath`'s Module contents for view `viewId`. Off unless
	 * that exact view and module were switched on; an unknown view or module is simply off. */
	isShowHiddenInModule(viewId: string, modulePath: string): boolean {
		return this.showHiddenModuleItems[viewId]?.[modulePath] === true;
	}

	/** Switches Show hidden on or off for one module in one view (other views and modules are untouched).
	 * Plugin data only, saved through the debounced persist; setting the value it already has changes and
	 * saves nothing. Off is stored as an absent key, and a view left with no module is dropped. */
	setShowHiddenInModule(viewId: string, modulePath: string, show: boolean): void {
		if (this.isShowHiddenInModule(viewId, modulePath) === show) return;
		const modules = { ...(this.showHiddenModuleItems[viewId] ?? {}) };
		if (show) modules[modulePath] = true;
		else delete modules[modulePath];
		const next = { ...this.showHiddenModuleItems };
		if (Object.keys(modules).length > 0) next[viewId] = modules;
		else delete next[viewId];
		this.showHiddenModuleItems = next;
		this.persistDebounced();
	}

	/** PR 10: whether a module-internal subfolder should render expanded in a Module Contents modal.
	 * Defaults to collapsed (`false`) for any path never toggled before — matches "fully collapsed
	 * the first time a module is ever opened". */
	isModuleFolderExpanded(path: string): boolean {
		return this.expandedModuleFolders.has(path);
	}

	/** PR 10: persists a subfolder's fold state (debounced, same as drag/placement state) — no
	 * re-render side effect to worry about here, unlike the main tree's meta-folder collapse, since
	 * nothing else in the plugin reacts to this. */
	setModuleFolderExpanded(path: string, expanded: boolean): void {
		if (expanded) this.expandedModuleFolders.add(path);
		else this.expandedModuleFolders.delete(path);
		this.persistDebounced();
	}

	/** The shared fold state a new pop-out Atlas pane starts from (see `fold-state.ts`). Copies, never the live sets. */
	sharedFoldSnapshot(): { inboxSources: string[]; moduleFolders: string[] } {
		return { inboxSources: Array.from(this.expandedInboxSources), moduleFolders: Array.from(this.expandedModuleFolders) };
	}

	/** Atlas-28 (G4): whether the Inbox source row with this fold key (`notes` or a source name) is unfolded.
	 * Absent = collapsed, for a source never unfolded and for a newly added or promoted one alike. */
	isInboxSourceExpanded(key: string): boolean {
		return this.expandedInboxSources.has(key);
	}

	/** Atlas-28 (G4): persists a source row's fold state through the debounced save, so a run of quick clicks writes
	 * once. Nothing is written when the state already is what was asked for. */
	setInboxSourceExpanded(key: string, expanded: boolean): void {
		if (this.expandedInboxSources.has(key) === expanded) return;
		if (expanded) this.expandedInboxSources.add(key);
		else this.expandedInboxSources.delete(key);
		this.persistDebounced();
	}

	/** Atlas-28 (G4): drops a removed source's fold key (Remove, Return to parent). */
	forgetInboxSource(key: string): void {
		if (this.expandedInboxSources.delete(key)) this.persistDebounced();
	}

	/** Atlas-28 (G4): drops the fold keys of sources Tephra no longer lists, but only from an answer that can be
	 * trusted: online and past the first check. See `pruneExpandedInboxSources`. */
	pruneInboxSources(snapshot: { state: string; checked: boolean; sources: readonly { name: string }[] }): void {
		const kept = pruneExpandedInboxSources(
			Array.from(this.expandedInboxSources),
			snapshot.sources.map((source) => source.name),
			{ online: snapshot.state === "online", checked: snapshot.checked }
		);
		if (kept === null) return;
		this.expandedInboxSources = new Set(kept);
		this.persistDebounced();
	}

	/** PR 10 review follow-up: rewrites (exact match or `oldPath/...` prefix, same rule
	 * `rewriteRefPath` applies to `UnitRef`s elsewhere) any tracked fold-state path affected by a
	 * vault rename, so a renamed subfolder keeps its remembered state instead of silently losing it
	 * at the new path while the old path leaks forever in `data.json`. Returns whether anything
	 * changed, so the caller only persists when needed. */
	private onModuleFolderRename(oldPath: string, newPath: string): boolean {
		let changed = false;
		for (const path of Array.from(this.expandedModuleFolders)) {
			let rewritten: string | null = null;
			if (path === oldPath) rewritten = newPath;
			else if (path.startsWith(`${oldPath}/`)) rewritten = `${newPath}${path.slice(oldPath.length)}`;
			if (rewritten !== null) {
				this.expandedModuleFolders.delete(path);
				this.expandedModuleFolders.add(rewritten);
				changed = true;
			}
		}
		return changed;
	}

	/** Obsidian sends no rename event for a file it has hidden, so this replays the placement hooks. */
	handleHiddenMove(oldPath: string, newPath: string): void {
		this.rewriteNoAutoPromoteOnRename(oldPath, newPath); // same order as onVaultRenameEvent: save before anything else
		const manualChanged = this.unitIndex.rewriteManualPromotions(oldPath, newPath);
		const dismissedChanged = this.unitIndex.rewriteDismissedAndAddedPaths(oldPath, newPath);
		if (manualChanged || dismissedChanged) this.persistDebounced();
		this.viewsManager.onVaultRename(oldPath, newPath);
	}

	/**
	 * PR-11 (G4, R3-4): Tephra has renamed a source, so everything Atlas keys by a vault path under `Sources/<old>`
	 * moves to `Sources/<new>`. Same order as `handleHiddenMove`: `noAutoPromoteFolders` saved first, then manual
	 * promotions and dismissed/added paths, then the views (every view saved once). Per-source settings and fold
	 * state follow in the same save. Reads no file and builds no index of the source (F1).
	 *
	 * The result is flushed to `data.json` before it returns (AGENTS.md: structural conversions don't wait on the 500 ms
	 * debounce). Tephra has already renamed the source and won't announce it again, so a quit between here and the
	 * debounce would leave `Sources/<old>/…` refs orphaned for good, whatever the link swap does afterwards.
	 */
	async remapSourcePaths(oldName: string, newName: string): Promise<void> {
		const oldPath = sourcePrefix(oldName);
		const newPath = sourcePrefix(newName);
		const remap = remapSourceStores(
			{
				noAutoPromoteFolders: this.settings.noAutoPromoteFolders,
				expandedModuleFolders: Array.from(this.expandedModuleFolders),
				expandedInboxSources: Array.from(this.expandedInboxSources),
				sourceSettings: this.settings.tephraSourceSettings,
				excludes: {},
			},
			oldName,
			newName
		);
		if (remap.noAutoPromoteFolders) this.settings.noAutoPromoteFolders = remap.noAutoPromoteFolders;
		if (remap.sourceSettings) this.settings.tephraSourceSettings = remap.sourceSettings;
		if (remap.expandedModuleFolders) this.expandedModuleFolders = new Set(remap.expandedModuleFolders);
		if (remap.expandedInboxSources) this.expandedInboxSources = new Set(remap.expandedInboxSources);
		const manualChanged = this.unitIndex.rewriteManualPromotions(oldPath, newPath);
		const dismissedChanged = this.unitIndex.rewriteDismissedAndAddedPaths(oldPath, newPath);
		if (manualChanged || dismissedChanged) this.persistDebounced();
		this.viewsManager.remapPathPrefix(oldPath, newPath);
		// One write, after every store above has moved (settings, promotions, dismissed/added, views, fold state).
		await this.flushSave();
	}

	/** What `captureRenameTabs` needs from the live workspace and vault. */
	private renameTabsDeps(): Parameters<typeof captureRenameTabs>[0] {
		const { workspace, vault } = this.app;
		return {
			iterateLeaves: (visit) => workspace.iterateAllLeaves((leaf) => visit(leaf as unknown as RenameTabLeaf)),
			isIndexed: (path) => vault.getAbstractFileByPath(path) !== null,
			whenIndexed: (paths, timeoutMs) =>
				new Promise<void>((resolve) => {
					const waiting = new Set(paths.filter((path) => vault.getAbstractFileByPath(path) === null));
					if (waiting.size === 0) return resolve();
					const done = (): void => {
						window.clearTimeout(timer);
						vault.offref(ref);
						resolve();
					};
					const ref = vault.on("create", (file) => {
						waiting.delete(file.path);
						if (waiting.size === 0) done();
					});
					const timer = window.setTimeout(done, timeoutMs);
				}),
			openLeaf: () => workspace.getLeaf("tab") as unknown as RenameTabLeaf,
		};
	}

	/** Keeps `noAutoPromoteFolders` pointing at a renamed or moved folder (E4). Assigns and saves right
	 * away, so the entry is on disk before the caller's index rebuild runs. No-op when nothing matches. */
	private rewriteNoAutoPromoteOnRename(oldPath: string, newPath: string): void {
		const rewritten = rewriteNoAutoPromoteFolders(this.settings.noAutoPromoteFolders, oldPath, newPath);
		if (!rewritten) return;
		this.settings.noAutoPromoteFolders = rewritten;
		void this.saveSettings();
	}

	/** Settings changes are deliberate, infrequent user actions — save immediately rather than
	 * through the drag-oriented debounce views/promotions use. */
	async saveSettings(): Promise<void> {
		await this.persistNow();
	}

	async saveManualPromotions(): Promise<void> {
		await this.persistNow();
	}

	/** PR-1 (G15e), shared by the explorer's own "Remove from view" and PR-3.F1's `remove_node` MCP
	 * tool: drops a node's device-local source state — its headers (`ApiHeadersStore`) and its
	 * Outside-Vault path (`FolderSourcePathStore`). Both are keyed by node id and never synced. One
	 * place, so no caller that deletes a sourced node can forget one of the two. */
	forgetDeviceLocalSourceState(nodeId: string): void {
		this.apiHeadersStore.deleteAllOf(nodeId);
		this.folderSourcePathStore.delete(nodeId);
	}

	/** F1 AC: changing the pool folder re-indexes; free blocks left behind in the old folder are
	 * flagged with a warning instead of silently disappearing or being deleted. */
	async handlePoolFolderChanged(oldPoolFolder: string, newPoolFolder: string): Promise<void> {
		const excluded = new Set(this.settings.excludedFolders);
		excluded.delete(oldPoolFolder);
		excluded.add(newPoolFolder);
		this.settings.excludedFolders = Array.from(excluded);
		await this.saveSettings();
		this.unitIndex.rebuild();

		const oldFolder = this.app.vault.getAbstractFileByPath(oldPoolFolder);
		if (oldFolder instanceof TFolder) {
			const remaining = oldFolder.children.filter((child) => child instanceof TFile && child.extension === "md");
			if (remaining.length > 0) {
				new Notice(
					`Atlas: ${remaining.length} block(s) left behind in the old pool folder "${oldPoolFolder}" — move them into "${newPoolFolder}" to keep them as free blocks.`,
					10000
				);
			}
		}
	}
}
