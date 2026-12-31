import { describe, expect, it, vi } from "vitest";
import { type App, TFile } from "obsidian";
import { findBacklinkSources, findCreatedIn, VaultIndex } from "../src/backlink-index";

vi.mock("obsidian", async () => ({ TFile: class {}, moment: (await import("moment")).default }));

function note(basename: string, ctime = 100) {
	return Object.assign(new TFile(), { basename, path: basename + ".md", extension: "md", stat: { ctime } });
}

function fixture() {
	const target = note("Test");
	const other = note("A Test");
	const files = [target, other, note("Tester", 200)];
	const getMarkdownFiles = vi.fn(() => files);
	const getFileCache = vi.fn((file: TFile) => ({ frontmatter: { created: file === other ? "2026-01-01" : "" } }));
	const app = { vault: { getMarkdownFiles }, metadataCache: { getFileCache, resolvedLinks: {} } } as unknown as App;
	const index = new VaultIndex(app);
	const excluded = { folders: [] as string[], notes: [] as string[] };
	const titles = () => findBacklinkSources(app, target, {
		excluded, includeTitleMatches: true, includePropertyLinks: true,
	}, index).map(s => s.file);
	const dates = (start: number, end: number, key = "created") =>
		findCreatedIn(app, target, { start, end }, key, excluded, index).map(s => s.file);
	return { index, files, other, excluded, getMarkdownFiles, getFileCache, titles, dates };
}

describe("shared vault index", () => {
	it("reuses matches, applies current exclusions and rebuilds after structural changes", () => {
		const { titles, other, excluded, index, getMarkdownFiles, files } = fixture();
		expect(titles()).toEqual([other]);
		excluded.notes.push(other.path);
		expect(titles()).toEqual([]);
		expect(getMarkdownFiles).toHaveBeenCalledTimes(1);
		Object.assign(other, note("Tested"));
		const added = note("New Test");
		files.push(added);
		index.reset();
		expect(titles()).toEqual([added]);
		files.pop();
		index.reset();
		expect(titles()).toEqual([]);
	});

	it("keeps the date index current across create, delete and extension changes", () => {
		const { dates, index, files, getMarkdownFiles } = fixture();
		expect(dates(100, 200)).toEqual([]);
		const file = note("Added");
		files.push(file);
		index.structureChanged(file);
		expect(dates(100, 200)).toEqual([file]);
		Object.assign(file, { extension: "txt" });
		index.structureChanged(file);
		expect(dates(100, 200)).toEqual([]);
		Object.assign(file, { extension: "md" });
		index.structureChanged(file);
		expect(dates(100, 200)).toEqual([file]);
		files.pop();
		index.structureChanged(file, true);
		expect(dates(100, 200)).toEqual([]);
		expect(getMarkdownFiles).toHaveBeenCalledTimes(1);
	});

	it("refreshes only dirty dates and respects property changes and half-open ranges", () => {
		const { dates, index, other, getFileCache, getMarkdownFiles } = fixture();
		const midnight = new Date(2026, 0, 1).valueOf();
		expect(dates(midnight - 1, midnight)).toEqual([]);
		expect(dates(midnight, midnight + 1)).toEqual([other]);
		expect(getMarkdownFiles).toHaveBeenCalledTimes(1);
		expect(getFileCache).toHaveBeenCalledTimes(3);
		getFileCache.mockReturnValue({ frontmatter: { created: "invalid" } });
		index.changed(other);
		index.changed(other);
		expect(dates(midnight, midnight + 1)).toEqual([]);
		expect(dates(100, 200)).toEqual([other]);
		expect(getFileCache).toHaveBeenCalledTimes(4);
		expect(dates(100, 200, "other")).toEqual([other]);
		expect(getMarkdownFiles).toHaveBeenCalledTimes(2);
	});
});
