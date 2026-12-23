import { App, Menu, Modal, setIcon, setTooltip } from "obsidian";
import { remoteRowLabel } from "./remote-badges";
import { addKeepDownloadedItem, addMakeOwnSourceMenuItem, type RemoteRowMenuContext } from "./remote-menu";
import type { PromoteMenuState } from "./promote-offer";
import type { RemoteListing, RemoteResult } from "./remote-client";
import type { RemoteEntry, RemoteKind } from "./remote-model";
import type { KeepDownloaded } from "./remote-keep";

export type SnapshotUpdate = "change" | "check";

export interface RemoteFolderModalDeps {
	source: string;
	kind: RemoteKind;
	/** The folder's path inside the source (`docs`, `Trip Plans`); `""` is the source's root. */
	folder: string;
	title: string;
	list: (folder: string) => Promise<RemoteResult<RemoteListing>>;
	/** Opens a file: fetch if needed, then Obsidian's open path. */
	open: (entry: RemoteEntry) => void;
	keep: KeepDownloaded;
	unfetchable: ReadonlySet<string>;
	isOnline: () => boolean;
	isDownloading: (id: string) => boolean;
	onCloseCallback?: () => void;
	/**
	 * PR-3 (F4): whether "Make its own source" is offered for the folder at `relPath` (a path inside the source), and
	 * whether it is greyed out (Tephra offline): `promoteOffer`'s answer, or null for "not offered". Left out: never offered.
	 */
	makeOwnSourceState?: (relPath: string) => PromoteMenuState | null;
	/** PR-3 (F4): opens the shared editable promote dialog for the folder at `relPath`. The modal stays open. */
	makeOwnSource?: (relPath: string) => void;
	/** PR-3 (F4): whether the folder at `relPath` is now a source of its own (so it is hidden in its parent). */
	isPromoted?: (relPath: string) => boolean;
	/** PR-3 (F4): calls `listener` on every Tephra snapshot update: `"change"` when the snapshot changed (a new source
	 * list, Tephra going down or coming back), `"check"` when a check ended, changed or not. Returns the unsubscribe
	 * function. Left out: the modal only redraws on its own actions. */
	subscribe?: (listener: (kind: SnapshotUpdate) => void) => () => void;
}

/**
 * Module Contents for a folder of a remote source (G14). The folder usually isn't in the vault (its files aren't
 * downloaded), so the contents come from `unit.list` one level at a time, not from the vault's tree. A row shows
 * its state (`not downloaded`, `downloading…`, `needs attention`...) with Tephra's `reason` as the tooltip, a
 * click opens the file (fetching it first when it isn't cached), and the right-click menu has "Keep downloaded"
 * and, on a folder, "Make its own source" (PR-3). There is no resolve action and no write: Atlas only asks Tephra.
 *
 * PR-3 (F4): while open the modal follows Tephra's snapshot (`deps.subscribe`): a folder made a source of its own
 * leaves the tree, the open sub-folders and the scroll position stay, and the modal closes itself when the folder
 * it was opened on is promoted or gone. Rows are not draggable: promoting from here is the right-click menu only.
 */
export class RemoteContentsModal extends Modal {
	private treeEl!: HTMLElement;
	/** Open sub-folders by relative path; kept across a redraw so a pin doesn't collapse the tree. */
	private readonly expanded = new Set<string>();
	private readonly rowsByPath = new Map<string, HTMLElement>();
	private drawn = 0;
	private closed = false;
	private unsubscribe: (() => void) | null = null;
	private updateQueued = false;
	/** The last draw (or its open-folder check) could not list a level: the call that failed asked Tephra for a check,
	 * and that check's end must not draw again or a failing listing would ask for itself at network speed. */
	private drawFailed = false;
	/** Set while a draw learns that the open folder itself can't be listed any more (`not_found`). */
	private openFolderMissing = false;

	constructor(app: App, private readonly deps: RemoteFolderModalDeps) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.deps.title);
		this.contentEl.addClass("atlas-module-modal-content");
		this.contentEl.addClass("atlas-remote-modal");
		this.treeEl = this.contentEl.createDiv({ cls: "atlas-module-modal-tree" });
		this.closed = false;
		this.unsubscribe = this.deps.subscribe?.((kind) => this.onSnapshot(kind)) ?? null;
		void this.redraw();
	}

	onClose(): void {
		this.closed = true;
		this.drawn++; // a draw still waiting on `list` is stale now: it changes nothing
		this.unsubscribe?.();
		this.unsubscribe = null;
		this.contentEl.empty();
		this.deps.onCloseCallback?.();
	}

	/**
	 * A snapshot update (the check ends, the source list changes): both can come for one check, so one refresh.
	 * Nothing is drawn while Tephra isn't answering (the tree stays as it was, and a listing that can only fail would
	 * ask for yet another check), and a check's end alone doesn't draw again after a draw that failed: only a change
	 * of the snapshot (Tephra back, a new source list) is a reason to try again.
	 */
	private onSnapshot(kind: SnapshotUpdate = "change"): void {
		if (this.closed || this.updateQueued || !this.deps.isOnline()) return;
		if (kind === "check" && this.drawFailed) return;
		this.updateQueued = true;
		queueMicrotask(() => {
			this.updateQueued = false;
			void this.refresh();
		});
	}

	/** Follows an update: closes when the open folder is promoted or gone, else redraws without it. */
	private async refresh(): Promise<void> {
		if (this.closed) return;
		if (this.deps.isPromoted?.(this.deps.folder) === true || (await this.openFolderGone())) {
			this.close();
			return;
		}
		await this.redraw();
	}

	/** The open folder is no longer in its parent's listing. A parent that can't be listed says nothing either way. */
	private async openFolderGone(): Promise<boolean> {
		const folder = this.deps.folder.replace(/\/+$/, "");
		if (folder === "") return false;
		const slash = folder.lastIndexOf("/");
		const parent = await this.deps.list(slash === -1 ? "" : folder.slice(0, slash));
		if (this.closed) return false;
		if (!parent.ok) {
			this.drawFailed = true;
			return false;
		}
		return !parent.entries.some((entry) => entry.isFolder && entry.relPath.replace(/\/+$/, "") === folder);
	}

	/** Reads every open level again and rebuilds the tree (after a pin, a fetch, a sync). */
	async redraw(): Promise<void> {
		if (this.closed) return;
		const token = ++this.drawn;
		const fresh = this.treeEl.createDiv();
		fresh.remove(); // filled off screen: a half-drawn copy never shows under the old rows
		this.rowsByPath.clear();
		this.openFolderMissing = false;
		this.drawFailed = false;
		await this.fill(fresh, this.deps.folder, 0, token);
		if (token !== this.drawn || this.closed || !this.treeEl.isConnected) return;
		if (this.openFolderMissing) {
			this.close();
			return;
		}
		// The new tree replaces the old in one step, so the scroll position holds across a redraw.
		const scrollTop = this.modalEl.scrollTop;
		this.treeEl.empty();
		this.treeEl.appendChild(fresh);
		this.modalEl.scrollTop = scrollTop;
	}

	/** Draws one level into `container`; a level that can't be listed says so in place of its rows. */
	private async fill(container: HTMLElement, folder: string, depth: number, token: number): Promise<void> {
		const answer = await this.deps.list(folder);
		if (token !== this.drawn) return;
		if (!answer.ok) {
			this.drawFailed = true;
			if (depth === 0 && answer.reason === "not_found") this.openFolderMissing = true;
			container.createDiv({ cls: "atlas-module-modal-empty", text: answer.transport ? "Tephra isn't running, so this folder can't be listed." : `Couldn't list this folder: ${answer.message}` });
			return;
		}
		// A folder made a source of its own is hidden in its parent, here as in the Inbox.
		const entries = answer.entries.filter((entry) => !(entry.isFolder && this.deps.isPromoted?.(entry.relPath) === true)).sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name));
		if (entries.length === 0) container.createDiv({ cls: "atlas-module-modal-empty", text: "This folder is empty." });
		for (const entry of entries) {
			await this.drawRow(container, entry, depth, token);
			if (token !== this.drawn) return;
		}
	}

	private async drawRow(container: HTMLElement, entry: RemoteEntry, depth: number, token: number): Promise<void> {
		const row = container.createDiv({ cls: "atlas-row atlas-row-internal atlas-remote-row" });
		row.style.paddingLeft = `${8 + depth * 16}px`;
		row.dataset.relPath = entry.relPath;
		this.rowsByPath.set(entry.relPath, row);
		const open = entry.isFolder && this.expanded.has(entry.relPath);
		if (entry.isFolder) {
			const chevron = row.createDiv({ cls: "atlas-chevron" });
			setIcon(chevron, open ? "chevron-down" : "chevron-right");
		}
		const icon = row.createDiv({ cls: "atlas-icon" });
		setIcon(icon, entry.isFolder ? (open ? "folder-open" : "folder") : "file");
		row.createSpan({ cls: "atlas-row-text", text: entry.name });
		this.addLabel(row, entry);
		row.addEventListener("click", () => {
			if (entry.isFolder) {
				if (this.expanded.has(entry.relPath)) this.expanded.delete(entry.relPath);
				else this.expanded.add(entry.relPath);
				void this.redraw();
			} else {
				this.deps.open(entry);
			}
		});
		row.addEventListener("contextmenu", (evt) => {
			evt.preventDefault();
			const menu = new Menu();
			const keep = addKeepDownloadedItem(menu, this.menuContext(entry));
			// The menu opens with only "Make its own source" in it too (a folder Tephra can't keep downloaded).
			const promote = entry.isFolder && this.addMakeOwnSource(menu, entry);
			if (keep || promote) menu.showAtMouseEvent(evt);
		});
		if (open) {
			const children = container.createDiv({ cls: "atlas-remote-children" });
			await this.fill(children, entry.relPath, depth + 1, token);
		}
	}

	/** "Make its own source" on a folder row; false when it isn't offered for it. */
	private addMakeOwnSource(menu: Menu, entry: RemoteEntry): boolean {
		const state = this.deps.makeOwnSourceState?.(entry.relPath) ?? null;
		if (state === null || !state.offered) return false;
		addMakeOwnSourceMenuItem(menu, state, () => this.deps.makeOwnSource?.(entry.relPath));
		return true;
	}

	private addLabel(row: HTMLElement, entry: RemoteEntry): void {
		if (entry.pinned) {
			const kept = row.createSpan({ cls: "atlas-badge atlas-remote-kept", text: "kept downloaded" });
			setTooltip(kept, "Tephra keeps this downloaded");
		}
		const downloading = !entry.isFolder && this.deps.isDownloading(entry.id);
		const label = downloading ? { text: "downloading…", tooltip: null, attention: false } : entry.isFolder ? null : remoteRowLabel(entry.pinned && entry.state === "pinned" ? "cached" : entry.state, entry.reason);
		if (label === null) return;
		const el = row.createSpan({ cls: `atlas-badge atlas-remote-state${label.attention ? " is-attention" : ""}`, text: label.text });
		if (label.tooltip) setTooltip(el, label.tooltip);
	}

	private menuContext(entry: RemoteEntry): RemoteRowMenuContext {
		return { source: this.deps.source, kind: this.deps.kind, entry, online: this.deps.isOnline(), unfetchable: this.deps.unfetchable, keep: this.deps.keep };
	}
}
