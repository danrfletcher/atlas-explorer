import { beforeEach, describe, expect, it, vi } from "vitest";
import { Notice } from "obsidian";
import { cacheSummary, renderCacheLimitSection, renderRemoteSourceRows } from "../../src/settings-remote";
import { parseRemoteSourceRow } from "../../src/remote-model";
import { parseTephraSources, type TephraSource } from "../../src/tephra-client";
import { answerOf, fixture, recordingCaller } from "../remote-fixtures";
import type { RemoteServices } from "../../src/remote-services";

interface Fake {
	name: string;
	desc: string;
	text?: { value: string; placeholder: string; input: HTMLInputElement };
	toggle?: {
		value: boolean;
		disabled: boolean;
		onChange?: (v: boolean) => unknown;
		/** What the last change callback returned (Obsidian discards it; a test awaits it). */
		pending?: unknown;
		/** How many times the change callback ran, from a click or from `setValue`. */
		changes: number;
		/** A user clicking the control: nothing when it is disabled, else the value changes. */
		click: (v: boolean) => Promise<unknown>;
	};
	cls: string[];
}
const settings: Fake[] = [];

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<typeof import("obsidian")>();
	class FakeSetting {
		private row: Fake = { name: "", desc: "", cls: [] };
		constructor(public containerEl: HTMLElement) {
			settings.push(this.row);
		}
		setName(n: string) {
			this.row.name = n;
			return this;
		}
		setDesc(d: string) {
			this.row.desc = d;
			return this;
		}
		setHeading() {
			return this;
		}
		setClass(c: string) {
			this.row.cls.push(c);
			return this;
		}
		addText(cb: (t: unknown) => void) {
			const input = this.containerEl.createEl("input", { type: "text" });
			const text = { value: "", placeholder: "", input };
			this.row.text = text;
			cb({
				inputEl: input,
				setPlaceholder: (p: string) => ((text.placeholder = p), undefined),
				setValue: (v: string) => ((text.value = v), (input.value = v), undefined),
				getValue: () => input.value,
			});
			return this;
		}
		addToggle(cb: (t: unknown) => void) {
			// Like Obsidian's `ToggleComponent`: `setValue` runs the change callback whenever the value changes,
			// whoever set it (a click or the plugin's own code), and the callback's result is dropped.
			const toggle: NonNullable<Fake["toggle"]> = {
				value: false,
				disabled: false,
				changes: 0,
				click: async (v) => {
					if (toggle.disabled) return;
					api.setValue(v);
					await toggle.pending;
				},
			};
			this.row.toggle = toggle;
			const api = {
				setValue: (v: boolean) => {
					if (toggle.value === v) return api;
					toggle.value = v;
					if (toggle.onChange) {
						toggle.changes++;
						toggle.pending = toggle.onChange(v);
					}
					return api;
				},
				setDisabled: (v: boolean) => ((toggle.disabled = v), api),
				onChange: (fn: (v: boolean) => unknown) => ((toggle.onChange = fn), api),
			};
			cb(api);
			return this;
		}
	}
	return { ...actual, Setting: FakeSetting };
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const services = (answers: Parameters<typeof recordingCaller>[0]) => {
	const caller = recordingCaller(answers);
	const refresh = vi.fn();
	return { caller, refresh, svc: { caller, refresh } as unknown as RemoteServices };
};
const row = (name: string) => settings.find((s) => s.name === name)!;

beforeEach(() => {
	settings.length = 0;
	Notice.reset();
	document.body.innerHTML = "";
});

describe("the cache limit (G15)", () => {
	it("reads cache.status: the limit in the field and the cache in use under it", async () => {
		const { svc, caller } = services({ "cache.status": answerOf("cache-status") });
		const el = document.body.createDiv();
		renderCacheLimitSection(el, svc);
		await flush();
		expect(caller.calls).toEqual([{ method: "cache.status", params: {} }]);
		expect(row("Cache limit").text!.input.value).toBe("10 GB");
		expect(el.querySelector(".atlas-remote-cache-summary")!.textContent).toBe("83 B downloaded of the 10 GB limit");
	});

	it("a valid limit is written through cache.set_limit and the summary follows Tephra's answer", async () => {
		const { svc, caller } = services({ "cache.status": answerOf("cache-status"), "cache.set_limit": answerOf("cache-set-limit") });
		const el = document.body.createDiv();
		renderCacheLimitSection(el, svc);
		await flush();
		const input = row("Cache limit").text!.input;
		input.value = "5 GB";
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
		await flush();
		expect(caller.calls.at(-1)).toEqual({ method: "cache.set_limit", params: { limit: "5 GB" } });
		const acknowledged = fixture("cache-set-limit").response.result;
		expect(input.value).toBe(acknowledged.limit);
		expect(el.querySelector(".atlas-remote-cache-error")!.classList.contains("atlas-hidden")).toBe(true);
	});

	it("bad_limit: Tephra's message is shown and the old limit stays", async () => {
		const { svc, caller } = services({ "cache.status": answerOf("cache-status"), "cache.set_limit": answerOf("cache-set-limit-refused-bad-limit") });
		const el = document.body.createDiv();
		renderCacheLimitSection(el, svc);
		await flush();
		const input = row("Cache limit").text!.input;
		input.value = "abc";
		input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
		await flush();
		expect(caller.calls.filter((c) => c.method === "cache.set_limit")).toEqual([{ method: "cache.set_limit", params: { limit: "abc" } }]);
		const tephraMessage = fixture("cache-set-limit-refused-bad-limit").response.error.message;
		const shown = el.querySelector(".atlas-remote-cache-error")!;
		expect(shown.classList.contains("atlas-hidden")).toBe(false);
		expect(shown.textContent).toContain(tephraMessage);
		expect(input.value).toBe("10 GB");
		expect(el.querySelector(".atlas-remote-cache-summary")!.textContent).toContain("of the 10 GB limit");
	});

	it("leaving the field alone, or blank, sends nothing", async () => {
		const { svc, caller } = services({ "cache.status": answerOf("cache-status") });
		const el = document.body.createDiv();
		renderCacheLimitSection(el, svc);
		await flush();
		const input = row("Cache limit").text!.input;
		input.dispatchEvent(new Event("blur"));
		input.value = "  ";
		input.dispatchEvent(new Event("blur"));
		await flush();
		expect(caller.calls.map((c) => c.method)).toEqual(["cache.status"]);
	});

	it("Tephra's warning (pins past the limit) is shown", async () => {
		const { svc } = services({ "cache.status": { ok: true, result: { ...fixture("cache-status").response.result, over_limit: true, warning: "pinned files take 12 GB" } } });
		const el = document.body.createDiv();
		renderCacheLimitSection(el, svc);
		await flush();
		expect(el.querySelector(".atlas-remote-cache-warning")!.textContent).toBe("pinned files take 12 GB");
		expect(el.querySelector(".atlas-remote-cache-summary")!.textContent).toContain("over the limit");
	});

	it("summary text", () => {
		expect(cacheSummary({ limit: "5 GB", limitBytes: 5e9, cacheBytes: 2.5e9, overLimit: false, warning: null })).toBe("2.5 GB downloaded of the 5 GB limit");
	});
});

describe("the per-source row", () => {
	const source = (rowName: string, over: Partial<Record<string, unknown>> = {}): TephraSource => parseTephraSources([{ ...fixture(rowName).row, ...over }])[0];

	it("the cache flag is on for a new remote source (Tephra's default), also when the row carries no flag", () => {
		const added = fixture("source-add-github").response.result;
		expect(parseRemoteSourceRow({ name: added.name, path: `github:${added.repo}`, kind: "github", repo: added.repo, status: "indexing" })!.cache).toBe(true);
		expect(source("source-list-row-github-active").remote!.cache).toBe(true);
		expect(source("source-list-row-drive-active").remote!.cache).toBe(true);
	});

	it("the toggle mirrors the flag, and a change goes through source.set_cache", async () => {
		const { svc, caller, refresh } = services({ "source.set_cache": answerOf("source-set-cache") });
		const card = document.body.createDiv();
		renderRemoteSourceRows(card, source("source-list-row-github-active"), true, svc);
		const t = row("Cache downloaded files").toggle!;
		expect(t.value).toBe(true);
		await t.click(false);
		expect(caller.calls).toEqual([{ method: "source.set_cache", params: { name: "github-atlas", cache: false } }]);
		expect(t.value).toBe(false);
		expect(refresh).toHaveBeenCalled();
		expect(t.disabled).toBe(false); // free again for the next change
	});

	const refused = { ok: false, error: { kind: "rpc", message: "Tephra error: no", code: -32011, data: { reason: "not_remote" } } } as const;

	it("a refusal puts the toggle back and says why, and the put-back is not a second change", async () => {
		const { svc, caller } = services({ "source.set_cache": refused });
		const card = document.body.createDiv();
		renderRemoteSourceRows(card, source("source-list-row-github-active"), true, svc);
		const t = row("Cache downloaded files").toggle!;
		await t.click(false);
		expect(t.value).toBe(true);
		expect(Notice.instances.at(-1)!.message).toContain("couldn't change caching for github-atlas");
		// The rollback ran the change callback again (as Obsidian's `setValue` does); it must have sent nothing.
		expect(t.changes).toBe(2);
		expect(caller.calls).toEqual([{ method: "source.set_cache", params: { name: "github-atlas", cache: false } }]);
		expect(Notice.instances).toHaveLength(1);
		expect(t.disabled).toBe(false);
	});

	it("Tephra unreachable: one request and one notice, not a loop of both", async () => {
		const { svc, caller } = services({ "source.set_cache": { ok: false, error: { kind: "network", message: "Tephra is unreachable" } } });
		const card = document.body.createDiv();
		renderRemoteSourceRows(card, source("source-list-row-github-active"), true, svc);
		const t = row("Cache downloaded files").toggle!;
		await t.click(false);
		await flush();
		expect(caller.calls).toHaveLength(1);
		expect(Notice.instances).toHaveLength(1);
		expect(t.value).toBe(true);
	});

	it("the toggle is disabled while Tephra answers, so a second click sends nothing; it is enabled again after", async () => {
		let answer!: () => void;
		const held = new Promise<void>((resolve) => (answer = resolve));
		const { svc, caller } = services({ "source.set_cache": async () => (await held, answerOf("source-set-cache")) });
		const card = document.body.createDiv();
		renderRemoteSourceRows(card, source("source-list-row-github-active"), true, svc);
		const t = row("Cache downloaded files").toggle!;
		const first = t.click(false);
		expect(t.disabled).toBe(true);
		await t.click(true); // ignored: the control is disabled
		expect(caller.calls).toHaveLength(1);
		answer();
		await first;
		expect(t.disabled).toBe(false);
		expect(t.value).toBe(false);
	});

	it("offline the toggle is disabled and the counts are gone", () => {
		const { svc } = services({});
		const card = document.body.createDiv();
		renderRemoteSourceRows(card, source("source-list-row-github-not-pushed"), false, svc);
		expect(row("Cache downloaded files").toggle!.disabled).toBe(true);
		expect(row("Cache downloaded files").toggle!.changes).toBe(0); // drawing it is not a change
		expect(card.textContent).not.toContain("not pushed");
	});

	it("shows the status and the counts online, and the auth command when auth is required", () => {
		const { svc } = services({});
		const card = document.body.createDiv();
		renderRemoteSourceRows(card, source("source-list-row-github-not-pushed"), true, svc);
		expect(card.textContent).toContain("1 change not pushed");
		const auth = document.body.createDiv();
		renderRemoteSourceRows(auth, source("source-list-row-github-auth-required"), true, svc);
		expect(auth.textContent).toContain("tephractl auth github");
	});

	it("a local source and the vault row get no such rows", () => {
		const { svc } = services({});
		const card = document.body.createDiv();
		const local = parseTephraSources([{ name: "whoop", path: "/Users/dan/whoop", status: "online" }])[0];
		renderRemoteSourceRows(card, local, true, svc);
		expect(settings).toEqual([]);
		expect(card.children.length).toBe(0);
	});
});
