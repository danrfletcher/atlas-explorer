import { describe, expect, it } from "vitest";
import { SourcePromoter, type SourcePromoteConnection } from "../../src/source-promote";
import { parseRemoteSourceRow } from "../../src/remote-model";
import type { NameDialogOptions } from "../../src/name-dialog";
import type { RemoteParentLinks } from "../../src/source-roots";
import type { TephraCallResult, TephraSource } from "../../src/tephra-client";
import type { TephraSnapshot } from "../../src/tephra-connection";
import { fixture } from "../remote-fixtures";

// PR-12 (G6) and PR-2 (F6): the action. One editable Source name dialog (local and remote folders alike), one call,
// nothing queued, a refusal in Tephra's words, and the guards.

const remoteRow = (name: string, kind: "github" | "drive", path: string): TephraSource => ({
	name,
	path,
	status: "online",
	remote: parseRemoteSourceRow(fixture(kind === "github" ? "source-list-row-github-active" : "source-list-row-drive-active").row)!,
});

const SOURCES: TephraSnapshot["sources"] = [
	{ name: "tephra", path: "/dev/Tephra", status: "online" },
	{ name: "tephrad", path: "/dev/Tephra/crates/tephrad", status: "online" },
	remoteRow("github", "github", "github:@account"),
	remoteRow("drive", "drive", "drive:@drive"),
	remoteRow("atlas", "github", "github:danrfletcher/atlas"),
];
const ATLAS_LINK: RemoteParentLinks = { atlas: { parent: "github", folder: "danrfletcher/atlas" } };

/** What the dialog's user does with the options the promoter opened it with: type, submit, and read what is shown. */
type Script = (options: NameDialogOptions, dialog: Dialog) => Promise<string | null>;
interface Dialog {
	/** Types `name` (validated as the dialog does on each keystroke) and confirms: the refusal shown, or null when it closed. */
	confirm(name: string): Promise<string | null>;
	validate(name: string): { valid: true } | { valid: false; message: string };
}

function rig(options: { state?: "online" | "offline"; answer?: (method: string, params: unknown) => Promise<TephraCallResult>; confirm?: boolean; hold?: Promise<void>; script?: Script; sources?: TephraSnapshot["sources"]; links?: RemoteParentLinks; entries?: string[] } = {}) {
	const calls: Array<{ method: string; params: unknown }> = [];
	const notices: string[] = [];
	const confirms: string[] = [];
	const dialogs: NameDialogOptions[] = [];
	const shown: Array<string | null> = [];
	let checks = 0;
	let state = options.state ?? "online";
	let links: RemoteParentLinks = options.links ?? {};
	const linkWrites: RemoteParentLinks[] = [];
	const sources = options.sources ?? SOURCES;
	const connection: SourcePromoteConnection = {
		getSnapshot: () => ({ state, checked: true, sources: state === "online" ? sources : [] }) as TephraSnapshot,
		call: async (method, params) => {
			calls.push({ method, params });
			return options.answer ? options.answer(method, params) : ({ ok: true, result: { status: "applied", deferred: 0 } } as TephraCallResult);
		},
		requestCheck: () => void (checks += 1),
	};
	const promoter = new SourcePromoter({
		getConnection: () => connection,
		getVaultPath: () => "/Users/dan/Vault",
		confirm: async (message) => {
			confirms.push(message);
			if (options.hold) await options.hold;
			return options.confirm ?? true;
		},
		openNameDialog: async (opened) => {
			dialogs.push(opened);
			if (options.hold) await options.hold;
			const dialog: Dialog = {
				validate: (name) => opened.validate!(name),
				confirm: async (name) => {
					const check = opened.validate!(name);
					if (!check.valid) return check.message; // the Make source button is disabled: nothing is submitted
					const refusal = await opened.onSubmit!(name);
					shown.push(refusal);
					return refusal;
				},
			};
			if (options.confirm === false) return null; // Cancel
			const script: Script = options.script ?? (async (o, d) => ((await d.confirm(o.initialValue)) === null ? o.initialValue : null));
			return script(opened, dialog);
		},
		fs: { readdir: async () => options.entries ?? [] },
		getRemoteParents: () => links,
		setRemoteParents: (next) => {
			links = next;
			linkWrites.push(next);
		},
		notify: (message) => void notices.push(message),
	});
	return { promoter, calls, notices, confirms, dialogs, shown, linkWrites, links: () => links, checks: () => checks, setState: (s: "online" | "offline") => void (state = s) };
}

describe("makeOwnSource", () => {
	it("one dialog, then one source.promote { name, root } with the absolute path; then a source-list check", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.dialogs).toHaveLength(1);
		expect(r.confirms).toEqual([]); // the read-only confirm is gone
		expect(r.calls).toEqual([{ method: "source.promote", params: { name: "docs", root: "/dev/Tephra/docs" } }]);
		expect(r.checks()).toBe(1);
		expect(r.notices).toEqual([]);
	});

	it("the dialog is the shared editable one: static prompt, `Source name` label, `Make source`, the slug pre-filled", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Sources/tephra/Tephra Docs");
		expect(r.dialogs[0]).toMatchObject({
			title: "Make its own source",
			prompt: 'Make "Tephra Docs" its own source? It will be hidden in tephra.',
			fieldLabel: "Source name",
			confirmLabel: "Make source",
			initialValue: "tephra-docs",
		});
	});

	it("the edited name is what is sent", async () => {
		const r = rig({ script: async (_o, d) => ((await d.confirm("my-docs")) === null ? "my-docs" : null) });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.calls[0].params).toEqual({ name: "my-docs", root: "/dev/Tephra/docs" });
	});

	it("a vault folder is sent with the vault's own path in front, and says it is hidden in the vault", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Projects/Gamma");
		expect(r.calls[0].params).toEqual({ name: "gamma", root: "/Users/dan/Vault/Projects/Gamma" });
		expect(r.dialogs[0].prompt).toContain("hidden in the vault");
	});

	it("a colliding vault folder starts as notes-<slug>; a colliding folder of a source as <source>-<slug>", async () => {
		const vault = rig({ entries: ["whoop"], sources: [...SOURCES, { name: "whoop", path: "/dev/Whoop", status: "online" }] });
		await vault.promoter.makeOwnSource("Projects/Whoop");
		expect(vault.dialogs[0].initialValue).toBe("notes-whoop");
		const inSource = rig({ sources: [...SOURCES, { name: "docs", path: "/dev/docs", status: "online" }] });
		await inSource.promoter.makeOwnSource("Sources/tephra/Docs");
		expect(inSource.dialogs[0].initialValue).toBe("tephra-docs");
	});

	it("the name is checked live, against the sources listed now and the entries of Sources/", async () => {
		const r = rig({ entries: ["tephra", "stray"], script: async () => null });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		const validate = r.dialogs[0].validate!;
		expect(validate("docs")).toEqual({ valid: true });
		expect(validate("TEPHRAD")).toMatchObject({ valid: false, message: "A source named tephrad already exists" });
		expect(validate("Stray")).toMatchObject({ valid: false, message: "Sources/stray already exists in the vault" });
		expect(validate("notes")).toMatchObject({ valid: false });
	});

	it.each([
		["", "Enter a name"],
		["my docs", "A source name can't contain a space"],
		["a/b", 'A source name can\'t contain "/"'],
		["@docs", 'A source name can\'t contain "@"'],
		["a:b", 'A source name can\'t contain ":"'],
		["a*b", 'A source name can\'t contain "*"'],
		["x".repeat(200), "A source name must be under 200 bytes long"],
		[".", '"." can\'t be used as a source name'],
		["..", '".." can\'t be used as a source name'],
		["__proto__", '"__proto__" can\'t be used as a source name'],
		["café", undefined],
	])("a name that breaks a syntax rule (%j) is refused in the dialog and nothing is sent", async (name, message) => {
		const r = rig({ script: async (_o, d) => (await d.confirm(name), null) });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.calls).toEqual([]);
		expect(r.shown).toEqual([]); // `onSubmit` never ran: the button is disabled
		const check = r.dialogs[0].validate!(name);
		expect(check.valid).toBe(false);
		if (message !== undefined) expect((check as { message: string }).message).toBe(message);
	});

	it("a double collision opens on <source>-<slug> with the clash shown, and nothing is sent until the name is changed", async () => {
		const sources = [...SOURCES, { name: "docs", path: "/dev/docs", status: "online" as const }, { name: "tephra-docs", path: "/dev/td", status: "online" as const }];
		const r = rig({
			sources,
			script: async (o, d) => {
				expect(o.initialValue).toBe("tephra-docs");
				expect(await d.confirm(o.initialValue)).toBe("A source named tephra-docs already exists");
				expect(r.calls).toEqual([]);
				return (await d.confirm("tephra-docs-2")) === null ? "tephra-docs-2" : null;
			},
		});
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.calls).toEqual([{ method: "source.promote", params: { name: "tephra-docs-2", root: "/dev/Tephra/docs" } }]);
	});

	it("Cancel sends nothing", async () => {
		const r = rig({ confirm: false });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.dialogs).toHaveLength(1);
		expect(r.calls).toEqual([]);
		expect(r.checks()).toBe(0);
		expect(r.notices).toEqual([]);
		expect(r.promoter.isBusy()).toBe(false);
	});

	it("Tephra offline: no dialog is opened, nothing is sent or queued, the user is told", async () => {
		const r = rig({ state: "offline" });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.dialogs).toEqual([]);
		expect(r.calls).toEqual([]);
		expect(r.notices).toEqual(["Atlas: Tephra isn't running."]);
	});

	it("Tephra going away while the dialog is open: confirming is refused inside the dialog, nothing is sent, and it stays open to retry", async () => {
		const r = rig({
			script: async (o, d) => {
				r.setState("offline");
				expect(await d.confirm(o.initialValue)).toBe("Tephra isn't running");
				r.setState("online");
				return (await d.confirm(o.initialValue)) === null ? o.initialValue : null;
			},
		});
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.calls).toHaveLength(1); // only the retry, once Tephra was back
		expect(r.notices).toEqual([]);
	});

	it("a refusal is shown inside the dialog in Tephra's sentence, the typed name stays, and nothing else happens; a retry goes out", async () => {
		let n = 0;
		const r = rig({
			answer: async () => (n++ === 0 ? ({ ok: false, error: { kind: "rpc", message: 'Tephra error: the name "docs" is taken by the source "docs"' } } as TephraCallResult) : ({ ok: true, result: { status: "applied", deferred: 0 } } as TephraCallResult)),
			script: async (_o, d) => {
				expect(await d.confirm("docs")).toBe('the name "docs" is taken by the source "docs"');
				expect(r.checks()).toBe(0);
				expect(r.notices).toEqual([]);
				expect(r.promoter.isBusy()).toBe(true); // the dialog is still open
				expect(await d.confirm("docs-2")).toBeNull();
				return "docs-2";
			},
		});
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.calls.map((c) => (c.params as { name: string }).name)).toEqual(["docs", "docs-2"]);
		expect(r.checks()).toBe(1);
		expect(r.promoter.isBusy()).toBe(false);
	});

	it("no answer at all (Tephra stopped between the check and the call) is the same inline refusal, in Atlas's words", async () => {
		const r = rig({ answer: async () => ({ ok: false, error: { kind: "network", message: "x" } }) as TephraCallResult, script: async (o, d) => ((await d.confirm(o.initialValue)) === "Tephra isn't running" ? null : o.initialValue) });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.shown).toEqual(["Tephra isn't running"]);
		expect(r.checks()).toBe(0);
	});

	it("a timeout closes the dialog with the notice, is not sent again, and asks for a fresh source list to see what happened", async () => {
		const r = rig({ answer: async () => ({ ok: false, error: { kind: "timeout", message: "t" } }) as TephraCallResult });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.shown).toEqual([null]); // null: the dialog closed
		expect(r.calls).toHaveLength(1);
		expect(r.checks()).toBe(1);
		expect(r.notices[0]).toContain("didn't answer in time");
	});

	it("an answer that leaves links unrewritten (deferred > 0) closes the dialog, says how many, and still refreshes", async () => {
		const r = rig({ answer: async () => ({ ok: true, result: { status: "partial", deferred: 2 } }) as TephraCallResult });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.notices[0]).toContain("2 linking files still point at the old name");
		expect(r.checks()).toBe(1);
		expect(r.calls).toHaveLength(1);
	});

	it("a status other than applied, with nothing deferred, says so", async () => {
		const r = rig({ answer: async () => ({ ok: true, result: { status: "partial", deferred: 0 } }) as TephraCallResult });
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.notices[0]).toContain("some links need a manual fix (Tephra's answer: partial)");
		expect(r.checks()).toBe(1);
	});

	it("Enter or Make source twice while the first request is out sends one source.promote", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const r = rig({ answer: async () => (await gate, { ok: true, result: { status: "applied", deferred: 0 } } as TephraCallResult), script: async (o) => (await o.onSubmit!(o.initialValue), o.initialValue) });
		// The real dialog drops a confirm while its `onSubmit` runs (its `submitting` flag); the promoter itself is not asked twice.
		const pending = r.promoter.makeOwnSource("Sources/tephra/docs");
		await new Promise((resolve) => setTimeout(resolve, 0));
		release();
		await pending;
		expect(r.calls).toHaveLength(1);
	});

	it("a second request while the dialog is open is refused, and the first completes", async () => {
		let release!: () => void;
		const r = rig({ hold: new Promise<void>((resolve) => (release = resolve)) });
		const first = r.promoter.makeOwnSource("Sources/tephra/docs");
		await new Promise((resolve) => setTimeout(resolve, 0));
		await r.promoter.makeOwnSource("Sources/tephra/other");
		await r.promoter.returnToParent("tephrad");
		expect(r.notices).toEqual(["Atlas: A source change is in progress.", "Atlas: A source change is in progress."]);
		release();
		await first;
		expect(r.calls).toHaveLength(1);
		expect(r.promoter.isBusy()).toBe(false);
	});

	it("a folder Atlas can't place on disk is not sent", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Sources/ghost/dir");
		expect(r.calls).toEqual([]);
		expect(r.dialogs).toEqual([]);
		expect(r.notices[0]).toContain("can't tell which folder on disk");
	});

	it("an unreadable Sources/ folder stops it before the dialog", async () => {
		const r = rig();
		(r.promoter as unknown as { deps: { fs: unknown } }).deps.fs = { readdir: async () => Promise.reject(Object.assign(new Error("x"), { code: "EACCES" })) };
		await r.promoter.makeOwnSource("Sources/tephra/docs");
		expect(r.dialogs).toEqual([]);
		expect(r.notices[0]).toContain("EACCES");
		expect(r.promoter.isBusy()).toBe(false);
	});
});

// PR-2 (F6): a folder of a GitHub or Drive source goes through the same dialog; Tephra gets `{ name, source, folder }`.
describe("makeOwnSource for a remote folder", () => {
	it("a repo of a whole-account GitHub source: the same dialog, one source.promote { name, source, folder }", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Sources/github/danrfletcher/zeta");
		expect(r.dialogs[0]).toMatchObject({ prompt: 'Make "zeta" its own source? It will be hidden in github.', fieldLabel: "Source name", confirmLabel: "Make source", initialValue: "zeta" });
		expect(r.calls).toEqual([{ method: "source.promote", params: { name: "zeta", source: "github", folder: "danrfletcher/zeta" } }]);
		expect(r.checks()).toBe(1);
	});

	it("a folder of a whole Drive is sent by its Drive path", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Sources/drive/My Drive/Notes/2026");
		expect(r.calls[0].params).toEqual({ name: "2026", source: "drive", folder: "My Drive/Notes/2026" });
	});

	it("E3: promoting Tephra from github when tephra exists (any case) pre-fills github-tephra", async () => {
		const r = rig({ sources: [...SOURCES, { name: "Tephra-X", path: "/x", status: "online" }, { name: "TEPHRA", path: "/dev/T", status: "online" }] });
		await r.promoter.makeOwnSource("Sources/github/danrfletcher/Tephra");
		expect(r.dialogs[0].initialValue).toBe("github-tephra");
	});

	it("a Sources/ entry that is not a source (a stray note) collides too", async () => {
		const r = rig({ entries: ["Tephra.md"].concat(["tephra"]) });
		await r.promoter.makeOwnSource("Sources/github/danrfletcher/Tephra");
		expect(r.dialogs[0].initialValue).toBe("github-tephra");
	});

	it("a promoted remote source's folder is promoted out of that source, by its path inside it", async () => {
		const r = rig({ links: ATLAS_LINK });
		await r.promoter.makeOwnSource("Sources/github/danrfletcher/atlas/docs");
		expect(r.dialogs[0].prompt).toBe('Make "docs" its own source? It will be hidden in atlas.');
		expect(r.calls[0].params).toEqual({ name: "docs", source: "atlas", folder: "docs" });
	});

	it("on success it records where the new source came from, before the source list is asked for, and writes nothing on a refusal", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Sources/github/danrfletcher/zeta");
		expect(r.links()).toEqual({ zeta: { parent: "github", folder: "danrfletcher/zeta" } });
		const refused = rig({ answer: async () => ({ ok: false, error: { kind: "rpc", message: "Tephra error: no" } }) as TephraCallResult });
		await refused.promoter.makeOwnSource("Sources/github/danrfletcher/zeta");
		expect(refused.linkWrites).toEqual([]);
		const local = rig();
		await local.promoter.makeOwnSource("Sources/tephra/docs");
		expect(local.linkWrites).toEqual([]); // a local folder needs no record: its parent is read from the roots
	});

	it("a refusal stays in the dialog with the typed name, and the retry records the link under the new name", async () => {
		let n = 0;
		const r = rig({
			answer: async () => (n++ === 0 ? ({ ok: false, error: { kind: "rpc", message: "Tephra error: the repo has queued uploads" } } as TephraCallResult) : ({ ok: true, result: { status: "applied", deferred: 0 } } as TephraCallResult)),
			script: async (_o, d) => ((await d.confirm("zeta")) === "the repo has queued uploads" && (await d.confirm("zeta-2")) === null ? "zeta-2" : null),
		});
		await r.promoter.makeOwnSource("Sources/github/danrfletcher/zeta");
		expect(r.links()).toEqual({ "zeta-2": { parent: "github", folder: "danrfletcher/zeta" } });
	});

	it("a remote source's own top folder is not a folder to promote", async () => {
		const r = rig();
		await r.promoter.makeOwnSource("Sources/github");
		expect(r.calls).toEqual([]);
	});
});

describe("returnToParent", () => {
	it("one confirm, then one source.unpromote { name }", async () => {
		const r = rig();
		await r.promoter.returnToParent("tephrad");
		expect(r.confirms[0]).toContain("Return tephrad to tephra?");
		expect(r.calls).toEqual([{ method: "source.unpromote", params: { name: "tephrad" } }]);
		expect(r.checks()).toBe(1);
	});

	it("a top-level or unknown source is not sent", async () => {
		const r = rig();
		await r.promoter.returnToParent("tephra");
		await r.promoter.returnToParent("ghost");
		expect(r.calls).toEqual([]);
		expect(r.confirms).toEqual([]);
	});

	it("Cancel sends nothing; a refusal is Tephra's sentence", async () => {
		const cancelled = rig({ confirm: false });
		await cancelled.promoter.returnToParent("tephrad");
		expect(cancelled.calls).toEqual([]);
		const refused = rig({ answer: async () => ({ ok: false, error: { kind: "rpc", message: "Tephra error: the source \"tephrad\" is offline" } }) as TephraCallResult });
		await refused.promoter.returnToParent("tephrad");
		expect(refused.notices).toEqual(["Atlas: couldn't return tephrad to its parent: the source \"tephrad\" is offline."]);
	});

	it("offline: nothing is sent", async () => {
		const r = rig({ state: "offline" });
		await r.promoter.returnToParent("tephrad");
		expect(r.calls).toEqual([]);
		expect(r.notices).toEqual(["Atlas: Tephra isn't running."]);
	});
});
