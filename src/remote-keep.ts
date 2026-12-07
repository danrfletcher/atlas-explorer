import { failureInWords, pinUnit, unpinUnit, type PinAnswer, type RemoteCaller } from "./remote-client";
import type { RemoteKind } from "./remote-model";

/** "1.5 GB", "29 B": decimal units, one decimal at most, the way `tephractl` prints sizes. */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = bytes;
	let unit = 0;
	while (value >= 1000 && unit < units.length - 1) {
		value /= 1000;
		unit += 1;
	}
	const text = unit === 0 || Number.isInteger(value) ? String(Math.round(value)) : value.toFixed(1);
	return `${text} ${units[unit]}`;
}

/** The sentence the confirm dialog shows when Tephra answers `needs_confirm`: how many files, how big, and what it skips. */
export function pinConfirmText(name: string, answer: PinAnswer): string {
	const files = answer.files === 1 ? "1 file" : `${answer.files} files`;
	const skipped = Object.entries(answer.skipped)
		.filter(([, n]) => n > 0)
		.map(([kind, n]) => `${n} ${kind}`);
	const skippedText = skipped.length > 0 ? ` Tephra skips ${skipped.join(", ")} (they can't be downloaded).` : "";
	return `Keep ${name} downloaded? That is ${files}, ${formatBytes(answer.totalBytes)} in total, more than a fifth of the ${formatBytes(answer.capBytes)} cache limit.${skippedText}`;
}

export interface KeepDownloadedDeps {
	caller: RemoteCaller;
	/** The dialog; resolves true only when Dan agrees. */
	confirm: (message: string, confirmLabel: string) => Promise<boolean>;
	notify: (message: string) => void;
	/** The listing changed (a pin was stored or removed): rows redraw from a fresh `unit.list`. */
	onChanged: () => void;
	/** A row Tephra refused as `not_fetchable` gets no "Keep downloaded" afterwards. */
	markUnfetchable: (unitId: string) => void;
}

/**
 * PR-13 (G14): "Keep downloaded" on a folder or file row. The only things that change are Tephra's pin rows,
 * through `unit.pin` and `unit.unpin`: Atlas never touches a cached file. A pin past a fifth of the cache limit
 * comes back `needs_confirm` with nothing written; Atlas asks Dan with the count and size, and only a yes sends
 * the same call again with `confirm: true`. Two clicks on one row at once run once.
 */
export class KeepDownloaded {
	private readonly busy = new Set<string>();

	constructor(private readonly deps: KeepDownloadedDeps) {}

	async toggle(target: { id: string; name: string; kind: RemoteKind; pinned: boolean }): Promise<void> {
		if (this.busy.has(target.id)) return;
		this.busy.add(target.id);
		try {
			if (target.pinned) await this.unpin(target);
			else await this.pin(target);
		} finally {
			this.busy.delete(target.id);
		}
	}

	private async unpin(target: { id: string; name: string; kind: RemoteKind }): Promise<void> {
		const answer = await unpinUnit(this.deps.caller, target.id);
		if (!answer.ok) {
			this.deps.notify(`Couldn't stop keeping ${target.name} downloaded: ${failureInWords(answer, target.kind)}`);
			return;
		}
		if (answer.status === "not_pinned" && answer.coveredBy !== null) {
			this.deps.notify(`${target.name} is kept downloaded by its folder (${answer.coveredBy}). Stop keeping that folder downloaded instead.`);
			return;
		}
		this.deps.onChanged();
	}

	private async pin(target: { id: string; name: string; kind: RemoteKind }): Promise<void> {
		let answer = await pinUnit(this.deps.caller, target.id);
		if (answer.ok && answer.status === "needs_confirm") {
			const agreed = await this.deps.confirm(pinConfirmText(target.name, answer), "Keep downloaded");
			if (!agreed) return;
			answer = await pinUnit(this.deps.caller, target.id, true);
		}
		if (!answer.ok) {
			if (answer.reason === "not_fetchable") this.deps.markUnfetchable(target.id);
			this.deps.notify(`Couldn't keep ${target.name} downloaded: ${failureInWords(answer, target.kind)}`);
			return;
		}
		if (answer.status === "needs_confirm") return; // Tephra asked again after confirm: nothing was stored, nothing to claim
		if (answer.warning) this.deps.notify(answer.warning);
		this.deps.onChanged();
	}
}
