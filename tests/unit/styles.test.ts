import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(__dirname, "..", "..", "styles.css"), "utf8");

/** Pulls a rule body out of the raw stylesheet text by selector, e.g. `.atlas-row-text { ... }`. The selector must
 * start its line (or follow a `,` of a selector list), so `.atlas-row-text` is the shared rule and never the tail of a
 * scoped `.atlas-row-inbox-source .atlas-row-text` one. */
function ruleBody(selector: string): string {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
	if (!match) throw new Error(`No CSS rule found for ${selector}`);
	return match[1];
}

describe("styles.css — API row rendering (T1/T2/T3)", () => {
	it("T1/T3: defines the API connection dot and every dot state as a visible shape", () => {
		const dot = ruleBody(".atlas-api-connection-dot");
		expect(dot).toMatch(/width\s*:/);
		expect(dot).toMatch(/height\s*:/);
		expect(dot).toMatch(/border-radius\s*:/);

		for (const state of ["green", "grey", "red"]) {
			const stateRule = ruleBody(`.atlas-api-dot-${state}`);
			expect(stateRule).toMatch(/background(-color)?\s*:/);
		}
	});

	it("R22: the shared row-text rule has no fixed-length min-width floor, so short labels on any row kind don't get padded with blank space", () => {
		const text = ruleBody(".atlas-row-text");
		expect(text).toMatch(/min-width\s*:\s*0\b/);
	});

	it("T2: gives the not-found API row's label a shrink floor so it can't be squeezed to zero width, scoped to that row shape only", () => {
		const text = ruleBody(".atlas-row-api-item.atlas-not-found .atlas-row-text");
		expect(text).toMatch(/min-width\s*:\s*(?!0\b)/);
	});

	it("R21: does not give the row label a positive flex-grow, so it can't expand and push trailing badges/text to the row's edge", () => {
		const text = ruleBody(".atlas-row-text");
		const shorthand = text.match(/flex\s*:\s*([^;]+);/);
		if (shorthand) {
			const grow = shorthand[1].trim().split(/\s+/)[0];
			expect(Number(grow)).toBe(0);
		}
		const longhand = text.match(/flex-grow\s*:\s*([^;]+);/);
		if (longhand) {
			expect(Number(longhand[1].trim())).toBe(0);
		}
	});

	it("T2: constrains the secondary span(s) so they share the shrink instead of hogging space", () => {
		const secondary = ruleBody(".atlas-row-secondary");
		expect(secondary).toMatch(/min-width\s*:/);
		expect(secondary).toMatch(/(max-width|overflow)\s*:/);
	});
});

describe("styles.css — PR-6 fix 3: sample-field chips render one per line, not concatenated text", () => {
	it("stacks the sample-field chips container in a column, one field per line", () => {
		const chips = ruleBody(".atlas-api-field-chips");
		expect(chips).toMatch(/display\s*:\s*flex/);
		expect(chips).toMatch(/flex-direction\s*:\s*column/);
	});

	it("gives each sample field a distinct, bordered draggable chip rather than bare text", () => {
		const chip = ruleBody(".atlas-api-field-chip");
		expect(chip).toMatch(/border\s*:/);
		expect(chip).toMatch(/(cursor)\s*:/);
	});
});

describe("styles.css — Atlas-28 (G6): the single-Inbox source row", () => {
	const flexShrink = (body: string) => body.match(/flex-shrink\s*:\s*([^;]+);/)?.[1].trim();

	it("the name truncates (flex: 1, min-width: 0) on the source row only; a remote row's name keeps a floor so it never collapses to 0; the shared .atlas-row-text keeps R21 (no grow) and R22 (min-width 0)", () => {
		const scoped = ruleBody(".atlas-row-inbox-source .atlas-row-text");
		expect(scoped).toMatch(/flex\s*:\s*1\s*;/);
		expect(scoped).toMatch(/min-width\s*:\s*0\s*;/);
		expect(ruleBody(".atlas-row-inbox-source[data-remote-kind] .atlas-row-text")).toMatch(/min-width\s*:\s*min\(\s*[1-9][\d.]*(em|px|ch)\s*,\s*[1-9][\d.]*%\s*\)\s*;/);
		const shared = ruleBody(".atlas-row-text");
		expect(shared).toMatch(/min-width\s*:\s*0\b/);
		expect(shared).not.toMatch(/flex\s*:\s*1\b/);
		expect(shared).not.toMatch(/flex-grow\s*:\s*[1-9]/);
	});

	it("a source row is the list's fixed 28px row height (the shared .atlas-row leaves it to its content, 23px)", () => {
		const body = ruleBody(".atlas-row-inbox-source");
		expect(body).toMatch(/height\s*:\s*28px\s*;/);
		expect(body).toMatch(/box-sizing\s*:\s*border-box/);
		// the CSS height and the virtual list's row pitch are one number
		expect(readFileSync(join(__dirname, "..", "..", "src", "explorer-view.ts"), "utf8")).toMatch(/const INBOX_ROW_HEIGHT = 28;/);
	});

	it("the icon, count, (missing) / (Tephra offline) and hover + never shrink, so none is clipped off the row", () => {
		const group = css.match(/((?:\.atlas-row-inbox-source [^,{]+,\s*)+\.atlas-row-inbox-source [^,{]+)\{([^}]*)\}/g)!.find((rule) => /flex-shrink\s*:\s*0/.test(rule))!;
		for (const part of [".atlas-source-icon", ".atlas-count-badge", ".atlas-section-missing", ".atlas-section-offline", ".atlas-source-add-btn"]) {
			expect(group, part).toContain(`.atlas-row-inbox-source ${part}`);
		}
		expect(group).not.toContain("remote");
		expect(flexShrink(group.slice(group.indexOf("{")))).toBe("0");
	});

	it("the remote badge and status line shrink and ellipsize instead of pushing the + off a narrow row, on one shrink factor", () => {
		const group = css.match(/\.atlas-row-inbox-source \.atlas-remote-badge,\s*\.atlas-row-inbox-source \.atlas-section-remote-status\s*\{([^}]*)\}/)![1];
		expect(group).toMatch(/min-width\s*:\s*0\s*;/);
		expect(group).toMatch(/overflow\s*:\s*hidden\s*;/);
		expect(group).toMatch(/text-overflow\s*:\s*ellipsis\s*;/);
		expect(flexShrink(group)).toBe("1");
		// no later rule gives either one a heavier shrink weight again: the status line was squeezed to 0px by weight 100 (T5)
		for (const selector of [".atlas-row-inbox-source .atlas-remote-badge", ".atlas-row-inbox-source .atlas-section-remote-status"]) {
			const weights = [...ruleBody(selector).matchAll(/flex-shrink\s*:\s*([^;]+);/g)].map((m) => m[1].trim());
			expect(weights.every((w) => w === "1"), selector).toBe(true);
		}
	});

	it("the status line and the badge each keep a non-zero floor, so neither collapses to 0px (T5, T8): the status 3em or 11% of a narrow row, the badge 1.6em or 12% (its first character and an ellipsis)", () => {
		// the group rule sets `min-width: 0` for both and ends with the status selector, so take the rule that sets a non-zero floor
		const floorOf = (selector: string): string | undefined => {
			const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const bodies = [...css.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]);
			return bodies.map((body) => body.match(/min-width\s*:\s*([^;]+);/)?.[1].trim()).find((v) => v !== undefined && v !== "0");
		};
		expect(floorOf(".atlas-row-inbox-source .atlas-section-remote-status")).toMatch(/^min\(\s*[1-9][\d.]*em\s*,\s*[1-9][\d.]*%\s*\)$/);
		expect(floorOf(".atlas-row-inbox-source .atlas-remote-badge")).toMatch(/^min\(\s*[1-9][\d.]*em\s*,\s*[1-9][\d.]*%\s*\)$/);
		expect(css).toMatch(/\n\.atlas-row-inbox-source \.atlas-section-remote-status\s*\{[^}]*max-width\s*:\s*10em\s*;/);
	});

	it("when a Drive source has two badges and a status, the second badge and the status keep a smaller non-zero floor, so the + stays on the row", () => {
		for (const selector of [".atlas-row-inbox-source .atlas-remote-badge ~ .atlas-remote-badge", ".atlas-row-inbox-source .atlas-remote-badge ~ .atlas-remote-badge ~ .atlas-section-remote-status"]) {
			expect(ruleBody(selector), selector).toMatch(/min-width\s*:\s*min\(\s*[1-9]?[\d.]*em\s*,\s*[1-9][\d.]*%\s*\)\s*;/);
		}
	});

	it("the hover + is hidden until hover or focus, and always shown where there is no hover", () => {
		const own = [...css.matchAll(/\n\.atlas-row-inbox-source \.atlas-source-add-btn\s*\{([^}]*)\}/g)].map((m) => m[1]).find((body) => /display/.test(body))!;
		expect(own).toMatch(/opacity\s*:\s*0\s*;/);
		expect(css).toMatch(/\.atlas-row-inbox-source:hover \.atlas-source-add-btn,\s*\.atlas-row-inbox-source:focus-within \.atlas-source-add-btn\s*\{[^}]*opacity\s*:\s*1/);
		expect(css).toMatch(/@media \(hover: none\)\s*\{\s*\.atlas-row-inbox-source \.atlas-source-add-btn\s*\{[^}]*opacity\s*:\s*1/);
	});

	it("G9: nothing of the drag-to-gap strip is left", () => {
		expect(css).not.toContain("atlas-inbox-gap");
	});
});
