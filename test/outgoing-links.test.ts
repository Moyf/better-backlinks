import { describe, expect, it, vi } from "vitest";
import { TFile, type App, type CachedMetadata } from "obsidian";
import { findOutgoingLinks } from "../src/outgoing-links";
import { DEFAULT_SETTINGS } from "../src/settings";
import { compareBy } from "../src/sort";

vi.mock("obsidian", () => ({
	getLinkpath: (link: string) => link.split("#")[0] ?? "",
	TFile: class {},
}));

function file(path: string, mtime = 0, ctime = 0): TFile {
	const leaf = path.split("/").at(-1) ?? path;
	return Object.assign(new TFile(), {
		path,
		basename: leaf.replace(/\.[^.]+$/, ""),
		extension: leaf.split(".").at(-1) ?? "",
		stat: { mtime, ctime, size: 0 },
	});
}

const pos = (line: number) => ({
	start: { line, col: 0, offset: line * 100 },
	end: { line, col: 10, offset: line * 100 + 10 },
});
const ref = (link: string, line = 1, displayText = link) => ({ link, displayText, original: link, position: pos(line) });
const property = (link: string) => ({ link, key: "related", original: link, displayText: link });
const options: Parameters<typeof findOutgoingLinks>[2] = { includePropertyLinks: true, excluded: { folders: [], notes: [] } };

function fixture() {
	const source = file("Work/Index.md");
	const files = new Map<string, TFile>();
	const links = new Map<string, TFile>();
	let cache: CachedMetadata | null = {};
	const getFileCache = vi.fn((f: TFile) => f.path === source.path ? cache : null);
	const resolve = vi.fn((link: string, from: string) => from === source.path ? links.get(link) ?? null : null);
	const getFileByPath = vi.fn((path: string) => files.get(path) ?? null);
	const noVaultWalk = vi.fn(() => { throw new Error("Outgoing links must not enumerate vault files"); });
	const noRead = vi.fn(() => { throw new Error("Outgoing links must not read note text"); });
	const app = {
		metadataCache: {
			getFileCache,
			getFirstLinkpathDest: resolve,
			resolvedLinks: new Proxy({}, { ownKeys() { throw new Error("No reverse/vault-wide link walk"); } }),
		},
		vault: { getFileByPath, getMarkdownFiles: noVaultWalk, getFiles: noVaultWalk, cachedRead: noRead, read: noRead },
	} as unknown as App;

	const add = (path: string, as: string[], mtime = 0, ctime = 0) => {
		const dest = file(path, mtime, ctime);
		files.set(path, dest);
		for (const link of as) links.set(link, dest);
		return dest;
	};
	return { source, app, files, links, getFileCache, resolve, getFileByPath, noVaultWalk, noRead, add,
		setCache: (next: CachedMetadata | null) => { cache = next; } };
}

function summary(app: App, source: TFile, settings = options) {
	return findOutgoingLinks(app, source, settings).map(({ file, references }) => [file.path, references]);
}

describe("outgoing note references", () => {
	it("is disabled by default", () => {
		expect(DEFAULT_SETTINGS.showOutgoingLinks).toBe(false);
	});

	it("resolves aliases and relative paths from the source, grouping headings and block links but not same basenames", () => {
		const f = fixture();
		f.add("Work/Project.md", ["Project", "./Project", "Work/Project"]);
		f.add("Archive/Project.md", ["../Archive/Project"]);
		f.setCache({ links: [
			ref("Project#Overview", 1, "an alias"),
			ref("./Project#^block", 2),
			ref("Work/Project", 3),
			ref("../Archive/Project#History", 4),
		] });
		expect(summary(f.app, f.source)).toEqual([["Work/Project.md", 3], ["Archive/Project.md", 1]]);
		expect(f.resolve).toHaveBeenCalledWith("./Project", "Work/Index.md");
		expect(f.resolve).toHaveBeenCalledWith("../Archive/Project", "Work/Index.md");
	});

	it("includes note embeds and optionally property references, never attachments, external or missing destinations", () => {
		const f = fixture();
		f.add("Project.md", ["Project"]);
		f.add("Properties.md", ["Properties"]);
		f.add("Media/photo.png", ["photo"]);
		f.add("Media/doc.pdf", ["doc"]);
		f.setCache({
			links: [ref("Project"), ref("https://example.test"), ref("Missing"), ref("doc")],
			embeds: [ref("Project#A"), ref("photo")],
			frontmatterLinks: [property("Project#B"), property("Properties")],
		});
		expect(summary(f.app, f.source)).toEqual([["Project.md", 3], ["Properties.md", 1]]);
		expect(summary(f.app, f.source, { ...options, includePropertyLinks: false })).toEqual([["Project.md", 2]]);
	});

	it("filters same-note links, fenced code references and excluded paths", () => {
		const f = fixture();
		f.links.set("Index", f.source);
		f.add("Secret/Deep/Hidden.md", ["Hidden"]);
		f.add("Private.md", ["Private"]);
		f.add("Secretly/Shown.md", ["Shown"]);
		f.add("CodeOnly.md", ["CodeOnly"]);
		f.setCache({
			links: [ref("#Heading"), ref("Index#^x"), ref("Hidden"), ref("Private"), ref("Shown"), ref("CodeOnly", 8)],
			embeds: [ref("CodeOnly", 9)],
			sections: [{ type: "code", position: { start: pos(7).start, end: pos(10).end } }],
		});
		expect(summary(f.app, f.source, {
			...options, excluded: { folders: ["Secret"], notes: ["Private.md"] },
		})).toEqual([["Secretly/Shown.md", 1]]);
	});

	it("returns no rows when cache has not loaded, is empty, or the source is not Markdown", () => {
		const f = fixture();
		f.setCache(null);
		expect(summary(f.app, f.source)).toEqual([]);
		f.setCache({});
		expect(summary(f.app, f.source)).toEqual([]);
		expect(summary(f.app, file("Photo.png"))).toEqual([]);
		expect(f.resolve).not.toHaveBeenCalled();
	});

	it("reflects changed metadata, source and destination renames, and drops deleted/stale cached destinations", () => {
		const f = fixture();
		const old = f.add("Old.md", ["Old"]);
		f.setCache({ links: [ref("Old"), ref("Old")] });
		expect(summary(f.app, f.source)).toEqual([["Old.md", 2]]);
		f.setCache({ links: [ref("Old")] });
		expect(summary(f.app, f.source)).toEqual([["Old.md", 1]]);
		f.files.delete(old.path);
		expect(summary(f.app, f.source)).toEqual([]); // stale resolver before a cache event
		const dest = f.add("Moved/New.md", ["Moved/New"]);
		f.setCache({ links: [ref("Moved/New#Heading")] });
		f.source.path = "Other/Renamed.md";
		expect(summary(f.app, f.source)).toEqual([[dest.path, 1]]);
		expect(f.resolve).toHaveBeenLastCalledWith("Moved/New", "Other/Renamed.md");
		f.setCache({ links: [] });
		expect(summary(f.app, f.source)).toEqual([]);
	});

	it("uses only the active note cache even in a large vault, resolving each unique linkpath once", () => {
		const f = fixture();
		for (let i = 0; i < 20000; i++) f.files.set(`Large/Note ${i}.md`, file(`Large/Note ${i}.md`));
		f.add("A.md", ["A"]);
		f.add("B.md", ["B"]);
		f.setCache({ links: Array.from({ length: 1000 }, (_, i) => ref(i % 2 ? "A#H" : "B#H")) });
		expect(summary(f.app, f.source)).toEqual([["B.md", 500], ["A.md", 500]]);
		expect(f.getFileCache).toHaveBeenCalledTimes(1);
		expect(f.resolve).toHaveBeenCalledTimes(2);
		expect(f.getFileByPath).toHaveBeenCalledTimes(2);
		expect(f.noVaultWalk).not.toHaveBeenCalled();
		expect(f.noRead).not.toHaveBeenCalled();
	});

	it("uses the existing deterministic name, modified and created sort semantics", () => {
		const f = fixture();
		f.add("Note 10.md", ["N10"], 1, 5);
		f.add("Note 2.md", ["N2"], 3, 2);
		f.setCache({ links: [ref("N10"), ref("N2")] });
		const links = findOutgoingLinks(f.app, f.source, options);
		expect([...links].sort(compareBy("name-asc")).map(x => x.file.basename)).toEqual(["Note 2", "Note 10"]);
		expect([...links].sort(compareBy("modified-desc")).map(x => x.file.basename)).toEqual(["Note 2", "Note 10"]);
		expect([...links].sort(compareBy("created-desc")).map(x => x.file.basename)).toEqual(["Note 10", "Note 2"]);
	});

	it("applies the existing exact vault-path exclusions to all outgoing reference types", () => {
		const f = fixture();
		f.add("Root.md", ["Root"]);
		f.add("Root copy.md", ["Root copy"]);
		f.add("Archive/Hidden.md", ["Hidden"]);
		f.add("Archive/Sub/Nested.md", ["Nested"]);
		f.add("Archive2/Allowed.md", ["Allowed"]);
		f.add("archive/Case distinct.md", ["Case distinct"]);
		f.add("Archive.md", ["Archive file"]);
		f.setCache({
			links: [ref("Root"), ref("Root copy"), ref("Hidden"), ref("Archive file")],
			embeds: [ref("Nested"), ref("Allowed")],
			frontmatterLinks: [property("Hidden"), property("Case distinct")],
		});
		expect(summary(f.app, f.source, {
			...options, excluded: { folders: ["/Archive/"], notes: ["Root.md"] },
		})).toEqual([
			["Root copy.md", 1], ["Archive.md", 1], ["Archive2/Allowed.md", 1], ["archive/Case distinct.md", 1],
		]);
		// The viewed note is not itself a row. Excluding it does not hide other destinations.
		expect(summary(f.app, f.source, {
			...options, excluded: { folders: ["Work"], notes: [f.source.path] },
		})).toEqual([
			["Root.md", 1], ["Root copy.md", 1], ["Archive/Hidden.md", 2], ["Archive.md", 1],
			["Archive/Sub/Nested.md", 1], ["Archive2/Allowed.md", 1], ["archive/Case distinct.md", 1],
		]);
	});
});
