/** Hand-written stand-in for the `obsidian` package (vitest aliases it here): just enough of the
 * vault model, `Modal` (with a real jsdom DOM), `Notice` (recordable), `Setting` and `debounce`. */

import { StateField } from "@codemirror/state";

// --- Obsidian's HTMLElement helpers -------------------------------------------------------------
interface CreateOpts {
	text?: string;
	cls?: string;
	type?: string;
	href?: string;
	attr?: Record<string, string>;
}

declare global {
	interface Node {
		appendText(text: string): void;
	}
	interface HTMLElement {
		createEl<K extends keyof HTMLElementTagNameMap>(tag: K, opts?: CreateOpts | string): HTMLElementTagNameMap[K];
		createDiv(opts?: CreateOpts | string): HTMLDivElement;
		createSpan(opts?: CreateOpts | string): HTMLSpanElement;
		empty(): void;
		setText(text: string): void;
		addClass(...cls: string[]): void;
		removeClass(...cls: string[]): void;
		toggleClass(cls: string, on: boolean): void;
		setAttr(name: string, value: string): void;
		setCssStyles(styles: Partial<CSSStyleDeclaration>): void;
		isShown(): boolean;
	}
}

function make(parent: HTMLElement, tag: string, opts?: CreateOpts | string): HTMLElement {
	const o: CreateOpts = typeof opts === "string" ? { cls: opts } : opts ?? {};
	const el = document.createElement(tag);
	if (o.cls) el.className = o.cls;
	if (o.text !== undefined) el.textContent = o.text;
	if (o.type) el.setAttribute("type", o.type);
	if (o.href) el.setAttribute("href", o.href);
	for (const [k, v] of Object.entries(o.attr ?? {})) el.setAttribute(k, v);
	parent.appendChild(el);
	return el;
}

const proto = HTMLElement.prototype;
proto.createEl = function (tag: string, opts?: CreateOpts | string) {
	return make(this, tag, opts) as never;
};
proto.createDiv = function (opts?: CreateOpts | string) {
	return make(this, "div", opts) as HTMLDivElement;
};
proto.createSpan = function (opts?: CreateOpts | string) {
	return make(this, "span", opts) as HTMLSpanElement;
};
proto.empty = function () {
	this.replaceChildren();
};
proto.setText = function (text: string) {
	this.textContent = text;
};
proto.addClass = function (...cls: string[]) {
	this.classList.add(...cls);
};
proto.removeClass = function (...cls: string[]) {
	this.classList.remove(...cls);
};
proto.hasClass = function (cls: string) {
	return this.classList.contains(cls);
};
proto.toggleClass = function (cls: string, on: boolean) {
	this.classList.toggle(cls, on);
};
/** Obsidian adds `appendText` to every DOM node. */
Node.prototype.appendText = function (text: string) {
	this.appendChild(document.createTextNode(text));
};
proto.setAttr = function (name: string, value: string) {
	this.setAttribute(name, value);
};
/** Obsidian's `isShown()` is layout-based, which jsdom has none of: a test hides a pane by setting
 * `data-test-hidden` on it (PR-2). */
proto.isShown = function () {
	return !this.hasAttribute("data-test-hidden");
};
proto.setCssStyles = function (styles: Partial<CSSStyleDeclaration>) {
	Object.assign(this.style, styles);
};

// --- Vault model --------------------------------------------------------------------------------
export class TAbstractFile {
	path = "";
	name = "";
	parent: TFolder | null = null;
	vault!: Vault;
}

export class TFile extends TAbstractFile {
	extension = "md";
	stat = { ctime: 0, mtime: 0, size: 0 };
	get basename(): string {
		return this.name.slice(0, this.name.length - this.extension.length - 1);
	}
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
	isRoot(): boolean {
		return this.path === "/";
	}
}

type VaultEvent = "create" | "delete" | "rename" | "modify";

/** In-memory vault. Every mutating call is recorded in `calls` so tests can assert "no disk API". */
export class Vault {
	private root = new TFolder();
	private entries = new Map<string, TAbstractFile>();
	private listeners = new Map<VaultEvent, Set<(...args: any[]) => void>>();
	calls: string[] = [];
	/** Test-settable display name — real Obsidian derives this from the vault's folder name;
	 * this mock just exposes a plain field so a test can set it directly (PR-1.S1/R5). */
	name = "";
	/** Left unset by this mock (real Obsidian assigns a `DataAdapter`) — a test that needs
	 * `instanceof FileSystemAdapter` to pass assigns a real instance here directly (PR-1.S1/R5). */
	adapter: unknown = undefined;

	constructor() {
		this.root.path = "/";
		this.root.name = "";
		this.root.vault = this;
	}

	getName(): string {
		return this.name;
	}

	getRoot(): TFolder {
		return this.root;
	}

	getAbstractFileByPath(path: string): TAbstractFile | null {
		// PR-3.F1 (R4 review): real Obsidian resolves "" and "/" to the vault root TFolder itself,
		// not "not found" — `add_node` must see (and reject) the real root, not a false E9.
		if (path === "" || path === "/") return this.root;
		return this.entries.get(path) ?? null;
	}

	getFiles(): TFile[] {
		return [...this.entries.values()].filter((e): e is TFile => e instanceof TFile);
	}

	/** Every loaded entry, the vault root included, as Obsidian's `getAllLoadedFiles` does. */
	getAllLoadedFiles(): TAbstractFile[] {
		return [this.root, ...this.entries.values()];
	}

	getMarkdownFiles(): TFile[] {
		return this.getFiles().filter((f) => f.extension === "md");
	}

	on(name: VaultEvent, cb: (...args: any[]) => void): { name: VaultEvent; cb: (...args: any[]) => void } {
		if (!this.listeners.has(name)) this.listeners.set(name, new Set());
		this.listeners.get(name)!.add(cb);
		return { name, cb };
	}

	offref(ref: { name: VaultEvent; cb: (...args: any[]) => void }): void {
		this.listeners.get(ref.name)?.delete(ref.cb);
	}

	private emit(name: VaultEvent, ...args: unknown[]): void {
		for (const cb of this.listeners.get(name) ?? []) cb(...args);
	}

	private link(entry: TAbstractFile, path: string): void {
		const slash = path.lastIndexOf("/");
		const parent = slash === -1 ? this.root : (this.entries.get(path.slice(0, slash)) as TFolder);
		entry.path = path;
		entry.name = path.slice(slash + 1);
		entry.parent = parent;
		entry.vault = this;
		parent.children.push(entry);
		this.entries.set(path, entry);
	}

	private unlink(entry: TAbstractFile): void {
		entry.parent!.children = entry.parent!.children.filter((c) => c !== entry);
		this.entries.delete(entry.path);
	}

	/** Test seeding: adds without recording a call or emitting an event. */
	seedFile(path: string): TFile {
		const file = new TFile();
		file.extension = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "";
		this.link(file, path);
		return file;
	}

	seedFolder(path: string): TFolder {
		const folder = new TFolder();
		this.link(folder, path);
		return folder;
	}

	/** Content written through `create`, by path. */
	contents = new Map<string, string>();

	async create(path: string, data: string): Promise<TFile> {
		this.calls.push("create");
		if (this.entries.has(path)) throw new Error("File already exists.");
		const file = this.seedFile(path);
		this.contents.set(path, data);
		this.emit("create", file);
		return file;
	}

	async createFolder(path: string): Promise<TFolder> {
		this.calls.push("createFolder");
		const folder = this.seedFolder(path);
		this.emit("create", folder);
		return folder;
	}

	async modify(file: TFile, data: string): Promise<void> {
		this.calls.push("modify");
		this.contents.set(file.path, data);
		this.emit("modify", file);
	}

	async read(file: TFile): Promise<string> {
		this.calls.push("read");
		if (!this.contents.has(file.path)) throw new Error(`ENOENT: no such file, read '${file.path}'`);
		return this.contents.get(file.path)!;
	}

	async cachedRead(file: TFile): Promise<string> {
		this.calls.push("cachedRead");
		return this.read(file);
	}

	/** Like Obsidian 1.13.7: deleting a folder without `force` throws EISDIR, and the folder stays. */
	async delete(entry: TAbstractFile, force?: boolean): Promise<void> {
		this.calls.push("delete");
		if (entry instanceof TFolder && !force) throw new Error("Path is a directory: rm returned EISDIR");
		this.unlink(entry);
		this.emit("delete", entry);
	}

	async rename(entry: TAbstractFile, newPath: string): Promise<void> {
		this.calls.push("rename");
		if (this.entries.has(newPath)) throw new Error("Destination file already exists!");
		const oldPath = entry.path;
		this.unlink(entry);
		this.link(entry, newPath);
		this.emit("rename", entry, oldPath);
	}

	/** Plain vault config (`alwaysUpdateLinks`, ...). */
	config: Record<string, unknown> = {};
	getConfig(key: string): unknown {
		return this.config[key];
	}
	/** Like Obsidian's: stores the value; `userIgnoreFilters` is the Excluded files list. */
	setConfig(key: string, value: unknown): void {
		this.config[key] = value;
	}
}

export class MetadataCache {
	private listeners = new Set<() => void>();
	getFileCache(_file: TFile): null {
		return null;
	}
	/** Settable like Obsidian's own (a plain method that callers and the G9 hook can replace). */
	getFirstLinkpathDest(_link: string, _from: string): TFile | null {
		return null;
	}
	/** Same shapes as Obsidian's: source path -> target path -> link count. Tests fill them in. */
	resolvedLinks: Record<string, Record<string, number>> = {};
	unresolvedLinks: Record<string, Record<string, number>> = {};
	on(name: string, cb: () => void): { name: string; cb: () => void } {
		if (name === "resolved") this.listeners.add(cb);
		return { name, cb };
	}
	offref(ref: { name: string; cb: () => void }): void {
		if (ref.name === "resolved") this.listeners.delete(ref.cb);
	}
	/** Test helper: what Obsidian does once the link graph has re-resolved. */
	trigger(name: "resolved"): void {
		if (name === "resolved") for (const cb of this.listeners) cb();
	}
}

export class FileManager {
	constructor(private vault: Vault) {}
	async renameFile(entry: TAbstractFile, newPath: string): Promise<void> {
		this.vault.calls.push("fileManager.renameFile");
		await this.vault.rename(entry, newPath);
	}
}

/** Stand-in for Obsidian's desktop-only adapter — just enough for an `instanceof` check plus
 * `getBasePath()`. Real `Vault.adapter` is left untyped/unset by this mock (`App` below never
 * assigns one), so a plain `instanceof FileSystemAdapter` check against it is false unless a test
 * explicitly swaps in an instance of this class. */
export class FileSystemAdapter {
	constructor(private basePath = "") {}
	getBasePath(): string {
		return this.basePath;
	}
}

export class App {
	vault = new Vault();
	metadataCache = new MetadataCache();
	fileManager = new FileManager(this.vault);
	workspace = {
		onLayoutReady: (cb: () => void) => cb(),
		getLeavesOfType: () => [] as unknown[],
		updateOptions: () => {},
		/** Like Obsidian's: tests replace it to observe or to stand in for the real open. */
		openLinkText: async (_linktext: string, _sourcePath: string, _newLeaf?: boolean): Promise<void> => {},
	};

	/** Like Obsidian's internal `app.setting` (not in the public typings): `open()` shows the settings window and
	 * `openTabById(id)` selects a plugin's tab in it, which calls that tab's `display()` as Obsidian does. Tests
	 * register tabs with `settingTabs`; `openedTabId` is what is showing, `null` while the window is closed. */
	settingTabs = new Map<string, { display(): void; hide?(): void }>();
	setting = {
		openedTabId: null as string | null,
		isOpen: false,
		open: (): void => {
			this.setting.isOpen = true;
		},
		close: (): void => {
			this.setting.isOpen = false;
			if (this.setting.openedTabId) this.settingTabs.get(this.setting.openedTabId)?.hide?.();
			this.setting.openedTabId = null;
		},
		openTabById: (id: string): void => {
			const tab = this.settingTabs.get(id);
			if (!tab) return;
			if (this.setting.openedTabId && this.setting.openedTabId !== id) this.settingTabs.get(this.setting.openedTabId)?.hide?.();
			this.setting.openedTabId = id;
			tab.display();
		},
	};

	/** Like Obsidian's internal `app.viewRegistry`: file extension (lower-case, no dot) -> view type. Core types
	 * only; a test adds what a plugin such as VS Code Workbench would register (`rs`, `ts`, `toml`, ...). */
	viewRegistry: { typeByExtension: Record<string, string> } = {
		typeByExtension: { md: "markdown", canvas: "canvas", pdf: "pdf", png: "image", jpg: "image", jpeg: "image", svg: "image", mp3: "audio", mp4: "video" },
	};
	/** Every path handed to Obsidian's open-in-default-app, in order (a test may also replace the method). */
	defaultAppOpens: string[] = [];
	openWithDefaultApp = async (path: string): Promise<void> => {
		this.defaultAppOpens.push(path);
	};

	/** Real Obsidian's own per-device `localStorage` helpers (`App.loadLocalStorage`/
	 * `saveLocalStorage`, added 1.8.7) — an in-memory stand-in so `McpTokenStore` (PR-1.S1/R5),
	 * constructed directly against `app`, works the same in a test as in the real plugin. */
	private localStorage = new Map<string, unknown>();
	loadLocalStorage(key: string): unknown {
		return this.localStorage.get(key) ?? null;
	}
	saveLocalStorage(key: string, data: unknown): void {
		if (data === null) this.localStorage.delete(key);
		else this.localStorage.set(key, data);
	}
}

// --- UI -----------------------------------------------------------------------------------------
/** Recordable `Notice`: every construction is pushed to `Notice.instances`. */
export class Notice {
	static instances: Notice[] = [];
	static reset(): void {
		Notice.instances = [];
	}
	constructor(public message: string, public duration?: number) {
		Notice.instances.push(this);
	}
	hide(): void {}
	setMessage(message: string): this {
		this.message = message;
		return this;
	}
}

export class Scope {}

/** Modal with a real jsdom DOM: `open()` attaches `containerEl` to `document.body`. */
export class Modal {
	containerEl: HTMLElement;
	modalEl: HTMLElement;
	titleEl: HTMLElement;
	contentEl: HTMLElement;
	scope = new Scope();

	constructor(public app: App) {
		this.containerEl = document.createElement("div");
		this.containerEl.className = "modal-container";
		this.modalEl = this.containerEl.createDiv({ cls: "modal" });
		this.modalEl.createDiv({ cls: "modal-close-button" }).addEventListener("click", () => this.close());
		this.titleEl = this.modalEl.createDiv({ cls: "modal-title" });
		this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
	}

	open(): void {
		document.body.appendChild(this.containerEl);
		this.onOpen();
	}

	close(): void {
		if (!this.containerEl.isConnected) return;
		this.containerEl.remove();
		this.onClose();
	}

	setTitle(title: string): this {
		this.titleEl.setText(title);
		return this;
	}

	onOpen(): void {}
	onClose(): void {}
}

/** Prompt-style suggest modal: its placeholder is the search box label (the title is not rendered). */
export class SuggestModal<T> extends Modal {
	placeholder = "";
	setPlaceholder(placeholder: string): void {
		this.placeholder = placeholder;
	}
}

/** Fuzzy suggest modal: `getSuggestions` matches the query against `getItemText` (a plain substring
 * match, case-insensitive, standing in for Obsidian's fuzzy scorer), returning matches in item order. */
export class FuzzySuggestModal<T> extends SuggestModal<T> {
	getItems(): T[] {
		return [];
	}
	getItemText(_item: T): string {
		return "";
	}
	getSuggestions(query: string): { item: T; match: { score: number; matches: [] } }[] {
		const needle = query.trim().toLowerCase();
		return this.getItems()
			.filter((item) => this.getItemText(item).toLowerCase().includes(needle))
			.map((item) => ({ item, match: { score: 0, matches: [] } }));
	}
	renderSuggestion(_match: unknown, _el: HTMLElement): void {}
	onChooseItem(_item: T, _evt: unknown): void {}
	onChooseSuggestion(match: { item: T }, evt: unknown): void {
		this.onChooseItem(match.item, evt);
		this.close();
	}
}
export class ItemView {
	getState(): Record<string, unknown> {
		return {};
	}
	async setState(_state: unknown, _result: unknown): Promise<void> {}
}
export class MenuItem {
	/** Obsidian's real `MenuItem.dom`: the item's element, so a test can hover it. */
	dom: HTMLElement = document.createElement("div");
	title = "";
	icon = "";
	checked = false;
	disabled = false;
	clickHandler: (() => void) | null = null;
	setTitle(title: string): this {
		this.title = title;
		return this;
	}
	setIcon(icon: string): this {
		this.icon = icon;
		return this;
	}
	setChecked(checked: boolean): this {
		this.checked = checked;
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		return this;
	}
	onClick(cb: () => void): this {
		this.clickHandler = cb;
		return this;
	}
}

/** Recording `Menu`: `titles()` lists the item titles in order (separators excluded). */
export class Menu {
	items: MenuItem[] = [];
	private hideCallbacks: Array<() => void> = [];
	onHide(callback: () => void): void {
		this.hideCallbacks.push(callback);
	}
	/** What Obsidian does when a menu closes: runs the `onHide` callbacks. */
	hide(): void {
		for (const callback of this.hideCallbacks) callback();
	}
	separators = 0;
	addItem(cb: (item: MenuItem) => void): this {
		const item = new MenuItem();
		cb(item);
		this.items.push(item);
		return this;
	}
	addSeparator(): this {
		this.separators++;
		return this;
	}
	showAtMouseEvent(_evt: MouseEvent): void {}
	/** Every menu shown through `showAtPosition`, newest last (a chooser popped from an item). */
	static shownAtPosition: Menu[] = [];
	/** Where `showAtPosition` was last asked to show this menu (null until it is). */
	position: { x: number; y: number } | null = null;
	showAtPosition(position: { x: number; y: number }): void {
		this.position = position;
		Menu.shownAtPosition.push(this);
	}
	titles(): string[] {
		return this.items.map((item) => item.title);
	}
}
/** Obsidian's `Plugin`, to the extent tests need it. `addStatusBarItem()` returns a real element and records it
 * (`statusBarItems`, in order, including ones since removed); items are fields set lazily because several tests
 * build a plugin with `Object.create(AtlasPlugin.prototype)`, which runs no constructor. */
export class Plugin {
	manifest: { id: string } = { id: "atlas" };
	statusBarItems?: HTMLElement[];
	addStatusBarItem(): HTMLElement {
		const item = document.createElement("div");
		item.className = "status-bar-item plugin-atlas";
		(this.statusBarItems ??= []).push(item);
		return item;
	}
}
export class PluginSettingTab {
	containerEl: HTMLElement = document.createElement("div");
	constructor(public app?: App, public plugin?: unknown) {}
	display(): void {}
	hide(): void {}
}
/** Minimal stand-in for Obsidian's `EditorSuggest` — just enough for `AtlasLinkSuggest` (and any
 * other test that merely needs to import `src/main.ts`) to extend it; no test here exercises the
 * actual suggester popup. */
export class EditorSuggest<T> {
	limit?: number;
	constructor(public app: App) {}
	open(): void {}
	close(): void {}
}
export function prepareFuzzySearch(_query: string): (text: string) => { score: number; matches: unknown[] } | null {
	return () => null;
}
export function renderResults(_el: HTMLElement, _text: string, _match: unknown): void {}
export class WorkspaceLeaf {}
/** PR-10: the form components a `Setting` row builds, backed by real jsdom inputs so a test can type, pick and click
 * as a user does. Each keeps `onChange` as the one listener, like Obsidian's. */
export class TextComponent {
	inputEl: HTMLInputElement | HTMLTextAreaElement;
	constructor(containerEl: HTMLElement, tag: "input" | "textarea" = "input") {
		this.inputEl = containerEl.createEl(tag);
	}
	setValue(value: string): this {
		this.inputEl.value = value;
		return this;
	}
	getValue(): string {
		return this.inputEl.value;
	}
	setPlaceholder(text: string): this {
		this.inputEl.placeholder = text;
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.inputEl.disabled = disabled;
		return this;
	}
	onChange(cb: (value: string) => void): this {
		this.inputEl.addEventListener("input", () => cb(this.inputEl.value));
		return this;
	}
}
export class TextAreaComponent extends TextComponent {
	constructor(containerEl: HTMLElement) {
		super(containerEl, "textarea");
	}
}
export class ToggleComponent {
	inputEl: HTMLInputElement;
	constructor(containerEl: HTMLElement) {
		this.inputEl = containerEl.createEl("input");
		this.inputEl.type = "checkbox";
	}
	setValue(value: boolean): this {
		this.inputEl.checked = value;
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.inputEl.disabled = disabled;
		return this;
	}
	onChange(cb: (value: boolean) => void): this {
		this.inputEl.addEventListener("change", () => cb(this.inputEl.checked));
		return this;
	}
}
export class DropdownComponent {
	selectEl: HTMLSelectElement;
	constructor(containerEl: HTMLElement) {
		this.selectEl = containerEl.createEl("select");
	}
	addOption(value: string, label: string): this {
		const option = this.selectEl.createEl("option", { text: label });
		option.value = value;
		return this;
	}
	setValue(value: string): this {
		this.selectEl.value = value;
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.selectEl.disabled = disabled;
		return this;
	}
	onChange(cb: (value: string) => void): this {
		this.selectEl.addEventListener("change", () => cb(this.selectEl.value));
		return this;
	}
}
export class ExtraButtonComponent {
	extraSettingsEl: HTMLElement;
	constructor(containerEl: HTMLElement) {
		this.extraSettingsEl = containerEl.createDiv({ cls: "clickable-icon" });
	}
	setIcon(_icon: string): this {
		return this;
	}
	setTooltip(tip: string): this {
		this.extraSettingsEl.setAttribute("aria-label", tip);
		return this;
	}
	onClick(cb: () => void): this {
		this.extraSettingsEl.addEventListener("click", () => cb());
		return this;
	}
}
/** PR-12: just enough of Obsidian's `ButtonComponent` for a dialog's buttons to render and be clicked. */
export class ButtonComponent {
	buttonEl: HTMLButtonElement;
	constructor(containerEl: HTMLElement) {
		this.buttonEl = containerEl.createEl("button");
	}
	setButtonText(text: string): this {
		this.buttonEl.setText(text);
		return this;
	}
	setWarning(): this {
		this.buttonEl.addClass("mod-warning");
		return this;
	}
	setCta(): this {
		this.buttonEl.addClass("mod-cta");
		return this;
	}
	setIcon(_icon: string): this {
		return this;
	}
	setTooltip(tip: string): this {
		this.buttonEl.setAttribute("aria-label", tip);
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.buttonEl.toggleAttribute("disabled", disabled);
		return this;
	}
	onClick(callback: () => void): this {
		this.buttonEl.addEventListener("click", () => callback());
		return this;
	}
}

export class Setting {
	settingEl: HTMLElement;
	nameEl: HTMLElement;
	descEl: HTMLElement;
	controlEl: HTMLElement;
	constructor(public containerEl: HTMLElement) {
		this.settingEl = containerEl.createDiv({ cls: "setting-item" });
		const info = this.settingEl.createDiv({ cls: "setting-item-info" });
		this.nameEl = info.createDiv({ cls: "setting-item-name" });
		this.descEl = info.createDiv({ cls: "setting-item-description" });
		this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
	}
	setName(name: string): this {
		this.nameEl.setText(name);
		return this;
	}
	setDesc(desc: string): this {
		this.descEl.setText(desc);
		return this;
	}
	setHeading(): this {
		this.settingEl.addClass("setting-item-heading");
		return this;
	}
	addButton(cb: (button: ButtonComponent) => void): this {
		cb(new ButtonComponent(this.controlEl));
		return this;
	}
	addText(cb: (text: TextComponent) => void): this {
		cb(new TextComponent(this.controlEl));
		return this;
	}
	addTextArea(cb: (text: TextAreaComponent) => void): this {
		cb(new TextAreaComponent(this.controlEl));
		return this;
	}
	addToggle(cb: (toggle: ToggleComponent) => void): this {
		cb(new ToggleComponent(this.controlEl));
		return this;
	}
	addDropdown(cb: (dropdown: DropdownComponent) => void): this {
		cb(new DropdownComponent(this.controlEl));
		return this;
	}
	addExtraButton(cb: (button: ExtraButtonComponent) => void): this {
		cb(new ExtraButtonComponent(this.controlEl));
		return this;
	}
}

export const Platform = { isMobile: false, isDesktop: true };

export function setIcon(_el: HTMLElement, _icon: string): void {}
/** Like Obsidian's, the tooltip text is stored as the element's `aria-label`, so it is part of any markup
 * a test serialises or compares. */
export function setTooltip(el: HTMLElement, tip: string): void {
	el.setAttribute("aria-label", tip);
}

/** PR-2 (T12): records every `addIcon()` call so tests can assert the plugin registers its own
 * sort-az icon id at load time. `addIconCalls.length = 0` between tests, not a fresh array —
 * matches `Menu.shownAtPosition`'s own pattern just above, which other suites already reset the
 * same way. */
export const addIconCalls: { iconId: string; svgContent: string }[] = [];
export function addIcon(iconId: string, svgContent: string): void {
	addIconCalls.push({ iconId, svgContent });
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, wait = 0, resetTimer = false) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let lastArgs: A | undefined;
	const run = () => {
		timer = undefined;
		if (lastArgs) fn(...lastArgs);
	};
	const debounced = (...args: A) => {
		lastArgs = args;
		if (timer !== undefined && !resetTimer) return;
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(run, wait);
	};
	debounced.run = () => {
		if (timer !== undefined) clearTimeout(timer);
		run();
	};
	debounced.cancel = () => {
		if (timer !== undefined) clearTimeout(timer);
		timer = undefined;
	};
	return debounced;
}

/** Real CodeMirror field standing in for Obsidian's `editorLivePreviewField`: `true` = live preview.
 * Tests must add it to the state's extensions (as Obsidian does); `editorLivePreviewField.init(() => false)` models source mode. */
export const editorLivePreviewField = StateField.define<boolean>({
	create: () => true,
	update: (value) => value,
});
