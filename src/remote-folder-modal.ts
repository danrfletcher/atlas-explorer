import { App, Menu, Modal, setIcon, setTooltip } from "obsidian";
import { remoteRowLabel } from "./remote-badges";
import { addKeepDownloadedItem, type RemoteRowMenuContext } from "./remote-menu";
import type { RemoteListing, RemoteResult } from "./remote-client";
import type { RemoteEntry, RemoteKind } from "./remote-model";
import type { KeepDownloaded } from "./remote-keep";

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
}

/**
 * Module Contents for a folder of a remote source (G14). The folder usually isn't in the vault (its files aren't
 * downloaded), so the contents come from `unit.list` one level at a time, not from the vault's tree. A row shows
 * its state (`not downloaded`, `downloading…`, `needs attention`...) with Tephra's `reason` as the tooltip, a
 * click opens the file (fetching it first when it isn't cached), and the right-click menu has "Keep downloaded".
 * There is no resolve action and no write: Atlas only asks Tephra.
 */
export class RemoteContentsModal extends Modal {
	private treeEl!: HTMLElement;
	/** Open sub-folders by relative path; kept across a redraw so a pin doesn't collapse the tree. */
	private readonly expanded = new Set<string>();
	private readonly rowsByPath = new Map<string, HTMLElement>();
	private drawn = 0;

	constructor(app: App, private readonly deps: RemoteFolderModalDeps) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.deps.title);
		this.contentEl.addClass("atlas-module-modal-content");
		this.contentEl.addClass("atlas-remote-modal");
		this.treeEl = this.contentEl.createDiv({ cls: "atlas-module-modal-tree" });
		void this.redraw();
	}

	onClose(): void {
		this.contentEl.empty();
		this.deps.onCloseCallback?.();
	}

	/** Reads every open level again and rebuilds the tree (after a pin, a fetch, a sync). */
	async redraw(): Promise<void> {
		const token = ++this.drawn;
		const fresh = this.treeEl.createDiv();
		this.rowsByPath.clear();
		await this.fill(fresh, this.deps.folder, 0, token);
		if (token !== this.drawn || !this.treeEl.isConnected) return;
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
			container.createDiv({ cls: "atlas-module-modal-empty", text: answer.transport ? "Tephra isn't running, so this folder can't be listed." : `Couldn't list this folder: ${answer.message}` });
			return;
		}
		const entries = [...answer.entries].sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name));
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
			if (addKeepDownloadedItem(menu, this.menuContext(entry))) menu.showAtMouseEvent(evt);
		});
		if (open) {
			const children = container.createDiv({ cls: "atlas-remote-children" });
			await this.fill(children, entry.relPath, depth + 1, token);
		}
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
