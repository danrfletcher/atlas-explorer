import { describe, expect, it } from "vitest";
import { DEFAULT_ROOT_DEPTH, DEPTH_LABELS, DEPTH_STATES, canResetDepth, depthChoicesFor, depthMenuModel, listsChildren, ownDepthOf, parentPathOf, resolveDepth, rootDepthOf } from "../../src/hierarchy-depth";
import type { DepthMap } from "../../src/hierarchy-depth";

/** PR-7 (G7, G18): the pure depth rule over plain path trees and one sparse map. No Obsidian, no vault. */

const R = "FDE Play";
const REPS = `${R}/Reps`;
const APPS = `${REPS}/Applications`;
const DEEP = `${APPS}/2026`;
const OTHER = `${R}/Other`;
const OTHER_KID = `${OTHER}/Kid`;

interface Case {
	name: string;
	map: DepthMap | undefined;
	row: string;
	want: "off" | "one" | "all";
}

const resolveCases: Case[] = [
	// no setting anywhere: the module's Disk is One level, so its direct folders are Off
	{ name: "no map: the root is One level", map: undefined, row: R, want: "one" },
	{ name: "no map: a direct folder is Off", map: undefined, row: REPS, want: "off" },
	{ name: "no map: a deeper folder is Off", map: undefined, row: APPS, want: "off" },
	{ name: "empty map behaves like no map", map: {}, row: REPS, want: "off" },
	// the root's own setting
	{ name: "root All: a direct folder follows it", map: { [R]: "all" }, row: REPS, want: "all" },
	{ name: "root All: a deep folder follows it", map: { [R]: "all" }, row: DEEP, want: "all" },
	{ name: "root One (explicit): a direct folder is Off", map: { [R]: "one" }, row: REPS, want: "off" },
	{ name: "root stored Off reads as the default One level", map: { [R]: "off" }, row: R, want: "one" },
	// a folder's own setting beats the ancestor
	{ name: "a child with its own All beats the module's One level", map: { [R]: "one", [REPS]: "all" }, row: REPS, want: "all" },
	{ name: "the child's All reaches its subtree", map: { [REPS]: "all" }, row: DEEP, want: "all" },
	{ name: "a child with its own Off beats the module's All", map: { [R]: "all", [REPS]: "off" }, row: REPS, want: "off" },
	{ name: "a child's Off holds for what is under it", map: { [R]: "all", [REPS]: "off" }, row: APPS, want: "off" },
	{ name: "own Off under an All subtree: a sibling still follows All", map: { [R]: "all", [REPS]: "off" }, row: OTHER, want: "all" },
	// nearest ancestor wins
	{ name: "nearest ancestor: Applications Off under Reps All", map: { [REPS]: "all", [APPS]: "off" }, row: APPS, want: "off" },
	{ name: "nearest ancestor: Applications' child follows Applications' Off", map: { [REPS]: "all", [APPS]: "off" }, row: DEEP, want: "off" },
	{ name: "nearest ancestor: a folder at One level makes its own folders Off", map: { [R]: "all", [REPS]: "one" }, row: APPS, want: "off" },
	{ name: "nearest ancestor: a folder at One level has its own All below it", map: { [R]: "all", [REPS]: "one", [APPS]: "all" }, row: DEEP, want: "all" },
	{ name: "nearest ancestor: a grandparent's All reaches past an unset parent", map: { [REPS]: "all" }, row: DEEP, want: "all" },
	// a path that is not under the root is not part of this hierarchy
	{ name: "a path outside the root is Off", map: { [R]: "all" }, row: "Elsewhere/Reps", want: "off" },
	{ name: "a sibling folder with the root as a name prefix is outside it", map: { [R]: "all" }, row: `${R} Two/Reps`, want: "off" },
	// hostile stored values read as no setting
	{ name: "a numeric value is no setting", map: { [R]: "all", [REPS]: 2 as never }, row: REPS, want: "all" },
	{ name: "the string \"2\" is no setting", map: { [R]: "all", [REPS]: "2" as never }, row: REPS, want: "all" },
	{ name: "null is no setting", map: { [R]: "all", [REPS]: null as never }, row: REPS, want: "all" },
	{ name: "a hostile root value reads as the default", map: { [R]: 7 as never }, row: R, want: "one" },
];

describe("G7 — resolveDepth", () => {
	it.each(resolveCases)("$name", ({ map, row, want }) => {
		expect(resolveDepth(map, R, row)).toBe(want);
	});

	it("is computed live: the same map object resolves a descendant differently after an ancestor changes, with no write to the descendant", () => {
		const map: Record<string, "off" | "one" | "all"> = { [R]: "one" };
		expect(resolveDepth(map, R, DEEP)).toBe("off");
		map[R] = "all";
		expect(resolveDepth(map, R, DEEP)).toBe("all");
		expect(Object.keys(map)).toEqual([R]);
	});

	it("a nested explicit setting is not overridden when an ancestor changes (Reps All, Applications Off, Reps One and back)", () => {
		const map: Record<string, "off" | "one" | "all"> = { [REPS]: "all", [APPS]: "off" };
		expect(resolveDepth(map, R, APPS)).toBe("off");
		map[REPS] = "one";
		expect(resolveDepth(map, R, APPS)).toBe("off");
		map[REPS] = "all";
		expect(resolveDepth(map, R, APPS)).toBe("off");
		expect(map[APPS]).toBe("off");
	});

	it("does not mistake an Object.prototype name for a stored setting", () => {
		for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
			expect(ownDepthOf({}, `${R}/${name}`)).toBeUndefined();
			expect(resolveDepth({}, R, `${R}/${name}`)).toBe("off");
		}
	});

	it("a deep path resolves without recursion trouble", () => {
		const deep = `${R}/${Array.from({ length: 500 }, (_, i) => `d${i}`).join("/")}`;
		expect(resolveDepth({ [R]: "all" }, R, deep)).toBe("all");
		expect(resolveDepth({ [R]: "one" }, R, deep)).toBe("off");
	});
});

describe("G7 — the three states and nothing else (F3)", () => {
	it("admits exactly off, one and all, labelled without a number", () => {
		expect([...DEPTH_STATES]).toEqual(["off", "one", "all"]);
		expect(DEPTH_LABELS).toEqual({ off: "Off", one: "One level", all: "All levels" });
		expect(Object.values(DEPTH_LABELS).some((label) => /\d/.test(label))).toBe(false);
		expect(DEFAULT_ROOT_DEPTH).toBe("one");
	});

	it("listsChildren is false only for Off", () => {
		expect(DEPTH_STATES.map(listsChildren)).toEqual([false, true, true]);
	});

	it("rootDepthOf is One level unless the root holds All", () => {
		expect(rootDepthOf(undefined, R)).toBe("one");
		expect(rootDepthOf({ [R]: "one" }, R)).toBe("one");
		expect(rootDepthOf({ [R]: "all" }, R)).toBe("all");
		expect(rootDepthOf({ [R]: "off" }, R)).toBe("one");
	});

	it("parentPathOf", () => {
		expect(parentPathOf("A/B/C")).toBe("A/B");
		expect(parentPathOf("A")).toBe("");
	});
});

describe("G7 / G18 — what a row's menu offers, and Reset visibility", () => {
	it("the module's own Disk offers One level and All levels, never Off, and never Reset", () => {
		expect(depthChoicesFor(R, R)).toEqual(["one", "all"]);
		expect(canResetDepth({ [R]: "all" }, R, R)).toBe(false);
		expect(depthMenuModel(undefined, R, R)).toEqual({ choices: ["one", "all"], current: "one", showReset: false });
		expect(depthMenuModel({ [R]: "all" }, R, R)).toEqual({ choices: ["one", "all"], current: "all", showReset: false });
	});

	it("a folder row offers Off, One level and All levels", () => {
		expect(depthChoicesFor(R, REPS)).toEqual(["off", "one", "all"]);
	});

	it("Reset shows only while the folder row has its own setting", () => {
		expect(canResetDepth(undefined, R, REPS)).toBe(false);
		expect(canResetDepth({ [R]: "all" }, R, REPS)).toBe(false); // inherited is not its own
		expect(canResetDepth({ [REPS]: "all" }, R, REPS)).toBe(true);
		expect(canResetDepth({ [REPS]: "off" }, R, REPS)).toBe(true);
		expect(canResetDepth({ [REPS]: 2 as never }, R, REPS)).toBe(false); // a hostile value is no setting
	});

	it("marks the resolved state as current, inherited or own", () => {
		expect(depthMenuModel({ [R]: "all" }, R, APPS)).toEqual({ choices: ["off", "one", "all"], current: "all", showReset: false });
		expect(depthMenuModel({ [R]: "all", [APPS]: "off" }, R, APPS)).toEqual({ choices: ["off", "one", "all"], current: "off", showReset: true });
		expect(depthMenuModel(undefined, R, OTHER_KID)).toEqual({ choices: ["off", "one", "all"], current: "off", showReset: false });
	});

	it("after Reset (the key removed) the row follows its nearest ancestor again", () => {
		const map: Record<string, "off" | "one" | "all"> = { [REPS]: "all", [APPS]: "off" };
		expect(resolveDepth(map, R, APPS)).toBe("off");
		delete map[APPS];
		expect(resolveDepth(map, R, APPS)).toBe("all");
		expect(canResetDepth(map, R, APPS)).toBe(false);
	});
});
