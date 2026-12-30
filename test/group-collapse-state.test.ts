import { describe, expect, it } from "vitest";
import { GroupCollapseState, GROUP_COLLAPSE_IDS } from "../src/group-collapse-state";

describe("group collapse state", () => {
	it("starts expanded and only persists closed sections", () => {
		const state = new GroupCollapseState();
		for (const group of GROUP_COLLAPSE_IDS) expect(state.get("A.md", group)).toBe(false);
		expect(state.set("A.md", "tasks", true)).toBe(true);
		expect(state.set("A.md", "tasks", true)).toBe(false);
		expect(state.toJSON()).toEqual({ "A.md\ntasks": true });
		expect(state.set("A.md", "tasks", false)).toBe(true);
		expect(state.set("A.md", "tasks", false)).toBe(false);
		expect(state.toJSON()).toEqual({});
	});

	it("keeps notes, separate/combined mode, periods and outgoing independent", () => {
		const state = new GroupCollapseState();
		for (const group of ["tasks", "combined", "created-day", "outgoing"] as const) state.set("A.md", group, true);
		expect(state.get("A.md", "backlinks")).toBe(false);
		expect(state.get("A.md", "created-week")).toBe(false);
		expect(state.get("A.md", "unlinked")).toBe(false);
		for (const group of GROUP_COLLAPSE_IDS) expect(state.get("B.md", group)).toBe(false);
		const restored = new GroupCollapseState(JSON.parse(JSON.stringify(state.toJSON())) as unknown);
		expect(restored.toJSON()).toEqual(state.toJSON());
	});

	it("ignores legacy or malformed section state without touching card data", () => {
		const legacyCards = { "A.md\nB.md": true };
		const state = new GroupCollapseState({
			...legacyCards,
			"A.md\ntasks": true,
			"A.md\nbacklinks": false,
			"A.md\nunknown": true,
			"A.md\nunlinked\nextra": true,
			"\ntasks": true,
			"B.md\ncreated-day": "true",
		});
		expect(state.toJSON()).toEqual({ "A.md\ntasks": true });
		expect(legacyCards).toEqual({ "A.md\nB.md": true });
		for (const saved of [null, 5, [], "text", undefined]) expect(new GroupCollapseState(saved).toJSON()).toEqual({});
	});

	it("moves only the renamed note's state and prunes deleted notes", () => {
		const state = new GroupCollapseState();
		state.set("A.md", "tasks", true);
		state.set("A.md", "created-day", true);
		state.set("B.md", "combined", true);
		expect(state.rename("Missing.md", "New.md")).toBe(false);
		expect(state.rename("A.md", "Folder/Renamed.md")).toBe(true);
		expect(state.get("A.md", "tasks")).toBe(false);
		expect(state.get("Folder/Renamed.md", "tasks")).toBe(true);
		expect(state.get("Folder/Renamed.md", "created-day")).toBe(true);
		expect(state.get("B.md", "combined")).toBe(true);
		expect(state.prune(path => path === "Folder/Renamed.md")).toBe(true);
		expect(state.prune(() => true)).toBe(false);
		expect(state.get("B.md", "combined")).toBe(false);
		expect(state.get("Folder/Renamed.md", "tasks")).toBe(true);
	});
});
