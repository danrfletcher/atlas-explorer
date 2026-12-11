import { describe, expect, it, vi } from "vitest";

/** Mutable HTTP response for the mock `requestUrl`; hoisted because `vi.mock` factories are. */
const mockHttpResponse = vi.hoisted(() => ({ status: 200, text: "[]" }));

/** Same hand-rolled "obsidian" mock as `tests/unit/api-source-modal.test.ts` (the package ships types only, no
 * runtime), plus what the hierarchy modal adds: `inputEl` on a text component, a disable-able dropdown, and
 * `setAttribute` / `toggleClass` on an element. */
vi.mock("obsidian", () => {
	function createFakeElement(onEmpty?: () => void): any {
		const el: any = {
			children: [] as any[],
			__settings: [] as any[],
			cls: undefined as string | undefined,
			textContent: "",
			scrollTop: 0,
			empty() {
				this.children = [];
				this.__settings = [];
				this.scrollTop = 0;
				onEmpty?.();
			},
			createEl(_tag: string, opts?: { text?: string; cls?: string }) {
				const child = createFakeElement();
				if (opts?.text) child.textContent = opts.text;
				if (opts?.cls) child.cls = opts.cls;
				this.children.push(child);
				return child;
			},
			createDiv(opts?: { cls?: string }) {
				return this.createEl("div", opts);
			},
			createSpan(opts?: { cls?: string; text?: string }) {
				return this.createEl("span", opts);
			},
			setText(t: string) {
				this.textContent = t;
			},
			setAttr() {},
			attrs: {} as Record<string, string>,
			setAttribute(k: string, v: string) {
				this.attrs[k] = v;
			},
			toggleClass(cls: string, on: boolean) {
				const has = this.classes.includes(cls);
				if (on && !has) this.classes.push(cls);
				if (!on && has) this.classes = this.classes.filter((c: string) => c !== cls);
			},
			/** Atlas-18: the Click function section tags its textarea and setting row with classes. */
			classes: [] as string[],
			addClass(cls: string) {
				this.classes.push(cls);
			},
			__listeners: {} as Record<string, ((evt: any) => void)[]>,
			addEventListener(type: string, cb: (evt: any) => void) {
				(this.__listeners[type] ??= []).push(cb);
			},
			/** Simulates a real DOM event dispatch for the drop handlers under test — real drag-and-drop
			 * verification is a container/manual-testing concern (see PR-6.C spec), this only exercises
			 * the same event-handling code path at the unit level. */
			dispatch(type: string, evt: any) {
				for (const cb of this.__listeners[type] ?? []) cb(evt);
			},
		};
		return el;
	}

	class FakeTextComponent {
		value = "";
		/** PR-10: the hierarchy modal tags its name box with a class through `inputEl`. */
		inputEl: any = createFakeElement();
		disabled = false;
		private changeCb?: (v: string) => void;
		setPlaceholder() {
			return this;
		}
		setValue(v: string) {
			this.value = v;
			return this;
		}
		setDisabled(d: boolean) {
			this.disabled = d;
			return this;
		}
		onChange(cb: (v: string) => void) {
			this.changeCb = cb;
			return this;
		}
		/** Simulates the user typing a new value into the field. */
		type(v: string) {
			this.value = v;
			this.changeCb?.(v);
		}
	}

	/** Atlas-18: `addTextArea` (the Click function box). Same typing contract as `FakeTextComponent`, plus the
	 * `inputEl` the section styles. */
	class FakeTextAreaComponent extends FakeTextComponent {
		inputEl: any = createFakeElement();
	}

	class FakeToggleComponent {
		value = false;
		disabled = false;
		private changeCb?: (v: boolean) => void;
		setValue(v: boolean) {
			this.value = v;
			return this;
		}
		setDisabled(d: boolean) {
			this.disabled = d;
			return this;
		}
		onChange(cb: (v: boolean) => void) {
			this.changeCb = cb;
			return this;
		}
		/** Simulates the user flipping the toggle. */
		flip(v: boolean) {
			this.value = v;
			this.changeCb?.(v);
		}
	}

	class FakeDropdownComponent {
		value = "";
		/** PR-3: options recorded in add order, so a test can assert exactly which/how many were added. */
		options: { value: string; label: string }[] = [];
		private changeCb?: (v: string) => void;
		addOption(value: string, label: string) {
			this.options.push({ value, label });
			return this;
		}
		setValue(v: string) {
			this.value = v;
			return this;
		}
		disabled = false;
		setDisabled(d: boolean) {
			this.disabled = d;
			return this;
		}
		onChange(cb: (v: string) => void) {
			this.changeCb = cb;
			return this;
		}
		/** Simulates the user picking a different option. */
		select(v: string) {
			this.value = v;
			this.changeCb?.(v);
		}
	}

	class FakeButtonComponent {
		buttonEl: any = createFakeElement();
		/** The gate Obsidian's real click listener actually checks. */
		disabled = false;
		private clickCallback?: () => void;
		setButtonText(t: string) {
			this.buttonEl.textContent = t;
			return this;
		}
		setCta() {
			return this;
		}
		setDisabled(d: boolean) {
			this.disabled = d;
			this.buttonEl.disabled = d;
			return this;
		}
		onClick(cb: () => void) {
			this.clickCallback = cb;
			return this;
		}
		/** Mirrors Obsidian's real click handler (`if (this.disabled || !cb) return; cb();`), gated on
		 * the component's own field — never on `buttonEl.disabled` directly. */
		simulateClick() {
			if (this.disabled || !this.clickCallback) return;
			this.clickCallback();
		}
	}

	class FakeExtraButtonComponent {
		setIcon() {
			return this;
		}
		setTooltip() {
			return this;
		}
		onClick() {
			return this;
		}
	}

	class FakeSetting {
		name = "";
		components: unknown[] = [];
		controlEl: any = createFakeElement();
		settingEl: any = createFakeElement();
		constructor(public containerEl: any) {
			if (!containerEl.__settings) containerEl.__settings = [];
			containerEl.__settings.push(this);
		}
		setName(n: string) {
			this.name = n;
			return this;
		}
		setDesc() {
			return this;
		}
		setHeading() {
			return this;
		}
		addText(cb: (t: FakeTextComponent) => void) {
			const t = new FakeTextComponent();
			cb(t);
			this.components.push(t);
			return this;
		}
		addTextArea(cb: (t: FakeTextAreaComponent) => void) {
			const t = new FakeTextAreaComponent();
			cb(t);
			this.components.push(t);
			return this;
		}
		addToggle(cb: (t: FakeToggleComponent) => void) {
			const t = new FakeToggleComponent();
			cb(t);
			this.components.push(t);
			return this;
		}
		addDropdown(cb: (t: FakeDropdownComponent) => void) {
			const t = new FakeDropdownComponent();
			cb(t);
			this.components.push(t);
			return this;
		}
		addButton(cb: (t: FakeButtonComponent) => void) {
			const t = new FakeButtonComponent();
			cb(t);
			this.components.push(t);
			return this;
		}
		addExtraButton(cb: (t: FakeExtraButtonComponent) => void) {
			const t = new FakeExtraButtonComponent();
			cb(t);
			this.components.push(t);
			return this;
		}
	}

	class FakeModal {
		app: unknown;
		/** Never cleared by `render()` in the real modal — only `contentEl` is. Its `scrollTop` is set
		 * to drift on every `contentEl.empty()` here to mirror the real bug (T1): clearing/regrowing
		 * `contentEl`'s content disturbs `modalEl`'s visible scroll position even though nothing in
		 * `render()` writes to `modalEl` directly, so a test can fail against code that reads/writes
		 * `contentEl.scrollTop` (always 0, never the real scrolling element) and pass only against a
		 * fix that captures/restores `modalEl.scrollTop` itself. */
		modalEl: any = createFakeElement();
		contentEl: any = createFakeElement(() => {
			this.modalEl.scrollTop = 0;
		});
		constructor(app: unknown) {
			this.app = app;
		}
		open() {
			(this as any).onOpen?.();
		}
		close() {
			(this as any).onClose?.();
		}
	}

	class FakeNotice {
		constructor(_message?: string) {}
	}

	// PR-4 R6: minimal stand-in for `listVaultFolders`'s narrow `TFolder`/`children` surface — real
	// Obsidian's root folder has `path === "/"`, same as this fake, so `instanceof` checks in
	// `api-source-modal.ts` work against a plain vault.getRoot() fixture without pulling in the full
	// vault mock (which this file's own `vi.mock("obsidian", ...)` already shadows).
	class FakeTFolder {
		path = "";
		children: unknown[] = [];
	}

	// PR-8 (R5 fix): minimal stand-in so `loadCsvSample`/`loadMarkdownTableSample`'s own
	// `file instanceof TFile` check can be driven for real against a fake `app.vault`, same reasoning
	// as `FakeTFolder` above.
	class FakeTFile {
		path: string;
		constructor(path = "") {
			this.path = path;
		}
	}

	return {
		App: class {},
		ButtonComponent: FakeButtonComponent,
		Modal: FakeModal,
		Notice: FakeNotice,
		Platform: { isMobile: false },
		Setting: FakeSetting,
		TFile: FakeTFile,
		TFolder: FakeTFolder,
		requestUrl: async () => mockHttpResponse,
		setTooltip: vi.fn(),
	};
});

import { ApiSourceModal } from "../../src/api-source-modal";
import type { HierarchyModalOptions, HierarchyModalResult } from "../../src/api-source-modal";
import { hierarchyEntriesOf } from "../../src/hierarchies";
import { validateHierarchyName } from "../../src/name-rules";
import type { CsvSourceConfig, Hierarchy, ViewNode } from "../../src/types";

/** PR-10 (G1, G3, E6, F12): the hierarchy modal behind the popup's + and its Edit... entry. It is `ApiSourceModal`
 * given hierarchy options, so this drives the real class (the name field, the type dropdown, the type's Data source
 * settings, Create / Save) against the same hand-rolled "obsidian" mock as `api-source-modal.test.ts`. The name rule
 * is the real one: `validateHierarchyName` over the real `hierarchyEntriesOf` of a row, wired the way
 * `ViewsManager.validateHierarchyName` wires it. The integration test `hierarchy-create-edit.test.ts` covers the
 * same modal through the popup, the views manager and the stores. */

function settingNamed(modal: unknown, name: string): any {
	return (modal as any).contentEl.__settings.find((s: any) => s.name === name);
}
const settingNames = (modal: unknown): string[] => (modal as any).contentEl.__settings.map((s: any) => s.name).filter((n: string) => n !== "");

function findAllByClass(el: any, cls: string, seen = new Set<unknown>()): any[] {
	if (!el || seen.has(el)) return [];
	seen.add(el);
	const out: any[] = [];
	if ((el.cls ?? "").split(/\s+/).includes(cls)) out.push(el);
	for (const child of el.children ?? []) out.push(...findAllByClass(child, cls, seen));
	for (const setting of el.__settings ?? []) out.push(...findAllByClass(setting.controlEl, cls, seen));
	return out;
}

const nameField = (modal: unknown): any => settingNamed(modal, "Name").components[0];
const typeDropdown = (modal: unknown): any => settingNamed(modal, "Type").components[0];
const messageEl = (modal: unknown): any => findAllByClass((modal as any).contentEl, "atlas-hierarchy-modal-message")[0];
const messageText = (modal: unknown): string => (messageEl(modal).classes.includes("atlas-hidden") ? "" : messageEl(modal).textContent);
const heading = (modal: unknown): string => (modal as any).contentEl.children.find((c: any) => c.textContent && !c.cls)?.textContent;
const footerButtons = (modal: unknown): any[] => (modal as any).contentEl.__settings.at(-1).components;
const button = (modal: unknown, label: string): any => footerButtons(modal).find((b) => b.buttonEl.textContent === label);
const flush = async (): Promise<void> => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

const metaRow = (id: string, name: string): Hierarchy => ({ id, name, type: "meta", children: [] });
const BOATS_CSV: CsvSourceConfig = { type: "csv", path: "Notes/boats.csv", mapping: { idField: "id", labelField: "name" }, mode: "merge" };
const boatsHierarchy: Hierarchy = { id: "h-boats", name: "Boats", type: "csv", children: [], csvSource: BOATS_CSV };

const moduleRow = (): ViewNode =>
	({ id: "mod", type: "unit", ref: { kind: "folder", path: "FDE Play" }, children: [], hierarchies: [metaRow("h-meta", "Meta"), boatsHierarchy] }) as unknown as ViewNode;
const blockRow = (): ViewNode =>
	({ id: "blk", type: "unit", ref: { kind: "file", path: "Notes/Boat ideas.md" }, children: [], hierarchies: [metaRow("h-meta", "Meta"), boatsHierarchy] }) as unknown as ViewNode;

/** The same wiring as `ViewsManager.validateHierarchyName`: the row's popup entries, minus the locked Disk one. */
function nameRuleFor(row: ViewNode, selfId?: string): HierarchyModalOptions["validateName"] {
	return (name) => {
		const existing = hierarchyEntriesOf(row).filter((entry) => !entry.locked);
		const check = validateHierarchyName(name, { existing, selfId, isModule: row.type === "unit" && row.ref?.kind === "folder" });
		return check.valid ? null : check.message;
	};
}

interface Opened {
	modal: any;
	submit: ReturnType<typeof vi.fn>;
	onClosed: ReturnType<typeof vi.fn>;
}

function openCreate(row: ViewNode = blockRow(), submit?: HierarchyModalOptions["submit"]): Opened {
	const spy = vi.fn(submit ?? (async () => null));
	const onClosed = vi.fn();
	const modal = new ApiSourceModal({} as any, null, [], () => {}, null, "", null, null, {
		mode: "create",
		name: "",
		validateName: nameRuleFor(row),
		submit: spy as HierarchyModalOptions["submit"],
		onClosed,
	});
	modal.open();
	return { modal, submit: spy, onClosed };
}

function openEdit(row: ViewNode, hierarchy: Hierarchy, submit?: HierarchyModalOptions["submit"]): Opened {
	const spy = vi.fn(submit ?? (async () => null));
	const onClosed = vi.fn();
	const modal = new ApiSourceModal({} as any, null, [], () => {}, null, "", hierarchy.csvSource ?? null, null, {
		mode: "edit",
		name: hierarchy.name,
		validateName: nameRuleFor(row, hierarchy.id),
		submit: spy as HierarchyModalOptions["submit"],
		onClosed,
	});
	modal.open();
	return { modal, submit: spy, onClosed };
}

describe("create versus edit mode", () => {
	it("create: titled 'New hierarchy', an empty name, Meta chosen, a Create button, the type dropdown open to change", () => {
		const { modal } = openCreate();
		expect(heading(modal)).toBe("New hierarchy");
		expect(nameField(modal).value).toBe("");
		expect(typeDropdown(modal).value).toBe("meta");
		expect(typeDropdown(modal).disabled).toBe(false);
		expect(button(modal, "Create")).toBeTruthy();
		expect(button(modal, "Save")).toBeUndefined();
		expect(button(modal, "Cancel")).toBeTruthy();
	});

	it("G1: the type dropdown lists Meta, API, Folder, Markdown table, CSV in that order", () => {
		const { modal } = openCreate();
		expect(typeDropdown(modal).options).toEqual([
			{ value: "meta", label: "Meta" },
			{ value: "api", label: "API" },
			{ value: "folder", label: "Folder" },
			{ value: "markdown-table", label: "Markdown table" },
			{ value: "csv", label: "CSV" },
		]);
	});

	it("edit: titled 'Edit hierarchy', pre-filled with the saved name, type and config, a Save button, the type locked and Meta not offered", () => {
		const { modal } = openEdit(moduleRow(), boatsHierarchy);
		expect(heading(modal)).toBe("Edit hierarchy");
		expect(nameField(modal).value).toBe("Boats");
		expect(typeDropdown(modal).value).toBe("csv");
		expect(typeDropdown(modal).disabled).toBe(true);
		expect(typeDropdown(modal).options.map((o: { value: string }) => o.value)).toEqual(["api", "folder", "markdown-table", "csv"]);
		expect(settingNamed(modal, "CSV file").components[0].value).toBe("Notes/boats.csv");
		expect(button(modal, "Save")).toBeTruthy();
		expect(button(modal, "Create")).toBeUndefined();
		expect(button(modal, "Save").disabled).toBe(false); // the saved config is complete
	});

	it("F12: nothing but the name, the type and the type's config is on the modal (no status, depth or sort setting)", () => {
		const { modal } = openEdit(moduleRow(), boatsHierarchy);
		const names = settingNames(modal).join("|").toLowerCase();
		for (const forbidden of ["status", "depth", "sort", "remove data source", "detach"]) expect(names).not.toContain(forbidden);
		expect(settingNames(modal).slice(0, 2)).toEqual(["Name", "Type"]);
	});
});

describe("Meta shows only the name; each sourced type shows its own Data source settings under it", () => {
	it("Meta: only the name and the type, and Create is enabled (the name is checked on click)", () => {
		const { modal } = openCreate();
		expect(settingNames(modal)).toEqual(["Name", "Type"]);
		expect(button(modal, "Create").disabled).toBe(false);
	});

	it.each([
		["api", "URL"],
		["folder", "Folder"],
		["markdown-table", "Markdown file"],
		["csv", "CSV file"],
	])("%s: its settings (%s) appear under the name and type, Create stays disabled while they are incomplete, and Meta takes them away again", (type, firstSetting) => {
		const { modal } = openCreate();
		typeDropdown(modal).select(type);
		const names = settingNames(modal);
		expect(names.slice(0, 2)).toEqual(["Name", "Type"]);
		expect(names).toContain(firstSetting);
		expect(names.length).toBeGreaterThan(2);
		expect(button(modal, "Create").disabled).toBe(true);
		expect(typeDropdown(modal).value).toBe(type);

		typeDropdown(modal).select("meta");
		expect(settingNames(modal)).toEqual(["Name", "Type"]);
		expect(button(modal, "Create").disabled).toBe(false);
	});

	it("each type shows only its own settings, never another type's", () => {
		const { modal } = openCreate();
		const own: Record<string, string> = { api: "URL", folder: "Folder", "markdown-table": "Markdown file", csv: "CSV file" };
		for (const type of Object.keys(own)) {
			typeDropdown(modal).select(type);
			for (const [other, setting] of Object.entries(own)) {
				if (other !== type) expect(settingNames(modal)).not.toContain(setting);
			}
		}
	});

	it("the name typed survives a change of type", () => {
		const { modal } = openCreate();
		nameField(modal).type("Boats");
		typeDropdown(modal).select("csv");
		typeDropdown(modal).select("api");
		typeDropdown(modal).select("meta");
		expect(nameField(modal).value).toBe("Boats");
	});

	it("canSave follows the type's own rules: a Folder path enables Create; '/' and '.' do not (F6)", () => {
		const { modal } = openCreate();
		typeDropdown(modal).select("folder");
		for (const typed of ["", "/", ".", "./"]) {
			settingNamed(modal, "Folder").components[0].type(typed);
			expect(button(modal, "Create").disabled).toBe(true);
		}
		settingNamed(modal, "Folder").components[0].type("Projects");
		expect(button(modal, "Create").disabled).toBe(false);
	});
});

describe("the name rule on Create and Save (G1, E6), one table", () => {
	const create: [string, string, ViewNode, string | null][] = [
		["empty", "", moduleRow(), "Enter a name"],
		["blank", "   ", moduleRow(), "Enter a name"],
		["taken", "Meta", moduleRow(), "already has a hierarchy called 'Meta'"],
		["taken, another hierarchy", "Boats", moduleRow(), "already has a hierarchy called 'Boats'"],
		["taken by case alone", "meta", moduleRow(), "already has a hierarchy called 'meta'"],
		["taken by case and padding", "  BOATS ", moduleRow(), "already has a hierarchy called 'BOATS'"],
		["'Disk' on a module", "Disk", moduleRow(), "reserved"],
		["'disk' on a module, by case", "disk", moduleRow(), "reserved"],
		["too long", "x".repeat(81), moduleRow(), "too long"],
		["'Disk' on a block", "Disk", blockRow(), null],
		["'disk' on a block", "disk", blockRow(), null],
		["a new name", "Example 2", moduleRow(), null],
		["a new name, padded", "  Example 2  ", blockRow(), null],
	];

	it.each(create)("create: %s (%j)", async (_label, typed, row, refusal) => {
		const { modal, submit, onClosed } = openCreate(row);
		nameField(modal).type(typed);
		button(modal, "Create").simulateClick();
		await flush();
		if (refusal !== null) {
			expect(messageText(modal)).toContain(refusal);
			expect(submit).not.toHaveBeenCalled(); // nothing is made
			expect(onClosed).not.toHaveBeenCalled(); // the modal stays open
			expect(nameField(modal).value).toBe(typed); // and keeps what was typed
			expect(typeDropdown(modal).value).toBe("meta");
		} else {
			expect(submit).toHaveBeenCalledTimes(1);
			expect(submit.mock.calls[0][0]).toEqual({ type: "meta", name: typed.trim() });
			expect(onClosed).toHaveBeenCalledTimes(1);
		}
	});

	const edit: [string, string, ViewNode, string | null][] = [
		["its own name, unchanged", "Boats", moduleRow(), null],
		["its own name, by case alone", "BOATS", moduleRow(), null],
		["its own name, padded", " Boats ", moduleRow(), null],
		["a new name", "Fleet", moduleRow(), null],
		["empty", "", moduleRow(), "Enter a name"],
		["another hierarchy's name", "Meta", moduleRow(), "already has a hierarchy called 'Meta'"],
		["another hierarchy's name by case ('meta' beside 'Meta')", "meta", moduleRow(), "already has a hierarchy called 'meta'"],
		["'Disk' on a module", "Disk", moduleRow(), "reserved"],
		["'Disk' on a block", "Disk", blockRow(), null],
	];

	it.each(edit)("edit (Boats): %s (%j)", async (_label, typed, row, refusal) => {
		const { modal, submit, onClosed } = openEdit(row, boatsHierarchy);
		nameField(modal).type(typed);
		button(modal, "Save").simulateClick();
		await flush();
		if (refusal !== null) {
			expect(messageText(modal)).toContain(refusal);
			expect(submit).not.toHaveBeenCalled();
			expect(onClosed).not.toHaveBeenCalled();
			expect(nameField(modal).value).toBe(typed);
		} else {
			expect(submit).toHaveBeenCalledTimes(1);
			expect(submit.mock.calls[0][0]).toMatchObject({ type: "csv", name: typed.trim(), source: BOATS_CSV });
			expect(onClosed).toHaveBeenCalledTimes(1);
		}
	});

	it("Edit's own name never clashes with itself, but the same name typed on Create does", async () => {
		const row = moduleRow();
		const edited = openEdit(row, boatsHierarchy);
		button(edited.modal, "Save").simulateClick(); // name untouched
		await flush();
		expect(edited.submit).toHaveBeenCalledTimes(1);

		const created = openCreate(row);
		nameField(created.modal).type("Boats");
		button(created.modal, "Create").simulateClick();
		await flush();
		expect(created.submit).not.toHaveBeenCalled();
		expect(messageText(created.modal)).toContain("already has a hierarchy called 'Boats'");
	});

	it("a refusal is cleared as soon as the name is typed again", async () => {
		const { modal } = openCreate(moduleRow());
		nameField(modal).type("Meta");
		button(modal, "Create").simulateClick();
		await flush();
		expect(messageText(modal)).not.toBe("");
		nameField(modal).type("Meta 2");
		expect(messageText(modal)).toBe("");
	});

	it("a sourced type with incomplete settings keeps Create disabled, so nothing is submitted", async () => {
		const { modal, submit } = openCreate(moduleRow());
		typeDropdown(modal).select("csv");
		nameField(modal).type("Example 2");
		button(modal, "Create").simulateClick();
		await flush();
		expect(submit).not.toHaveBeenCalled();
	});
});

describe("submit: a late answer, a failure, and a second click", () => {
	it("an answer from submit keeps the modal open with that reason and what was typed", async () => {
		const { modal, onClosed } = openCreate(blockRow(), async () => "HTTP 500");
		nameField(modal).type("Apps");
		button(modal, "Create").simulateClick();
		await flush();
		expect(messageText(modal)).toBe("HTTP 500");
		expect(onClosed).not.toHaveBeenCalled();
		expect(nameField(modal).value).toBe("Apps");
		expect(button(modal, "Create").disabled).toBe(false); // can be pressed again
	});

	it("a submit that throws shows its message instead of closing", async () => {
		const { modal, onClosed } = openCreate(blockRow(), async () => {
			throw new Error("disk full");
		});
		nameField(modal).type("Apps");
		button(modal, "Create").simulateClick();
		await flush();
		expect(messageText(modal)).toBe("disk full");
		expect(onClosed).not.toHaveBeenCalled();
	});

	it("pressing Create twice quickly submits once", async () => {
		let release: (answer: string | null) => void = () => {};
		const { modal, submit, onClosed } = openCreate(blockRow(), () => new Promise((resolve) => (release = resolve)));
		nameField(modal).type("Apps");
		button(modal, "Create").simulateClick();
		expect(button(modal, "Create").disabled).toBe(true);
		button(modal, "Create").simulateClick();
		(modal as any).save(); // the click handler's own entry, even if the disabled gate were bypassed
		await flush();
		expect(submit).toHaveBeenCalledTimes(1);
		release(null);
		await flush();
		expect(submit).toHaveBeenCalledTimes(1);
		expect(onClosed).toHaveBeenCalledTimes(1);
	});

	it("a modal closed while submit runs reports the closed state to submit and is not closed again", async () => {
		let release: (answer: string | null) => void = () => {};
		let isOpen: () => boolean = () => true;
		const { modal, onClosed } = openCreate(blockRow(), (_result: HierarchyModalResult, open) => {
			isOpen = open;
			return new Promise((resolve) => (release = resolve));
		});
		nameField(modal).type("Apps");
		button(modal, "Create").simulateClick();
		expect(isOpen()).toBe(true);
		modal.close();
		expect(isOpen()).toBe(false);
		release(null);
		await flush();
		expect(onClosed).toHaveBeenCalledTimes(1);
	});

	it("Cancel closes without submitting", async () => {
		const { modal, submit, onClosed } = openCreate(blockRow());
		nameField(modal).type("Apps");
		button(modal, "Cancel").simulateClick();
		await flush();
		expect(submit).not.toHaveBeenCalled();
		expect(onClosed).toHaveBeenCalledTimes(1);
	});
});
