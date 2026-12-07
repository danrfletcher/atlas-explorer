import type { RemoteEntry, RemoteFileState, RemoteSourceInfo } from "./remote-model";

/** The command that signs in for a source kind (Tephra's `tephractl auth <provider>`). */
export function authCommandFor(kind: RemoteSourceInfo["kind"]): string {
	return kind === "github" ? "tephractl auth github" : "tephractl auth google";
}

function plural(n: number, one: string, many: string): string {
	return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

export type RemoteBadgeKey = "notPushed" | "behind" | "pendingUpload" | "needsAttention";

export interface RemoteBadge {
	key: RemoteBadgeKey;
	text: string;
}

/**
 * PR-13 (G14, E1): the counts on a remote source's header, from the last `source.list`. 0 is hidden, 1 is
 * singular. GitHub shows "not pushed" and "behind" (a count above 0 means Dan has a clone); Drive shows
 * "pending upload" and "need attention". While Tephra isn't answering there are none: the last number is stale
 * and no badge may claim a count the last good answer didn't give. Display only: nothing here is a button.
 */
export function remoteHeaderBadges(info: RemoteSourceInfo, tephraOnline: boolean): RemoteBadge[] {
	if (!tephraOnline) return [];
	const badges: RemoteBadge[] = [];
	if (info.kind === "github") {
		if (info.notPushed > 0) badges.push({ key: "notPushed", text: `${plural(info.notPushed, "change", "changes")} not pushed` });
		if (info.behind > 0) badges.push({ key: "behind", text: `behind by ${info.behind}` });
	} else {
		if (info.pendingUpload > 0) badges.push({ key: "pendingUpload", text: `${info.pendingUpload} pending upload` });
		if (info.needsAttention > 0) badges.push({ key: "needsAttention", text: info.needsAttention === 1 ? "1 needs attention" : `${info.needsAttention} need attention` });
	}
	return badges;
}

/** The line a header shows when the source's `status` is not `active`; null for `active`, an unknown status, or
 * Tephra itself being offline (the status is the last one read, and the header says "(Tephra offline)"). */
export function remoteStatusLine(info: RemoteSourceInfo, tephraOnline: boolean): string | null {
	if (!tephraOnline) return null;
	switch (info.status) {
		case "indexing":
			return `indexing ${info.indexDone}/${info.indexTotal}`;
		case "syncing": {
			const retry = info.statusReason?.match(/\b\d{1,2}:\d{2} UTC\b/)?.[0];
			return retry ? `syncing, retry at ${retry}` : info.statusReason ? `syncing: ${info.statusReason}` : "syncing";
		}
		case "offline":
			return "offline";
		case "auth_required":
			return `auth required: run ${authCommandFor(info.kind)}`;
		case "needs_attention":
			return info.statusReason ? `needs attention: ${info.statusReason}` : "needs attention";
		default:
			return null;
	}
}

export interface RemoteRowLabel {
	text: string;
	/** Tephra's `reason`, shown as the tooltip. */
	tooltip: string | null;
	/** True for the labels that ask Dan to look (`needs attention`). */
	attention: boolean;
}

/** The label a file row shows for its `unit.list` state; null when the state needs no word (`cached`). */
export function remoteRowLabel(state: RemoteFileState | null, reason: string | null): RemoteRowLabel | null {
	switch (state) {
		case "remote":
			return { text: "not downloaded", tooltip: reason, attention: false };
		case "downloading":
			return { text: "downloading…", tooltip: null, attention: false };
		case "pinned":
			return { text: "kept downloaded", tooltip: null, attention: false };
		case "pending_upload":
			return { text: "pending upload", tooltip: reason, attention: false };
		case "not_pushed":
			return { text: "not pushed", tooltip: reason, attention: false };
		case "needs_attention":
			return { text: "needs attention", tooltip: reason, attention: true };
		case "missing":
			return { text: "missing", tooltip: reason, attention: false };
		default:
			return null; // `cached`, a folder, or a state Atlas doesn't know
	}
}

/** Whether a row offers "Keep downloaded": a file or a folder of a remote source, not one Tephra already
 * refused as `not_fetchable` and not a `missing` file. `unfetchable` holds the ids learned from refusals. */
export function offersKeepDownloaded(entry: Pick<RemoteEntry, "id" | "state" | "isFolder">, unfetchable: ReadonlySet<string>): boolean {
	if (unfetchable.has(entry.id)) return false;
	return entry.isFolder || entry.state !== "missing";
}
