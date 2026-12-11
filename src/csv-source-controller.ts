import { TFile, Vault } from "obsidian";
import { isMapError, mapResponseRows } from "./api-mapping";
import { runJsMapping } from "./api-js-mapping";
import { planApiRefresh } from "./api-refresh-plan";
import { applyMergeResult, splitFolderSourceDeleted } from "./api-merge";
import { parseCsv } from "./csv-parsing";
import { ConfirmDeleteAnswer } from "./api-source-controller";
import { cacheSnapshot } from "./api-cache-snapshot";
import { ApiCache, CsvSourceConfig, ViewNode } from "./types";
import { sourceFieldsOf } from "./hierarchies";

export interface CsvRefreshDeps {
	vault: Vault;
	now?: () => number;
	/** Same manual/automatic distinction `ApiSourceController` uses (G5/G6b) — a file-save (G21) and
	 * the view-load/every-N-minutes triggers are "automatic"; the "Refresh now" menu item is "manual". */
	trigger?: "manual" | "automatic";
	confirmDelete?: (count: number) => Promise<ConfirmDeleteAnswer>;
}

function emptyCache(prev: ApiCache | undefined, fetchedAt: number, error: string): ApiCache {
	return {
		fetchedAt,
		ok: false,
		error,
		rows: prev?.rows ?? [],
		skippedCount: prev?.skippedCount ?? 0,
		truncated: prev?.truncated ?? false,
		lastSuccessAt: prev?.lastSuccessAt,
	};
}

/**
 * PR-7 (G17-G19/G21-G23): the CSV equivalent of `ApiSourceController` — same in-flight dedup,
 * `sourceChanged()` race-guard, and fetch→map→plan→confirm→apply→persist shape, with a vault file
 * read standing in for the HTTP fetch and `parseCsv` standing in for "the response is already JSON".
 * Deliberately a separate class rather than a shared base: the two pipelines differ only in how they
 * get bytes (network vs. vault) and in the parse-level `skippedCount` CSV adds on top of the mapping
 * layer's own — sharing a base class for that little logic would cost more clarity than it saves.
 */
export class CsvSourceController {
	private inFlight = new Map<string, { promise: Promise<void>; sourceKey: string }>();

	refresh(node: ViewNode, source: CsvSourceConfig, persist: (changed: boolean) => void, deps: CsvRefreshDeps): Promise<void> {
		const sourceKey = JSON.stringify(source);
		const existing = this.inFlight.get(node.id);
		if (existing) {
			if (existing.sourceKey === sourceKey) return existing.promise;
			const queued = existing.promise.then(() => this.runRefresh(node, source, persist, deps, sourceKey));
			this.inFlight.set(node.id, { promise: queued, sourceKey });
			return queued;
		}
		return this.runRefresh(node, source, persist, deps, sourceKey);
	}

	private runRefresh(node: ViewNode, source: CsvSourceConfig, persist: (changed: boolean) => void, deps: CsvRefreshDeps, sourceKey: string): Promise<void> {
		const run = this.doRefresh(node, source, persist, deps);
		this.inFlight.set(node.id, { promise: run, sourceKey });
		void run.finally(() => {
			if (this.inFlight.get(node.id)?.promise === run) this.inFlight.delete(node.id);
		});
		return run;
	}

	private async doRefresh(node: ViewNode, source: CsvSourceConfig, persist: (changed: boolean) => void, deps: CsvRefreshDeps): Promise<void> {
		const now = deps.now ?? (() => Date.now());
		const trigger = deps.trigger ?? "manual";
		// Same race-guard `ApiSourceController.doRefresh` uses: re-checked after every await so a
		// refresh that started against a source no longer in place (its hierarchy deleted, a later save,
		// Delete folder) never writes its cache/rows/itemState back onto the node.
		const startingCsvSource = sourceFieldsOf(node).csvSource;
		const sourceChanged = (): boolean => {
			if (sourceFieldsOf(node).csvSource === startingCsvSource) return false;
			if (sourceFieldsOf(node).csvSource === undefined || startingCsvSource === undefined) return true;
			return JSON.stringify(sourceFieldsOf(node).csvSource) !== JSON.stringify(startingCsvSource);
		};
		// PR-1 R4 fix: this now runs on every view load/switch with no toggle (PR-1 removed CSV's
		// refresh-every setting), so persisting unconditionally would write data.json on every one of
		// those even when the file hadn't changed — against F2's "a refresh that finds no change
		// writes nothing". `persistIfChanged` reports whether anything comparable actually moved so the
		// caller can still re-render (the dot's "just now" is real) without saving a no-op.
		const before = cacheSnapshot(node);
		const persistIfChanged = () => persist(cacheSnapshot(node) !== before);

		try {
			const file = deps.vault.getAbstractFileByPath(source.path);
			if (!(file instanceof TFile)) {
				// G23/E4: the source file is missing — reported the same way a dead API URL would be.
				sourceFieldsOf(node).apiCache = emptyCache(sourceFieldsOf(node).apiCache, now(), `File not found: ${source.path}`);
				persistIfChanged();
				return;
			}

			const text = await deps.vault.cachedRead(file);

			if (sourceChanged()) return;

			const parsed = parseCsv(text);
			if (!parsed.ok) {
				sourceFieldsOf(node).apiCache = emptyCache(sourceFieldsOf(node).apiCache, now(), parsed.error);
				persistIfChanged();
				return;
			}

			// PR-4/G3: same drag-vs-JS split `ApiSourceController` uses — JS mode replaces only the
			// mapping step with `runJsMapping`, treating the CSV's already-flat row array exactly like a
			// top-level-array API response (no `arrayField` involved either way).
			const mapped =
				source.mappingMode === "js" ? await runJsMapping(source.jsSource ?? "", parsed.rows) : mapResponseRows(parsed.rows, source.mapping);

			if (sourceChanged()) return;

			if (isMapError(mapped)) {
				sourceFieldsOf(node).apiCache = emptyCache(sourceFieldsOf(node).apiCache, now(), mapped.error);
				persistIfChanged();
				return;
			}

			// G22: a row skipped by the parser itself (an unterminated quote cutting the file short) is
			// combined with any mapping-level skip (missing/duplicate id) into one total, same as the dot
			// tooltip already reports for API sources.
			const skippedCount = parsed.skippedCount + mapped.skippedCount;

			const fetchedAt = now();
			// PR-6 (R7 fix): see `splitFolderSourceDeleted`'s doc comment — a Folder-source-demoted
			// placeholder can be sitting on this same node (switching source types leaves
			// `apiItemState`/`apiItemOrder` as-is), and must not be reconciled by this refresh.
			const { apiState, apiOrder, deletedState, deletedOrder } = splitFolderSourceDeleted(sourceFieldsOf(node).apiItemState, sourceFieldsOf(node).apiItemOrder);
			const plan = planApiRefresh({
				prevState: apiState,
				prevOrder: apiOrder,
				rows: mapped.rows,
				mode: source.mode,
				truncated: mapped.truncated,
				nowIso: new Date(fetchedAt).toISOString(),
				keepOnEmpty: source.keepOnEmpty ?? true,
				confirmBeforeDelete: source.confirmBeforeDelete ?? true,
			});

			const applyCacheSuccess = () => {
				sourceFieldsOf(node).apiCache = {
					fetchedAt,
					ok: true,
					error: null,
					rows: mapped.rows,
					skippedCount,
					truncated: mapped.truncated,
					lastSuccessAt: fetchedAt,
				};
			};

			if (!plan.needsConfirmation) {
				const merged = applyMergeResult(plan.result, deletedState, deletedOrder);
				sourceFieldsOf(node).apiItemState = merged.itemState;
				sourceFieldsOf(node).apiItemOrder = merged.order;
				sourceFieldsOf(node).apiAwaitingConfirmation = false;
				applyCacheSuccess();
				persistIfChanged();
				return;
			}

			if (trigger === "automatic" && sourceFieldsOf(node).apiAwaitingConfirmation) {
				return;
			}

			const answer: ConfirmDeleteAnswer = deps.confirmDelete ? await deps.confirmDelete(plan.deletedCount) : "dismissed";

			if (sourceChanged()) return;

			if (answer === "confirmed") {
				const merged = applyMergeResult(plan.result, deletedState, deletedOrder);
				sourceFieldsOf(node).apiItemState = merged.itemState;
				sourceFieldsOf(node).apiItemOrder = merged.order;
				sourceFieldsOf(node).apiAwaitingConfirmation = false;
				applyCacheSuccess();
				persistIfChanged();
				return;
			}

			if (answer === "cancelled" || trigger === "manual") {
				sourceFieldsOf(node).apiAwaitingConfirmation = false;
				applyCacheSuccess();
				persistIfChanged();
				return;
			}

			sourceFieldsOf(node).apiAwaitingConfirmation = true;
			persistIfChanged();
		} catch (err) {
			sourceFieldsOf(node).apiCache = emptyCache(sourceFieldsOf(node).apiCache, now(), err instanceof Error ? err.message : "Unexpected error");
			persistIfChanged();
		}
	}
}
