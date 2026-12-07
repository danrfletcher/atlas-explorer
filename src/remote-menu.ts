import type { Menu } from "obsidian";
import type { KeepDownloaded } from "./remote-keep";
import { TEPHRA_OFFLINE_TOOLTIP, attachMenuItemTooltip } from "./menu-item-tooltip";
import { offersKeepDownloaded } from "./remote-badges";
import type { RemoteEntry, RemoteKind } from "./remote-model";

export interface RemoteRowMenuContext {
	source: string;
	kind: RemoteKind;
	entry: RemoteEntry;
	/** Tephra is answering. Pinning needs it, so the item is disabled (not hidden) while it isn't. */
	online: boolean;
	unfetchable: ReadonlySet<string>;
	keep: KeepDownloaded;
}

/**
 * "Keep downloaded" for a folder or file row of a remote source (G14): checkmarked when `unit.list` says
 * `pinned: true`, and absent for a row Tephra refused as `not_fetchable` (a Google Doc, a shortcut, a symlink...)
 * or a `missing` file. Clicking it pins or unpins through Tephra; nothing else about the row changes. Returns
 * whether the item was added, so the caller knows whether a separator is needed.
 */
export function addKeepDownloadedItem(menu: Menu, ctx: RemoteRowMenuContext): boolean {
	if (!offersKeepDownloaded(ctx.entry, ctx.unfetchable)) return false;
	menu.addItem((item) => {
		item
			.setTitle("Keep downloaded")
			.setIcon("download")
			.setChecked(ctx.entry.pinned)
			.setDisabled(!ctx.online)
			.onClick(() => void ctx.keep.toggle({ id: ctx.entry.id, name: ctx.entry.name, kind: ctx.kind, pinned: ctx.entry.pinned }));
		if (!ctx.online) attachMenuItemTooltip(menu, item, TEPHRA_OFFLINE_TOOLTIP);
	});
	return true;
}
