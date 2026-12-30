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

	it("migrates nested notes on a single folder rename without touching sibling prefixes", () => {
		const state = new GroupCollapseState();
		state.set("foo/Note.md", "tasks", true);
		state.set("foo/nested/Note.md", "outgoing", true);
		state.set("foobar/Note.md", "combined", true);
		state.set("foo.md", "unlinked", true);
		state.set("new/Note.md", "tasks", true); // collision retains the collapsed state
		state.set("new/Note.md", "backlinks", true);
		expect(state.renameFolder("foo", "new")).toBe(true);
		expect(state.toJSON()).toEqual({
			"new/Note.md\ntasks": true,
			"new/nested/Note.md\noutgoing": true,
			"foobar/Note.md\ncombined": true,
			"foo.md\nunlinked": true,
			"new/Note.md\nbacklinks": true,
		});
		expect(state.renameFolder("foo", "elsewhere")).toBe(false);
		expect(state.renameFolder("new", "new")).toBe(false);
		expect(state.rename("new/Note.md", "new/Note.md")).toBe(false);
	});

	it("moves a snapshot of nested folder paths exactly once", () => {
		const state = new GroupCollapseState();
		state.set("old/Note.md", "tasks", true);
		state.set("old/sub/Note.md", "backlinks", true);
		expect(state.renameFolder("old", "old/sub")).toBe(true);
		expect(state.toJSON()).toEqual({
			"old/sub/Note.md\ntasks": true,
			"old/sub/sub/Note.md\nbacklinks": true,
		});
	});
});
