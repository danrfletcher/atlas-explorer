import { App, Modal } from "obsidian";
import type { RemoteKind } from "./remote-model";

export interface RemoteAddValues {
	name: string;
}

export interface RemoteAddOptions {
	kind: RemoteKind;
	/** A reason to refuse the name before anything is sent (Atlas's own source-name rules), or null. */
	validateName: (name: string) => string | null;
	/** Runs on confirm. Resolves a reason to keep the dialog open (the typed name stays) or `null` to accept. */
	onSubmit: (values: RemoteAddValues) => Promise<string | null>;
}

let activeDialog: RemoteAddModal | null = null;

/** Opens the Add GitHub / Add Google Drive dialog (a whole account, a whole Drive). Only one is open at a time. */
export function openRemoteAddDialog(app: App, options: RemoteAddOptions): void {
	if (activeDialog) return;
	activeDialog = new RemoteAddModal(app, options);
	activeDialog.open();
}

/** For plugin unload and the Tephra toggle turning off: closes the open dialog, if any, without submitting. */
export function closeRemoteAddDialog(): void {
	activeDialog?.close();
}

class RemoteAddModal extends Modal {
	private nameEl!: HTMLInputElement;
	private messageEl!: HTMLElement;
	private addBtn!: HTMLButtonElement;
	private submitting = false;

	constructor(app: App, private readonly options: RemoteAddOptions) {
		super(app);
	}

	onOpen(): void {
		const github = this.options.kind === "github";
		this.setTitle(github ? "Add GitHub" : "Add Google Drive");
		this.contentEl.createDiv({ cls: "atlas-remote-add-label", text: "Source name" });
		this.nameEl = this.contentEl.createEl("input", { type: "text", cls: "atlas-name-input" });
		// The source is the whole account (or the whole Drive); its name starts as the provider's, so a taken
		// default is flagged at once and the user edits it to add another account.
		this.nameEl.value = github ? "github" : "drive";
		this.nameEl.addEventListener("input", () => this.check());
		this.nameEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && !evt.isComposing) {
				evt.preventDefault();
				this.submit();
			}
		});
		this.messageEl = this.contentEl.createDiv({ cls: "atlas-name-message" });
		this.messageEl.setAttribute("role", "alert");
		const buttons = this.contentEl.createDiv({ cls: "atlas-name-buttons" });
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		this.addBtn = buttons.createEl("button", { text: "Add", cls: "mod-cta" });
		this.addBtn.addEventListener("click", () => this.submit());
		this.check();
		this.nameEl.focus();
		this.nameEl.select();
	}

	onClose(): void {
		this.contentEl.empty();
		if (activeDialog === this) activeDialog = null;
	}

	/** The reason the typed name can't be sent yet, or null. Tephra's own checks come back after confirm. */
	private problem(): string | null {
		return this.options.validateName(this.nameEl.value);
	}

	private show(message: string): void {
		this.messageEl.setText(message);
		this.messageEl.toggleClass("atlas-hidden", message === "");
	}

	private check(): void {
		const problem = this.problem();
		this.show(problem ?? "");
		this.addBtn.disabled = problem !== null || this.submitting;
	}

	private submit(): void {
		if (this.submitting || this.problem() !== null) return;
		this.submitting = true;
		this.addBtn.disabled = true;
		void this.options.onSubmit({ name: this.nameEl.value }).then(
			(refusal) => this.finish(refusal),
			() => this.finish("Something went wrong. Try again.")
		);
	}

	private finish(refusal: string | null): void {
		this.submitting = false;
		if (refusal === null) {
			this.close();
			return;
		}
		this.show(refusal);
		this.addBtn.disabled = this.problem() !== null;
	}
}
