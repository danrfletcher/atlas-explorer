import type { App } from "obsidian";
import { openNameDialog, type NameDialogOptions } from "./name-dialog";
import { TEPHRA_NOT_RUNNING } from "./source-actions";
import { parentSourceOf, promoteRemoteFolder, promoteRootPath } from "./promote-offer";
import { parentLabel, promotePromptText, promoteRefusalNotice, returnConfirmText, suggestPromoteName } from "./promote-name";
import { renameRefusalText, validateSourceName } from "./source-name-rules";
import { SOURCES_FOLDER } from "./sources-path";
import { errorCode, type SourcesFs } from "./sources-links";
import { withoutRemoteParent, withRemoteParent } from "./remote-parents";
import { computeSourceRoots, type RemoteParentLinks } from "./source-roots";
import type { TephraCallResult } from "./tephra-client";
import type { TephraSnapshot } from "./tephra-connection";

/** What Make its own source / Return to parent need from the live Tephra connection. */
export interface SourcePromoteConnection {
	getSnapshot(): TephraSnapshot;
	call(method: string, params?: unknown): Promise<TephraCallResult>;
	/** Asks for a `source.list` check now. */
	requestCheck(): void;
}

export interface SourcePromoterDeps {
	/** The live connection, or null while the Tephra toggle is off (or on mobile). Never created here. */
	getConnection: () => SourcePromoteConnection | null;
	getVaultPath: () => string | null;
	/** The Return to parent confirm dialog: true when the user confirmed. Replaced by tests only. */
	confirm: (message: string, confirmLabel: string) => Promise<boolean>;
	/** PR-2 (F6): the app the Source name dialog opens in. */
	app?: App;
	/** PR-2 (F6): the editable Source name dialog of Make its own source (the shared `openNameDialog`). Replaced by tests only. */
	openNameDialog?: (options: NameDialogOptions) => Promise<string | null>;
	/** PR-2 (F6): reads `Sources/` so a name that is already an entry there is caught while typing. */
	fs?: Pick<SourcesFs, "readdir">;
	/** PR-2 (F3): where promoted GitHub and Drive sources came from (`settings.tephraRemoteParents`), read and written
	 * here: Tephra's source list carries no parent for them, so Atlas writes the link when its own promote succeeds. */
	getRemoteParents?: () => RemoteParentLinks;
	setRemoteParents?: (next: RemoteParentLinks) => void;
	notify: (message: string) => void;
	/** Atlas-28 (G4): a promoted source went back into its parent, so it has no row of its own: its Inbox fold key goes. */
	onSourceReturned?: (name: string) => void;
}

/** The shape of `source.promote` / `source.unpromote` results (Tephra G12): only what a message needs, read defensively. */
interface PromoteAnswer {
	deferred?: unknown;
	status?: unknown;
}

function answerOf(result: unknown): PromoteAnswer {
	return typeof result === "object" && result !== null ? (result as PromoteAnswer) : {};
}

export const PROMOTE_IN_PROGRESS = "A source change is in progress";

/**
 * PR-12 (G6): Make its own source and Return to parent.
 *
 * - `makeOwnSource(folderPath)`: a folder of the vault or of a source becomes a source of its own. One dialog (PR-2:
 *   the shared editable Source name dialog, for a local folder and for a folder of a GitHub or Drive source alike),
 *   then one `source.promote`: `{ name, root }` for a folder on disk, `{ name, source, folder }` for a remote one.
 * - `returnToParent(name)`: a promoted source folds back into its parent. One confirm, then `source.unpromote { name }`.
 *
 * Tephra does the work (it moves the units and rewrites the `[[@old:` links in the linking files); Atlas writes no
 * file. Its only record is where a promoted GitHub or Drive source came from (`tephraRemoteParents`: Tephra's source
 * list gives such a source no parent). Nothing is queued: with Tephra offline nothing is sent and the user is
 * told. A refusal is shown as Tephra's own sentence; a timed-out request is NOT sent again (it may have reached
 * Tephra), and a fresh `source.list` shows what happened. Every view node, fold and manual promotion keeps its
 * path: a promoted folder's contents stay at the same vault path, only their owning source changes.
 */
export class SourcePromoter {
	private busy = false;

	constructor(private readonly deps: SourcePromoterDeps) {}

	isBusy(): boolean {
		return this.busy;
	}

	async makeOwnSource(folderPath: string): Promise<void> {
		const connection = this.liveConnection();
		if (!connection || !this.enter()) return;
		try {
			const roots = computeSourceRoots(connection.getSnapshot().sources, this.deps.getVaultPath(), this.remoteParents());
			// A folder of a GitHub or Drive source is sent as `{ name, source, folder }`; any other as `{ name, root }`.
			const remote = promoteRemoteFolder(folderPath, roots);
			const root = remote === null ? promoteRootPath(folderPath, roots, this.deps.getVaultPath()) : null;
			if (remote === null && root === null) {
				this.deps.notify(`Atlas: couldn't make ${folderPath} its own source: Atlas can't tell which folder on disk it is.`);
				return;
			}
			const parent = parentSourceOf(folderPath, roots);
			let sourcesEntries: string[];
			try {
				sourcesEntries = await this.sourcesEntries();
			} catch (error) {
				this.deps.notify(`Atlas: couldn't read ${SOURCES_FOLDER}/ (${errorCode(error) ?? "unknown error"}), so nothing was made a source.`);
				return;
			}
			const registered = () => connection.getSnapshot().sources.map((source) => source.name);
			const open = this.deps.openNameDialog ?? ((options: NameDialogOptions) => openNameDialog(this.deps.app as App, options));
			await open({
				title: "Make its own source",
				prompt: promotePromptText(folderPath, parent),
				fieldLabel: "Source name",
				confirmLabel: "Make source",
				initialValue: suggestPromoteName(folderPath, parent, { registered: registered(), sourcesEntries }),
				// Read on every keystroke, so a source added elsewhere while the dialog is open is caught.
				validate: (name) => validateSourceName(name, { registered: registered(), sourcesEntries }),
				onSubmit: (name) => this.submit(connection, name, parent, remote === null ? { root: root as string } : remote),
			});
		} finally {
			this.busy = false;
		}
	}

	/**
	 * The dialog's confirm. Resolves a reason to keep the dialog open (the typed name stays) or null to close it. One
	 * `source.promote` at most per confirm, and nothing when Tephra went away while the dialog was open (nothing is
	 * queued). Tephra's refusal is shown inside the dialog in its own sentence, with no notice and no source-list
	 * check: nothing changed. A request that timed out is NOT sent again: it may have reached Tephra, so the dialog
	 * closes with the notice and a fresh `source.list` shows what happened.
	 */
	private async submit(connection: SourcePromoteConnection, name: string, parent: string, where: { root: string } | { source: string; folder: string }): Promise<string | null> {
		if (this.deps.getConnection()?.getSnapshot().state !== "online") return TEPHRA_NOT_RUNNING;
		const params = "root" in where ? { name, root: where.root } : { name, source: where.source, folder: where.folder };
		const result = await connection.call("source.promote", params);
		if (!result.ok && result.error.kind !== "timeout") return renameRefusalText(result.error);
		if (result.ok && "folder" in where) this.rememberRemoteParent(name, where);
		this.finish("promote", name, parent, result, connection);
		return null;
	}

	private remoteParents(): RemoteParentLinks {
		return this.deps.getRemoteParents?.() ?? {};
	}

	/** `name` now sits at `folder` inside `source`: written before the source list is asked for, so the list already places it. */
	private rememberRemoteParent(name: string, where: { source: string; folder: string }): void {
		this.deps.setRemoteParents?.(withRemoteParent(this.remoteParents(), name, { parent: where.source, folder: where.folder }));
	}

	private async sourcesEntries(): Promise<string[]> {
		const vaultPath = this.deps.getVaultPath();
		if (vaultPath === null || this.deps.fs === undefined) return [];
		try {
			return await this.deps.fs.readdir(`${vaultPath}/${SOURCES_FOLDER}`);
		} catch (error) {
			if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return [];
			throw error;
		}
	}

	async returnToParent(name: string): Promise<void> {
		const connection = this.liveConnection();
		if (!connection || !this.enter()) return;
		try {
			const roots = computeSourceRoots(connection.getSnapshot().sources, this.deps.getVaultPath(), this.remoteParents());
			const parent = roots.find((root) => root.name === name)?.parent ?? null;
			if (parent === null) return; // not a promoted source (any more): nothing to return
			if (!(await this.deps.confirm(returnConfirmText(name, parent), "Return"))) return;
			if (this.deps.getConnection()?.getSnapshot().state !== "online") {
				this.deps.notify(`Atlas: ${TEPHRA_NOT_RUNNING}.`);
				return;
			}
			const result = await connection.call("source.unpromote", { name });
			this.finish("return", name, parent, result, connection);
		} finally {
			this.busy = false;
		}
	}

	private finish(action: "promote" | "return", name: string, parent: string | null, result: TephraCallResult, connection: SourcePromoteConnection): void {
		if (!result.ok) {
			this.deps.notify(promoteRefusalNotice(action, name, result.error));
			// A timed-out request may have reached Tephra and is NOT sent again; a fresh list shows what happened.
			if (result.error.kind === "timeout") connection.requestCheck();
			return;
		}
		const answer = answerOf(result.result);
		const deferred = typeof answer.deferred === "number" ? answer.deferred : 0;
		const status = typeof answer.status === "string" ? answer.status : "applied";
		if (status !== "applied" || deferred > 0) {
			const left = deferred > 0 ? `${deferred} linking file${deferred === 1 ? "" : "s"} still point${deferred === 1 ? "s" : ""} at the old name` : "some links need a manual fix";
			const done = action === "promote" ? `${name} is its own source` : `${name} is back in ${parentLabel(parent)}`;
			this.deps.notify(`Atlas: ${done}, but ${left} (Tephra's answer: ${status}). Tephra keeps the list of them.`);
		}
		if (action === "return") {
			const links = withoutRemoteParent(this.remoteParents(), name); // a promoted GitHub or Drive source's link goes; one promoted out of it moves up
			if (links !== null) this.deps.setRemoteParents?.(links);
			this.deps.onSourceReturned?.(name);
		}
		connection.requestCheck(); // the new source list moves the section, the rows and the links
	}

	private enter(): boolean {
		if (this.busy) {
			this.deps.notify(`Atlas: ${PROMOTE_IN_PROGRESS}.`);
			return false;
		}
		this.busy = true;
		return true;
	}

	private liveConnection(): SourcePromoteConnection | null {
		const connection = this.deps.getConnection();
		if (!connection || connection.getSnapshot().state !== "online") {
			this.deps.notify(`Atlas: ${TEPHRA_NOT_RUNNING}.`);
			return null;
		}
		return connection;
	}
}
