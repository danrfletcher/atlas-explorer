import { Notice, Setting } from "obsidian";
import { cacheStatus, failureInWords, setCacheLimit, setSourceCache, type CacheStatus } from "./remote-client";
import { authCommandFor, remoteHeaderBadges, remoteStatusLine } from "./remote-badges";
import { formatBytes } from "./remote-keep";
import type { RemoteServices } from "./remote-services";
import type { TephraSource } from "./tephra-client";

/** The text under the cache-limit field: how much is downloaded against the limit, and Tephra's warning if any. */
export function cacheSummary(status: CacheStatus): string {
	const used = `${formatBytes(status.cacheBytes)} downloaded of the ${status.limit} limit`;
	return status.overLimit ? `${used}: over the limit. Tephra drops the least recently used files it can.` : used;
}

/**
 * PR-13 (G14): the "Downloaded files" section of the Tephra tab. One text field for the cache limit
 * (`cache.status` to read it, `cache.set_limit` to change it; a bad value shows Tephra's `bad_limit` reason and
 * changes nothing) and the usage line. Only drawn when Tephra is online and has a GitHub or Drive source.
 */
export function renderCacheLimitSection(containerEl: HTMLElement, services: RemoteServices): void {
	const section = containerEl.createDiv({ cls: "atlas-remote-cache-section" });
	new Setting(section).setName("Downloaded files").setHeading();
	const summary = section.createEl("p", { cls: "setting-item-description atlas-remote-cache-summary", text: "Reading the cache…" });
	const warning = section.createEl("p", { cls: "setting-item-description atlas-remote-cache-warning atlas-hidden" });
	const problem = section.createEl("p", { cls: "setting-item-description atlas-remote-cache-error mod-warning atlas-hidden" });
	const say = (message: string | null): void => {
		problem.setText(message ?? "");
		problem.toggleClass("atlas-hidden", message === null);
	};
	let limitText = "";
	const show = (status: CacheStatus): void => {
		limitText = status.limit;
		summary.setText(cacheSummary(status));
		warning.setText(status.warning ?? "");
		warning.toggleClass("atlas-hidden", status.warning === null);
	};
	const setting = new Setting(section)
		.setName("Cache limit")
		.setDesc("How much of your remote sources Tephra keeps downloaded, for example 5 GB. Files you keep downloaded stay past it.");
	setting.addText((text) => {
		text.inputEl.addClass("atlas-remote-cache-limit");
		text.setPlaceholder("10 GB");
		let refused = false;
		const apply = async (): Promise<void> => {
			const wanted = text.getValue().trim();
			if (wanted === "" || wanted === limitText) return;
			const answer = await setCacheLimit(services.caller, wanted);
			if (!answer.ok) {
				refused = true;
				say(`Couldn't set the cache limit: ${failureInWords(answer, "github")}`); // Tephra's own message for bad_limit
				text.setValue(limitText); // the old limit stays
				return;
			}
			refused = false;
			say(null);
			show(answer);
			text.setValue(answer.limit);
		};
		text.inputEl.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter") void apply();
		});
		text.inputEl.addEventListener("blur", () => void apply());
		void cacheStatus(services.caller).then((answer) => {
			if (!answer.ok) {
				summary.setText(`Couldn't read the cache: ${failureInWords(answer, "github")}`);
				return;
			}
			show(answer);
			if (!refused) text.setValue(answer.limit);
		});
	});
}

/** The extra rows under a remote source on the Tephra tab: its status and counts, and "Cache downloaded files". */
export function renderRemoteSourceRows(card: HTMLElement, source: TephraSource, online: boolean, services: RemoteServices | null): void {
	const info = source.remote;
	if (!info) return;
	const parts = [info.kind === "github" ? `GitHub ${info.repo}${info.branch ? ` (${info.branch})` : ""}` : "Google Drive"];
	const line = remoteStatusLine(info, online);
	if (line) parts.push(line);
	for (const badge of remoteHeaderBadges(info, online)) parts.push(badge.text);
	const used = info.cacheBytes + info.gitBytes;
	if (used > 0) parts.push(`${formatBytes(used)} on this Mac`);
	const status = card.createDiv({ cls: "atlas-remote-source-status setting-item-description", text: parts.join(" · ") });
	if (info.statusReason) status.setAttribute("title", info.statusReason);
	if (info.status === "auth_required") {
		const help = card.createDiv({ cls: "setting-item-description" });
		help.appendText("Sign in again with ");
		help.createEl("code", { text: authCommandFor(info.kind) });
		help.appendText(" in a terminal.");
	}
	new Setting(card)
		.setName("Cache downloaded files")
		.setDesc("When off, Tephra drops a downloaded file about 10 minutes after you last used it. Files you keep downloaded and files with unsent edits stay.")
		.setClass("atlas-tephra-source-setting")
		.addToggle((toggle) => {
			const usable = online && services !== null;
			toggle.setValue(info.cache);
			if (!usable) toggle.setDisabled(true);
			// Obsidian's `setValue` calls the change callback whenever the value changes, so putting a refused
			// toggle back would send `source.set_cache` again (and, if that is refused too, loop). The rollback
			// is ours, not a click: it sets this flag so the callback ignores it.
			let rollingBack = false;
			toggle.onChange(async (value) => {
				if (rollingBack || services === null) return;
				toggle.setDisabled(true); // one request at a time: a second click waits for Tephra's answer
				try {
					const answer = await setSourceCache(services.caller, source.name, value);
					if (!answer.ok) {
						rollingBack = true;
						try {
							toggle.setValue(!value);
						} finally {
							rollingBack = false;
						}
						new Notice(`Atlas: couldn't change caching for ${source.name}: ${failureInWords(answer, info.kind)}`, 10_000);
						return;
					}
					services.refresh();
				} finally {
					toggle.setDisabled(!usable);
				}
			});
		});
}
