import { Menu, setIcon } from "obsidian";
import type { HierarchyEntry } from "./hierarchies";
import { DEPTH_LABELS, type DepthMenuModel } from "./hierarchy-depth";
import type { HierarchyDepth } from "./types";

/**
 * The hierarchy popup (PR-2 of "Hierarchies per item"): opened by right-clicking an item's chevron. It lists the
 * item's hierarchies, Disk first on a module, then in creation order, and a + button. Picking an entry shows that
 * hierarchy and closes the popup. A non-Disk entry has Rename and Delete in its own right-click, and a data-source
 * one (API, Folder, Markdown Table, CSV) Edit... (PR-10) and Refresh now (PR-11) as well, never Meta or Disk; Disk's
 * right-click has
 * no Rename, Delete or Edit: it offers the depth choices (PR-7: One level and All levels on a module's Disk; Off,
 * One level, All levels and Reset on a folder row's), then Show hidden / Hide hidden (PR-6) on a module.
 *
 * It is an Atlas-owned DOM element (not an Obsidian `Menu`), the same kind of anchored popup the status picker
 * is, so the entries can show a check and a lock and rename can happen inline. Only one is open at a time: opening
 * a second closes the first. It closes on Escape and on a click outside it (a click in the right-click menu an
 * entry opened is not outside). A hierarchy has a name and a type and nothing else here (no status, sort or
 * other setting).
 */
export interface HierarchyPopupOptions {
	/** The chevron the popup hangs under. Only its position at open time is used: a save re-renders the row. */
	anchor: HTMLElement;
	/** Where the popup hangs, when the anchor has since left the page (the popup coming back after +). */
	position?: { left: number; top: number; bottom: number };
	/** Read again after every change, so the list always shows the live hierarchies. */
	getEntries: () => HierarchyEntry[];
	/** An entry was picked. The popup closes. */
	onSwitch: (id: string) => void;
	/** + was clicked. The popup closes while the dialog is open; resolve `true` when a hierarchy was made and the
	 * popup comes back showing it. */
	onCreate: () => Promise<boolean>;
	/** The rule for a name typed into an inline rename, so a bad one is refused in the popup with its message. */
	validateRename: (id: string, name: string) => { valid: true } | { valid: false; message: string };
	/** A valid inline rename was confirmed with Enter. */
	onRename: (id: string, name: string) => void;
	/** Delete was chosen on an entry's menu. Only offered for a hierarchy `canDelete` allows. */
	onDelete: (id: string) => void;
	/** PR-10: whether an entry has Edit... (a data-source hierarchy has it; Meta and Disk never do). Absent: none does. */
	canEdit?: (entry: HierarchyEntry) => boolean;
	/** PR-10: Edit... was chosen. The popup closes while the modal is open; resolve `true` when it was saved and the
	 * popup comes back. */
	onEdit?: (id: string) => Promise<boolean>;
	/** Whether an entry has Delete: a Meta hierarchy and (PR-11) a data-source one. Never Disk. */
	canDelete: (entry: HierarchyEntry) => boolean;
	/** PR-11: whether an entry has Refresh now (a data-source hierarchy has it; Meta and Disk never do). Absent: none does. */
	canRefresh?: (entry: HierarchyEntry) => boolean;
	/** PR-11: Refresh now was chosen. The popup closes; the refresh itself is the caller's. */
	onRefresh?: (id: string) => void;
	/** The Disk entry's Show hidden / Hide hidden item, after the depth choices. Absent: no such item. */
	diskShowHidden?: DiskShowHiddenMenu;
	/** PR-7 (G7/G18): the Disk entry's depth choices. Absent: Disk's right-click has no depth items. */
	diskDepth?: DiskDepthMenu;
	/** PR-12 (G8): the depth choices of a user-made Folder hierarchy's entry (a stored one, or the locked one a sub-folder
	 * row's popup carries for the hierarchy that lists it). Absent, or `undefined` for an entry: it has none. Show hidden
	 * stays Disk-only. */
	depthFor?: (entry: HierarchyEntry) => DiskDepthMenu | undefined;
	/** False on a folder row's popup (a Disk folder row has no hierarchy of its own to add to): no "New hierarchy"
	 * button is drawn. Default true. */
	allowCreate?: boolean;
}

/** The Disk entry's depth choices (PR-7). Read each time the menu opens, so the checked one is never stale. */
export interface DiskDepthMenu {
	model: () => DepthMenuModel;
	/** A choice was made. */
	set: (depth: HierarchyDepth) => void;
	/** Reset was chosen (only offered while `model().showReset`). */
	reset: () => void;
}

/** The Disk entry's own right-click (PR-6, G21): Show hidden / Hide hidden for the module in this view. Disk has no
 * Rename or Delete, so this is its whole menu. */
export interface DiskShowHiddenMenu {
	/** Whether hidden Disk rows are shown now, read each time the menu opens so its label is never stale. */
	isOn: () => boolean;
	/** The choice made: switch Show hidden to `show`. */
	set: (show: boolean) => void;
}

/** The open popup's own teardown, if any: the one way a popup shuts down, so its document listeners never leak. */
let activeClose: (() => void) | null = null;

/** Closes the open hierarchy popup, if any (a view closing, a re-render that replaces its row). */
export function closeHierarchyPopup(): void {
	activeClose?.();
}

/** The chevron the open popup hangs under, if one is open. */
let activeAnchor: HTMLElement | null = null;

/** Whether a hierarchy popup is open. */
export function isHierarchyPopupOpen(): boolean {
	return activeClose !== null;
}

/** Whether the open popup hangs under this very chevron (a touch hold on it must not open a second). */
export function isHierarchyPopupOpenFor(anchor: HTMLElement): boolean {
	return activeClose !== null && activeAnchor === anchor;
}

export function openHierarchyPopup(opts: HierarchyPopupOptions): void {
	activeClose?.();

	const doc = opts.anchor.ownerDocument;
	const win = doc.defaultView ?? window;
	const rect = opts.anchor.getBoundingClientRect();
	const anchorRect = opts.position ?? { left: rect.left, top: rect.top, bottom: rect.bottom };
	const popup = doc.body.createDiv({ cls: "atlas-hierarchy-popup" });
	popup.setCssStyles({ position: "fixed", left: `${Math.round(anchorRect.left)}px`, top: `${Math.round(anchorRect.bottom + 4)}px` });

	let editing: { id: string; cancel: () => void } | null = null;
	let closed = false;

	const close = (): void => {
		if (closed) return;
		closed = true;
		popup.remove();
		doc.removeEventListener("mousedown", onMouseDown, true);
		doc.removeEventListener("keydown", onKeyDown, true);
		if (activeClose === close) {
			activeClose = null;
			activeAnchor = null;
		}
	};
	const onMouseDown = (evt: MouseEvent): void => {
		const target = evt.target as Element | null;
		if (popup.contains(target as Node)) return;
		// The Rename / Delete menu an entry opened sits outside the popup; clicking in it must not close the popup first.
		if (target && typeof target.closest === "function" && target.closest(".menu")) return;
		close();
	};
	const onKeyDown = (evt: KeyboardEvent): void => {
		if (evt.key !== "Escape") return;
		if (editing) return; // the rename input's own handler cancels the edit and keeps the popup
		evt.stopPropagation();
		close();
	};

	const reposition = (): void => {
		const popupRect = popup.getBoundingClientRect();
		if (popupRect.bottom > win.innerHeight) popup.setCssStyles({ top: `${Math.max(4, Math.round(anchorRect.top - popupRect.height - 4))}px` });
		if (popupRect.right > win.innerWidth) popup.setCssStyles({ left: `${Math.max(4, Math.round(win.innerWidth - popupRect.width - 4))}px` });
	};

	const startRename = (entry: HierarchyEntry, row: HTMLElement, label: HTMLElement): void => {
		editing?.cancel();
		const input = row.createEl("input", { type: "text", cls: "atlas-hierarchy-rename" });
		input.value = entry.name;
		const message = popup.createDiv({ cls: "atlas-hierarchy-rename-message atlas-hidden" });
		message.setAttribute("role", "alert");
		label.replaceWith(input);
		row.after(message);

		let settled = false;
		const finish = (): void => {
			if (settled) return;
			settled = true;
			editing = null;
			render(); // back to the live list: the old name unless a rename went through
		};
		const check = (): boolean => {
			const result = opts.validateRename(entry.id, input.value);
			input.toggleClass("atlas-name-invalid", !result.valid);
			input.setAttribute("aria-invalid", String(!result.valid));
			message.setText(result.valid ? "" : result.message);
			message.toggleClass("atlas-hidden", result.valid);
			return result.valid;
		};
		input.addEventListener("input", check);
		input.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter") {
				evt.preventDefault();
				evt.stopPropagation();
				if (evt.isComposing || !check()) return;
				const value = input.value;
				settled = true;
				editing = null;
				opts.onRename(entry.id, value);
				render();
			} else if (evt.key === "Escape") {
				// Cancels the rename only: the entry keeps its old name and the popup stays open.
				evt.preventDefault();
				evt.stopPropagation();
				finish();
			}
		});
		editing = { id: entry.id, cancel: finish };
		input.focus();
		input.select();
		// The right-click menu that started the rename may hand focus back as it closes; take it again.
		win.setTimeout(() => {
			if (!settled && doc.activeElement !== input) input.focus();
		}, 0);
	};

	const render = (): void => {
		popup.empty();
		for (const entry of opts.getEntries()) {
			const row = popup.createDiv({ cls: "atlas-hierarchy-entry" });
			row.dataset.hierarchyId = entry.id;
			row.toggleClass("is-active", entry.shown);
			row.toggleClass("is-locked", entry.locked);
			const check = row.createSpan({ cls: "atlas-hierarchy-check" });
			if (entry.shown) setIcon(check, "check");
			const label = row.createSpan({ cls: "atlas-hierarchy-label", text: entry.name });
			if (entry.locked) setIcon(row.createSpan({ cls: "atlas-hierarchy-lock" }), "lock");

			row.addEventListener("click", (evt) => {
				if ((evt.target as Element).closest(".atlas-hierarchy-rename")) return;
				evt.stopPropagation();
				editing?.cancel(); // a click on another entry mid-rename drops the edit, then switches
				close();
				opts.onSwitch(entry.id);
			});
			row.addEventListener("contextmenu", (evt) => {
				evt.preventDefault();
				evt.stopPropagation();
				const depthMenu = entry.type === "disk" ? opts.diskDepth : opts.depthFor?.(entry);
				// PR-12 (G8): the depth items are the same on every entry that has them: a module's Disk, a folder row's, a
				// user-made Folder hierarchy's entry, or the entry that stands for it on one of its sub-folder rows.
				const addDepthItems = (target: Menu): void => {
					if (!depthMenu) return;
					const { choices, current, showReset } = depthMenu.model();
					for (const choice of choices) {
						target.addItem((item) =>
							item
								.setTitle(DEPTH_LABELS[choice])
								.setChecked(choice === current)
								.onClick(() => {
									close();
									depthMenu.set(choice);
								})
						);
					}
					if (showReset) {
						target.addItem((item) =>
							item
								.setTitle("Reset")
								.setIcon("rotate-ccw")
								.onClick(() => {
									close();
									depthMenu.reset();
								})
						);
					}
				};
				if (entry.locked) {
					// Disk: a fixed name, nothing to rename, delete or edit. Its entries are the depth choices (PR-7), then
					// Show hidden / Hide hidden (PR-6). PR-12: a locked Folder entry (the one a sub-folder row's popup carries
					// for its hierarchy) has the depth choices only.
					if (entry.type !== "disk" && !depthMenu) return;
					const showHidden = entry.type === "disk" ? opts.diskShowHidden : undefined;
					if (!showHidden && !depthMenu) return;
					const diskMenu = new Menu();
					addDepthItems(diskMenu);
					if (showHidden) {
						const on = showHidden.isOn();
						diskMenu.addItem((item) =>
							item
								.setTitle(on ? "Hide hidden" : "Show hidden")
								.setIcon(on ? "eye-off" : "eye")
								.onClick(() => {
									close();
									showHidden.set(!on);
								})
						);
					}
					diskMenu.showAtMouseEvent(evt);
					return;
				}
				const menu = new Menu();
				// PR-12 (G8): a user-made Folder hierarchy's entry leads with its depth choices; its Edit..., Refresh now,
				// Rename and Delete follow unchanged.
				if (depthMenu) {
					addDepthItems(menu);
					menu.addSeparator();
				}
				if (opts.canEdit?.(entry) && opts.onEdit) {
					const onEdit = opts.onEdit;
					menu.addItem((item) =>
						item
							.setTitle("Edit...")
							.setIcon("settings")
							.onClick(() => {
								editing?.cancel();
								close();
								void onEdit(entry.id).then((edited) => {
									if (edited) openHierarchyPopup({ ...opts, position: anchorRect });
								});
							})
					);
				}
				if (opts.canRefresh?.(entry) && opts.onRefresh) {
					const onRefresh = opts.onRefresh;
					menu.addItem((item) =>
						item
							.setTitle("Refresh now")
							.setIcon("refresh-cw")
							.onClick(() => {
								editing?.cancel();
								close();
								onRefresh(entry.id);
							})
					);
				}
				menu.addItem((item) => item.setTitle("Rename").setIcon("pencil").onClick(() => startRename(entry, row, label)));
				if (opts.canDelete(entry)) {
					menu.addItem((item) =>
						item
							.setTitle("Delete")
							.setIcon("trash")
							.onClick(() => {
								close();
								opts.onDelete(entry.id);
							})
					);
				}
				menu.showAtMouseEvent(evt);
			});
		}

		if (opts.allowCreate !== false) {
			const add = popup.createDiv({ cls: "atlas-hierarchy-add" });
			add.createSpan({ cls: "atlas-hierarchy-add-icon", text: "+" });
			add.createSpan({ cls: "atlas-hierarchy-add-label", text: "New hierarchy" });
			add.addEventListener("click", (evt) => {
				evt.stopPropagation();
				if (editing) editing.cancel();
				close();
				void opts.onCreate().then((created) => {
					// The new hierarchy is in the list. The row was re-rendered, so the popup comes back at the spot it had.
					if (created) openHierarchyPopup({ ...opts, position: anchorRect });
				});
			});
		}
		win.requestAnimationFrame(reposition);
	};

	render();
	activeClose = close;
	activeAnchor = opts.anchor;
	// Registered a tick late so the right-click that opened the popup cannot close it again.
	win.setTimeout(() => {
		if (closed) return;
		doc.addEventListener("mousedown", onMouseDown, true);
		doc.addEventListener("keydown", onKeyDown, true);
	}, 0);
}
