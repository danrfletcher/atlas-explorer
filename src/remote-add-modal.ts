import { App, Modal } from "obsidian";
import type { RemoteKind } from "./remote-model";
import { slugSourceName } from "./source-name-rules";

export interface RemoteAddValues {
	name: string;
	/** `owner/repo` for GitHub; a path from My Drive, a folder id or a folder URL for Drive. */
	where: string;
	/** GitHub only; empty means the repo's default branch. */
	branch: string;
}

export interface RemoteAddOptions {
	kind: RemoteKind;
	/** A reason to refuse the name before anything is sent (Atlas's own source-name rules), or null. */
	validateName: (name: string) => string | null;
	/** Runs on confirm. Resolves a reason to keep the dialog open (everything typed stays) or `null` to accept. */
	onSubmit: (values: RemoteAddValues) => Promise<string | null>;
}

let activeDialog: RemoteAddModal | null = null;

/** Opens the Add GitHub repository / Add Google Drive folder dialog. Only one is open at a time. */
export function openRemoteAddDialog(app: App, options: RemoteAddOptions): void {
	if (activeDialog) return;
	activeDialog = new RemoteAddModal(app, options);
	activeDialog.open();
}

/** For plugin unload: closes the open dialog, if any. */
export function closeRemoteAddDialog(): void {
	activeDialog?.close();
}

/** The name Atlas suggests: `github-<repo>` for `owner/repo`; `drive-<folder>` for a Drive path, `drive` for an id or a URL. */
export function suggestRemoteName(kind: RemoteKind, where: string): string {
	const trimmed = where.trim().replace(/\/+$/, "");
	if (trimmed === "") return "";
	const last = trimmed.split("/").pop() ?? "";
	if (kind === "github") {
		const repo = trimmed.split("/").length === 2 ? last : "";
		return repo === "" ? "" : slugSourceName(`github-${repo}`);
	}
	const opaque = trimmed.includes("://") || /^[A-Za-z0-9_-]{20,}$/.test(trimmed);
	return opaque || last === "" ? "drive" : slugSourceName(`drive-${last}`);
}

class RemoteAddModal extends Modal {
	private nameEl!: HTMLInputElement;
	private whereEl!: HTMLInputElement;
	private branchEl: HTMLInputElement | null = null;
	private messageEl!: HTMLElement;
	private addBtn!: HTMLButtonElement;
	private submitting = false;
	private nameTouched = false;

	constructor(app: App, private readonly options: RemoteAddOptions) {
		super(app);
	}

	onOpen(): void {
		const github = this.options.kind === "github";
		this.setTitle(github ? "Add GitHub repository" : "Add Google Drive folder");
		const field = (label: string, placeholder: string): HTMLInputElement => {
			this.contentEl.createDiv({ cls: "atlas-remote-add-label", text: label });
			const input = this.contentEl.createEl("input", { type: "text", cls: "atlas-name-input" });
			input.placeholder = placeholder;
			input.addEventListener("input", () => this.check());
			input.addEventListener("keydown", (evt) => {
				if (evt.key === "Enter" && !evt.isComposing) {
					evt.preventDefault();
					this.submit();
				}
			});
			return input;
		};
		this.whereEl = field(github ? "Repository (owner/repo)" : "Folder (a path in My Drive, a folder id or a folder URL)", github ? "danrfletcher/atlas" : "Notes/2026");
		this.nameEl = field("Source name", github ? "atlas" : "drive-notes");
		if (github) this.branchEl = field("Branch (optional; the default branch if empty)", "main");
		this.whereEl.addEventListener("input", () => {
			if (!this.nameTouched) this.nameEl.value = suggestRemoteName(this.options.kind, this.whereEl.value);
			this.check();
		});
		this.nameEl.addEventListener("input", () => {
			this.nameTouched = true;
		});
		this.messageEl = this.contentEl.createDiv({ cls: "atlas-name-message" });
		this.messageEl.setAttribute("role", "alert");
		const buttons = this.contentEl.createDiv({ cls: "atlas-name-buttons" });
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
		this.addBtn = buttons.createEl("button", { text: "Add", cls: "mod-cta" });
		this.addBtn.addEventListener("click", () => this.submit());
		this.check();
		this.whereEl.focus();
	}

	onClose(): void {
		this.contentEl.empty();
		if (activeDialog === this) activeDialog = null;
	}

	/** The reason the typed values can't be sent yet, or null. Tephra's own checks come back after confirm. */
	private problem(): string | null {
		if (this.whereEl.value.trim() === "") return this.options.kind === "github" ? "Enter the repository as owner/repo." : "Enter a Drive folder.";
		return this.options.validateName(this.nameEl.value);
	}

	private show(message: string): void {
		this.messageEl.setText(message);
		this.messageEl.toggleClass("atlas-hidden", message === "");
	}

	private check(): void {
		const problem = this.problem();
		// Nothing is shown for an empty form; a typed-but-wrong name says why.
		this.show(this.nameEl.value === "" && this.whereEl.value === "" ? "" : (problem ?? ""));
		this.addBtn.disabled = problem !== null || this.submitting;
	}

	private submit(): void {
		if (this.submitting || this.problem() !== null) return;
		this.submitting = true;
		this.addBtn.disabled = true;
		const values: RemoteAddValues = { name: this.nameEl.value, where: this.whereEl.value.trim(), branch: this.branchEl?.value.trim() ?? "" };
		void this.options.onSubmit(values).then(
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
