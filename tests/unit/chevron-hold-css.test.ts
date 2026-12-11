import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOLD_CHEVRON_CLASS } from "../../src/hierarchy-chevron";

/** G16 (PR-9): static checks on the chevron slot's touch rules. jsdom has no layout, so these read the stylesheet
 * itself, as `explorer-scroll-css.test.ts` does: the modifier class carries the three touch properties, the shared
 * `.atlas-chevron` rule does not, and an empty slot keeps a hit area. */

const css = readFileSync(join(__dirname, "..", "..", "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = Array.from(css.matchAll(/([^{}]+)\{([^}]*)\}/g), (m) => ({ selectors: m[1].trim(), body: m[2] }));
const declared = (body: string, prop: string): string | null => {
	const m = body.match(new RegExp(`(?:^|;|\\s)${prop.replace(/[-]/g, "\\-")}\\s*:\\s*([^;]+)`));
	return m ? m[1].trim() : null;
};
const modifierRules = rules.filter((r) => r.selectors === `.${HOLD_CHEVRON_CLASS}`);

describe("G16 the slot's touch rules sit on a modifier class", () => {
	it("the class is atlas-chevron-hold and the stylesheet has exactly one rule for it", () => {
		expect(HOLD_CHEVRON_CLASS).toBe("atlas-chevron-hold");
		expect(modifierRules).toHaveLength(1);
	});

	it("sets -webkit-touch-callout: none, user-select: none and touch-action: manipulation", () => {
		const body = modifierRules[0].body;
		expect(declared(body, "-webkit-touch-callout")).toBe("none");
		expect(declared(body, "user-select")).toBe("none");
		expect(declared(body, "-webkit-user-select")).toBe("none"); // iOS Safari's own spelling
		expect(declared(body, "touch-action")).toBe("manipulation");
	});

	it("the shared .atlas-chevron rule (and its other variants) carry none of the three", () => {
		const shared = rules.filter((r) => r.selectors.split(",").some((s) => /\.atlas-chevron(?![\w-])/.test(s)) && r.selectors !== `.${HOLD_CHEVRON_CLASS}`);
		expect(shared.length).toBeGreaterThan(0);
		for (const r of shared) {
			expect(r.body, r.selectors).not.toMatch(/touch-callout|user-select|touch-action/);
		}
	});

	it("no rule other than the modifier sets those properties on a chevron selector", () => {
		const others = rules.filter((r) => /chevron/.test(r.selectors) && /touch-callout|touch-action/.test(r.body));
		expect(others.map((r) => r.selectors)).toEqual([`.${HOLD_CHEVRON_CLASS}`]);
	});
});

describe("G16 an empty slot keeps a hit area", () => {
	it("the modifier gives a non-zero min-width and min-height (an empty flex child has no height of its own)", () => {
		const body = modifierRules[0].body;
		const w = Number.parseFloat(declared(body, "min-width") ?? "0");
		const h = Number.parseFloat(declared(body, "min-height") ?? "0");
		expect(w).toBeGreaterThan(0);
		expect(h).toBeGreaterThan(0);
	});

	it("the shared rule's 14px width is not narrowed by the modifier", () => {
		const shared = rules.find((r) => r.selectors === ".atlas-chevron")!;
		const width = Number.parseFloat(declared(shared.body, "width") ?? "0");
		const min = Number.parseFloat(declared(modifierRules[0].body, "min-width") ?? "0");
		expect(width).toBeGreaterThan(0);
		expect(min).toBeLessThanOrEqual(width);
	});

	it("the modifier does not change the layout of the rows: no margin, padding, position or display", () => {
		expect(modifierRules[0].body).not.toMatch(/^\s*(margin|padding|position|display|width|height|top|left)[\w-]*\s*:/m);
	});
});
