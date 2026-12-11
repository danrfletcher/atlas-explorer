import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Hierarchies per item PR-4: the Module contents Hide / unhide bullet says what the shipped build does
 * (right-click, rows that vanish, the Show hidden control), reading the real markdown with `fs`. */

const ROOT = resolve(__dirname, "../..");
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), "utf8");

function section(markdown: string, heading: string): string {
	const lines = markdown.split("\n");
	const start = lines.findIndex((line) => line === `## ${heading}`);
	if (start === -1) throw new Error(`no section "${heading}"`);
	let end = lines.length;
	for (let i = start + 1; i < lines.length; i++) {
		if (/^## /.test(lines[i])) {
			end = i;
			break;
		}
	}
	return lines.slice(start, end).join("\n");
}

describe("Module contents docs: Hide / unhide", () => {
	const bullet = () => {
		const text = section(read("docs/using-the-explorer.md"), "Module contents");
		const line = text.split("\n").find((l) => l.startsWith("- **Hide / unhide**"));
		if (!line) throw new Error("no Hide / unhide bullet");
		return line;
	};

	it("no longer mentions the eye button or says hidden rows are only dimmed", () => {
		expect(read("docs/using-the-explorer.md")).not.toMatch(/eye button/i);
		expect(bullet()).not.toMatch(/\beye\b/i);
		expect(bullet()).not.toContain("Hidden rows are dimmed, and");
	});

	it("says right-click, rows that leave the list, and the Show hidden / Hide hidden control", () => {
		const text = bullet();
		expect(text).toContain("right-click");
		expect(text).toContain("leaves the list");
		expect(text).toContain("**Show hidden**");
		expect(text).toContain("**Hide hidden**");
		expect(text).toContain("per module and per view");
	});

	it("keeps the sub-folder-module, notice and link-promotion rules", () => {
		const text = bullet();
		expect(text).toContain("unhiding it from either place unhides it everywhere");
		expect(text).toContain("notice with an **Unhide** button");
		expect(text).toContain("none vanish");
		expect(text).toContain("A hidden item that only a link promoted stays out of the inbox");
		expect(text).toContain("Nothing on disk changes");
	});
});

describe("styles.css: the eye button is gone", () => {
	it("has no .atlas-module-item-hide rule", () => {
		expect(read("styles.css")).not.toContain("atlas-module-item-hide");
	});

	it("src has no .atlas-module-item-hide element either", () => {
		expect(read("src/explorer-view.ts")).not.toContain("atlas-module-item-hide");
	});
});
