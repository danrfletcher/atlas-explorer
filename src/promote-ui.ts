import { Menu, Platform, TFolder } from "obsidian";
import type AtlasPlugin from "./main";
import { canMakeOwnSource, promoteMenuState, promoteRemoteFolder, type PromoteMenuState, type PromoteSurface } from "./promote-offer";
import { addMakeOwnSourceMenuItem } from "./remote-menu";
import { computeSourceRoots, type SourceRootInfo } from "./source-roots";
import { skipsSourcesFolder } from "./sources-path";

/**
 * PR-12 (G6): what the explorer's menus read about "may this folder become a source". Free functions
 * of the plugin, not methods of the view, so every menu builder (the Inbox row's, the Module Contents row's, the
 * source row's) asks the same code and none needs the view to carry it.
 */

function tephraSectionsOn(plugin: AtlasPlugin): boolean {
	const enabled = (plugin.settings as { tephraEnabled?: boolean } | undefined)?.tephraEnabled === true;
	return skipsSourcesFolder({ tephraEnabled: enabled }, Platform.isMobile);
}

/** Where each listed source sits, from the live source list; empty with the toggle off or before the first answer. */
export function sourceRootsOf(plugin: AtlasPlugin): SourceRootInfo[] {
	if (!tephraSectionsOn(plugin)) return [];
	const connection = plugin.tephraConnection;
	if (connection === undefined || connection === null) return [];
	// Offline the snapshot has no sources, but the sections stay as they were (PR-9): so does the menu, greyed out.
	const sources = connection.getSnapshot().state === "online" ? connection.getSnapshot().sources : (connection.getLastSources?.() ?? []);
	return computeSourceRoots(sources, plugin.getVaultBasePath() || null, plugin.settings.tephraRemoteParents ?? {});
}

export function tephraOnlineOf(plugin: AtlasPlugin): boolean {
	return plugin.tephraConnection?.getSnapshot().state === "online";
}

/** Whether `path` is a folder Atlas keeps out of its units (the pool, an excluded folder). */
export function isPromoteExcluded(plugin: AtlasPlugin, path: string): boolean {
	const { poolFolder, excludedFolders } = plugin.settings;
	const inside = (folder: string) => folder !== "" && (path === folder || path.startsWith(`${folder}/`));
	return inside(poolFolder) || (excludedFolders ?? []).some(inside);
}

/**
 * The one answer the menus share for "may this folder become a source": `null` when it isn't offered. The caller
 * only asks for a row that is a folder (a file, block or data-source row never reaches here).
 *
 * PR-3 (F4): a vault path must be a `TFolder` (a file, or a path that isn't in the vault, is refused), except a folder
 * inside a GitHub or Drive source (`promoteRemoteFolder`): that one is Tephra's to promote by name and needs nothing
 * on disk, so an undownloaded folder qualifies like a downloaded one. Nothing is asked of Tephra to decide this.
 */
export function promoteOffer(plugin: AtlasPlugin, path: string, surface: PromoteSurface): PromoteMenuState | null {
	if (!tephraSectionsOn(plugin)) return null;
	const roots = sourceRootsOf(plugin);
	const inVault = plugin.app.vault.getAbstractFileByPath(path);
	const remoteFolder = !inVault && promoteRemoteFolder(path, roots) !== null;
	if (!(inVault instanceof TFolder) && !remoteFolder) return null;
	const offered = canMakeOwnSource({ kind: "folder", path, surface }, { roots, isExcluded: (p) => isPromoteExcluded(plugin, p) });
	return offered ? promoteMenuState(true, tephraOnlineOf(plugin)) : null;
}

/** Adds "Make its own source" for a folder row: shown only for a folder that may be promoted, greyed out with
 * "Tephra offline" while Tephra isn't answering. Never queued. */
export function addMakeOwnSourceItem(menu: Menu, plugin: AtlasPlugin, folderPath: string, surface: PromoteSurface): void {
	const state = promoteOffer(plugin, folderPath, surface);
	if (state === null) return;
	addMakeOwnSourceMenuItem(menu, state, () => void plugin.sourcePromoter.makeOwnSource(folderPath));
}
