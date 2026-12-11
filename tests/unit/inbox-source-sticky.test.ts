import { afterEach, describe, expect, it } from "vitest";
import { AtlasExplorerView } from "../../src/explorer-view";

// PR-4 (G1, E12), Atlas-28 (G2): the sticky header geometry through the real `updateStickyLayout` and
// `sectionStuckTarget` with explicit boxes (jsdom has no layout). There are two sticky headers now, the bucket's
// and the one Inbox's: a Tephra source is a row inside the Inbox, not a header of its own.
type Proto = Record<string, (...args: unknown[]) => unknown>;
const proto = AtlasExplorerView.prototype as unknown as Proto;

function box(top: number, height: number): HTMLElement {
	const el = document.createElement("div");
	el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON() {} }) as DOMRect;
	return el;
}

function build(viewport = 600) {
	const body = document.createElement("div");
	let height = viewport;
	Object.defineProperty(body, "clientHeight", { get: () => height, configurable: true });
	Object.defineProperty(body, "scrollHeight", { value: 5000 });
	body.getBoundingClientRect = () => ({ top: 0, height: viewport, bottom: viewport, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON() {} }) as DOMRect;
	const inboxSection = document.createElement("div");
	const inboxHeader = box(0, 30);
	inboxSection.appendChild(inboxHeader);
	body.appendChild(inboxSection);
	document.body.appendChild(body); // the layout pass skips a detached pane
	const fake = { stickyEls: { body, bucketHeader: box(0, 40), bucketWrap: box(40, 100), inboxHeader, inboxWrap: box(500, 100) } };
	return { fake, body, inboxSection, setHeight: (px: number) => void (height = px) };
}

afterEach(() => document.body.replaceChildren());

describe("updateStickyLayout with the one Inbox section", () => {
	it("feeds the bucket header's height to the CSS and writes no per-source variables", () => {
		const { fake, body, inboxSection } = build();
		proto.updateStickyLayout.call(fake);
		expect(body.style.getPropertyValue("--atlas-bucket-label-h")).toBe("40px");
		expect(body.classList.contains("atlas-sticky-disabled")).toBe(false);
		expect(inboxSection.style.getPropertyValue("--atlas-section-bottom")).toBe("");
		expect(inboxSection.style.getPropertyValue("--atlas-section-top")).toBe("");
	});

	it("turns sticky off when the two headers leave no room for a row, and back on when there is", () => {
		const { fake, body, setHeight } = build(80); // 40 + 30 = 70, room left 10 < one row
		proto.updateStickyLayout.call(fake);
		expect(body.classList.contains("atlas-sticky-disabled")).toBe(true);
		setHeight(600);
		proto.updateStickyLayout.call(fake);
		expect(body.classList.contains("atlas-sticky-disabled")).toBe(false);
	});
});

describe("sectionStuckTarget with the one Inbox section", () => {
	it("the Inbox's target leaves the bucket's header stacked above it", () => {
		const { fake } = build();
		// wrap top 500, header 30 -> header top 470; stack = bucket header 40
		expect(proto.sectionStuckTarget.call(fake, "inbox")).toBe(470 - 40);
	});

	it("the bucket's target needs no stack", () => {
		const { fake } = build();
		expect(proto.sectionStuckTarget.call(fake, "bucket")).toBe(0);
	});

	it("a key that is no longer a section (the old `source:<name>` headers) is 0", () => {
		expect(proto.sectionStuckTarget.call(build().fake, "source:nope")).toBe(0);
	});
});
