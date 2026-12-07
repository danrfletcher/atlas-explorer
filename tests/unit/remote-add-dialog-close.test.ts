import { afterEach, describe, expect, it, vi } from "vitest";
import AtlasPlugin from "../../src/main";
import { closeRemoteAddDialog, openRemoteAddDialog } from "../../src/remote-add-modal";
import { App } from "../mocks/obsidian";

// PR-13 (G16, AGENTS.md "close any open modal"): the Add GitHub repository / Add Google Drive folder dialog keeps the
// connection it was opened with, so it must not outlive the plugin or the Tephra toggle. The dialog is the real
// `RemoteAddModal`; the plugin is the real class built without `onload`, and `onunload` / `setTephraEnabled` the real methods.

type P = AtlasPlugin & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

afterEach(() => {
	closeRemoteAddDialog();
	document.body.innerHTML = "";
});

function openDialog(kind: "github" | "drive" = "github") {
	const onSubmit = vi.fn(async () => null);
	openRemoteAddDialog(new App() as never, { kind, validateName: () => null, onSubmit });
	return { onSubmit, dialog: () => document.body.querySelector(".modal-container") };
}

function plugin(): P {
	const p = Object.create(AtlasPlugin.prototype) as P;
	p.folderLiveRefresh = { cancelAll: vi.fn() };
	p.persistDebounced = undefined;
	p.graduation = undefined;
	p.app = {} as never;
	p.linkSuggest = undefined as never;
	return p;
}

describe("the Add GitHub repository / Add Google Drive folder dialog", () => {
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
