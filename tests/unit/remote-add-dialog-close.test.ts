import { afterEach, describe, expect, it, vi } from "vitest";
import AtlasPlugin from "../../src/main";
import * as addModal from "../../src/remote-add-modal";
import { closeRemoteAddDialog, openRemoteAddDialog } from "../../src/remote-add-modal";
import { App } from "../mocks/obsidian";

// PR-13 (G16, AGENTS.md "close any open modal"): the Add GitHub / Add Google Drive dialog keeps the
// connection it was opened with, so it must not outlive the plugin or the Tephra toggle. The dialog is the real
// `RemoteAddModal`; the plugin is the real class built without `onload`, and `onunload` / `setTephraEnabled` the real methods.

type P = AtlasPlugin & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

afterEach(() => {
	closeRemoteAddDialog();
	document.body.innerHTML = "";
});

function openDialog(kind: "github" | "drive" = "github", validateName: (name: string) => string | null = () => null) {
	const onSubmit = vi.fn<(values: { name: string }) => Promise<string | null>>(async () => null);
	openRemoteAddDialog(new App() as never, { kind, validateName, onSubmit });
	return { onSubmit, dialog: () => document.body.querySelector(".modal-container") };
}

const input = () => document.body.querySelector<HTMLInputElement>("input")!;
const addBtn = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Add")!;
const message = () => document.body.querySelector<HTMLElement>(".atlas-name-message")!;
const type = (value: string) => {
	input().value = value;
	input().dispatchEvent(new Event("input"));
};
const enter = (init: KeyboardEventInit = {}) => {
	const evt = new KeyboardEvent("keydown", { key: "Enter", cancelable: true, ...init });
	input().dispatchEvent(evt);
	return evt;
};
const flush = () => new Promise((r) => setTimeout(r, 0));

function plugin(): P {
	const p = Object.create(AtlasPlugin.prototype) as P;
	p.folderLiveRefresh = { cancelAll: vi.fn() };
	p.persistDebounced = undefined;
	p.graduation = undefined;
	p.app = {} as never;
	p.linkSuggest = undefined as never;
	return p;
}

describe("the Add GitHub / Add Google Drive dialog: close", () => {
	it.each(["github", "drive"] as const)("%s: plugin unload closes it, and nothing is sent afterwards", (kind) => {
		const { onSubmit, dialog } = openDialog(kind);
		expect(dialog()).not.toBeNull();
		plugin().onunload();
		expect(dialog()).toBeNull();
		expect(onSubmit).not.toHaveBeenCalled();
		// and a new one can be opened: the closed one no longer holds the single slot
		const again = openDialog(kind);
		expect(again.dialog()).not.toBeNull();
	});

	it("turning the Tephra toggle off closes it in the same tick, before the teardown has finished", async () => {
		const { onSubmit, dialog } = openDialog();
		const p = plugin();
		let release: () => void = () => {};
		p.tephraController = { getConnection: () => null, setEnabled: vi.fn(() => new Promise<void>((resolve) => (release = resolve))) };
		const settled = p.setTephraEnabled(false); // not awaited
		expect(dialog()).toBeNull();
		release();
		await settled;
		expect(onSubmit).not.toHaveBeenCalled();
	});

	it("turning the toggle on leaves an open dialog alone", async () => {
		const { dialog } = openDialog();
		const p = plugin();
		p.tephraController = { getConnection: () => null, setEnabled: vi.fn(async () => {}) };
		await p.setTephraEnabled(true);
		expect(dialog()).not.toBeNull();
	});
});


describe("the Add GitHub / Add Google Drive dialog: the one field", () => {
	it.each([
		["github", "Add GitHub"],
		["drive", "Add Google Drive"],
	] as const)("%s: titled %s, a single Source name input pre-filled, Add and Cancel", (kind, title) => {
		openDialog(kind);
		expect(document.body.querySelector(".modal-title")!.textContent).toBe(title);
		expect(document.body.querySelectorAll("input")).toHaveLength(1);
		expect(document.body.querySelector(".atlas-remote-add-label")!.textContent).toBe("Source name");
		expect(input().value).toBe(kind);
		expect([...document.body.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Cancel", "Add"]);
		expect(addBtn().disabled).toBe(false);
		expect(document.body.textContent).not.toMatch(/Repository|Branch|Folder/);
	});

	it("a default name that collides shows the live message at once and disables Add until a valid name is typed", async () => {
		const { onSubmit } = openDialog("github", (name) => (name.toLowerCase() === "github" ? "A source named github already exists" : null));
		expect(message().textContent).toBe("A source named github already exists");
		expect(message().hasClass("atlas-hidden")).toBe(false);
		expect(addBtn().disabled).toBe(true);
		enter();
		addBtn().click();
		expect(onSubmit).not.toHaveBeenCalled();
		type("github-work");
		expect(message().textContent).toBe("");
		expect(addBtn().disabled).toBe(false);
		enter();
		await flush();
		expect(onSubmit).toHaveBeenCalledWith({ name: "github-work" });
	});

	it("an empty name is flagged and not sent", () => {
		const { onSubmit } = openDialog("drive", (name) => (name === "" ? "Enter a name" : null));
		type("");
		expect(message().textContent).toBe("Enter a name");
		expect(addBtn().disabled).toBe(true);
		enter();
		expect(onSubmit).not.toHaveBeenCalled();
	});

	it("Enter submits the name once; Enter during IME composition does not", async () => {
		const { onSubmit, dialog } = openDialog("drive");
		const composing = enter({ isComposing: true });
		expect(onSubmit).not.toHaveBeenCalled();
		expect(composing.defaultPrevented).toBe(false);
		expect(enter().defaultPrevented).toBe(true);
		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit).toHaveBeenCalledWith({ name: "drive" });
		await flush();
		expect(dialog()).toBeNull(); // accepted: closed
	});

	it("while the request is pending Add is disabled and a second click or Enter sends nothing; a refusal re-enables it", async () => {
		const { onSubmit, dialog } = openDialog("github");
		let answer: (refusal: string | null) => void = () => {};
		onSubmit.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
		addBtn().click();
		expect(addBtn().disabled).toBe(true);
		addBtn().click();
		enter();
		type("github-edited"); // typing meanwhile must not re-enable Add
		expect(addBtn().disabled).toBe(true);
		enter();
		expect(onSubmit).toHaveBeenCalledTimes(1);
		answer("sign in first: run tephractl auth github");
		await flush();
		expect(dialog()).not.toBeNull();
		expect(message().textContent).toBe("sign in first: run tephractl auth github");
		expect(input().value).toBe("github-edited"); // the typed name stays
		expect(addBtn().disabled).toBe(false);
	});

	it("a refusal keeps the typed name; a name that is no longer valid keeps Add disabled", async () => {
		const { onSubmit } = openDialog("drive", (name) => (name === "bad" ? "no" : null));
		onSubmit.mockResolvedValue("the name \"my-drive\" is already taken");
		type("my-drive");
		addBtn().click();
		await flush();
		expect(input().value).toBe("my-drive");
		expect(message().textContent).toBe("the name \"my-drive\" is already taken");
		type("bad");
		expect(addBtn().disabled).toBe(true);
	});

	it("an unexpected rejection resets submitting and shows a generic line", async () => {
		const { onSubmit, dialog } = openDialog("github");
		onSubmit.mockRejectedValueOnce(new Error("boom"));
		addBtn().click();
		await flush();
		expect(dialog()).not.toBeNull();
		expect(message().textContent).toBe("Something went wrong. Try again.");
		expect(addBtn().disabled).toBe(false);
		onSubmit.mockResolvedValueOnce(null);
		addBtn().click();
		await flush();
		expect(onSubmit).toHaveBeenCalledTimes(2);
		expect(dialog()).toBeNull();
	});

	it("Cancel closes without submitting", () => {
		const { onSubmit, dialog } = openDialog("github");
		[...document.body.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click();
		expect(dialog()).toBeNull();
		expect(onSubmit).not.toHaveBeenCalled();
	});

	it("only one dialog is open at a time; a second open is ignored until the first closes", () => {
		const first = openDialog("github");
		const second = openDialog("drive");
		expect(document.body.querySelectorAll(".modal-container")).toHaveLength(1);
		expect(document.body.querySelector(".modal-title")!.textContent).toBe("Add GitHub");
		expect(first.dialog()).not.toBeNull();
		expect(second.onSubmit).not.toHaveBeenCalled();
		closeRemoteAddDialog();
		openDialog("drive");
		expect(document.body.querySelector(".modal-title")!.textContent).toBe("Add Google Drive");
	});
});

describe("N1: no single-repo / single-folder UI", () => {
	it("the module has no suggestRemoteName, and the dialog takes a name and nothing else", () => {
		expect(Object.keys(addModal).sort()).toEqual(["closeRemoteAddDialog", "openRemoteAddDialog"]);
		const { onSubmit } = openDialog("github");
		addBtn().click();
		expect(onSubmit.mock.calls[0]).toEqual([{ name: "github" }]); // no `where`, no `branch`
	});
});
