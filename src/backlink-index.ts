// Finds which notes link to the current note, and loads their excerpts.
// Uses only the public metadataCache API; no DOM.

import { getLinkpath, moment, type App, type FrontmatterLinkCache, type Pos, type TFile } from "obsidian";
import { isExcluded, type Exclusions } from "./exclusions";
import { createdAt, type CreatedAt, type MomentFn, type Period } from "./periodic-notes";

// Obsidian's typings declare its bundled moment as a namespace, which isn't
// callable under TypeScript's default module interop; at runtime it is the
// moment function.
export const obsidianMoment = moment as unknown as MomentFn;
import { extractExcerpts, extractTasks, noteStartExcerpt, type Excerpt, type Mention } from "./excerpt";
import { titleMatcher, type TitleMatch } from "./title-match";
import { findUnlinkedMentions } from "./unlinked";

/**
 * A note that refers to the current note. Linked sources are known from the
 * metadata cache alone; unlinked ones (the name written as plain text) need
 * the note's text.
 */
export interface BacklinkSource {
	/**
	 * "created": not a backlink, but a note created on the day of the current daily note.
	 * "task": a backlink shown in the Tasks group, as its tasks related to the current note.
	 */
	kind: "linked" | "unlinked" | "created" | "task";
	file: TFile;
	/** Links to the current note, or for unlinked sources, the plain-text mentions. */
	mentions: Mention[];
	/** Embeds of the current note in this source; not mentions, but shown as links. */
	targetEmbeds: Pos[];
	/** Links to the current note in the source's properties (empty when that setting is off). */
	propertyMentions: FrontmatterLinkCache[];
	/** Set when the source has no links here but its title contains the current note's name. */
	titleMatch: TitleMatch | null;
	/** When the note was created, if it was created during the current periodic note's day or week. */
	created?: CreatedAt;
	/**
	 * Plain-text mentions in a note that also links here or appears for
	 * another reason; only set when everything is shown in one combined list.
	 */
	unlinked?: Mention[];
	/** For a "task" source: how many related tasks it shows. */
	taskCount?: number;
}

/** An excerpt for a card, with the kind of content it shows. */
export interface CardExcerpt {
	excerpt: Excerpt;
	kind: "linked" | "unlinked" | "created" | "task";
}

export interface FindOptions {
	excluded: Exclusions;
	includePropertyLinks: boolean;
	includeTitleMatches: boolean;
}

/** Links in the body plus links in properties, as shown in a card's meta. */
export function mentionCount(source: BacklinkSource): number {
	return source.mentions.length + source.propertyMentions.length;
}

// UTC buckets are only a lookup aid. Exact local day/week boundaries are
// checked by findCreatedIn, including weeks spanning daylight saving changes.
const bucket = (time: number) => Math.floor(time / 86_400_000);

/** Shared by the plugin's sections and sidebars, populated only on demand. */
export class VaultIndex {
	private readonly titles = new Map<string, Map<TFile, TitleMatch>>();
	private readonly dates = new Map<number, Map<TFile, CreatedAt>>();
	private readonly days = new Map<TFile, number>();
	private ready = false;
	private property = "";
	private readonly dirty = new Set<TFile>();

	constructor(private readonly app: App) {}

	reset() {
		this.titles.clear();
		this.dates.clear();
		this.days.clear();
		this.ready = false;
		this.dirty.clear();
	}

	structureChanged(file: TFile, deleted = false) {
		this.titles.clear();
		this.dirty.delete(file);
		this.removeDate(file);
		if (!deleted) this.changed(file);
	}

	private removeDate(file: TFile) {
		const old = this.days.get(file);
		if (old === undefined) return;
		const entries = this.dates.get(old);
		entries?.delete(file);
		if (!entries?.size) this.dates.delete(old);
		this.days.delete(file);
	}

	changed(file: TFile) {
		if (this.ready && file.extension === "md") this.dirty.add(file);
	}

	matches(name: string) {
		const cached = this.titles.get(name);
		if (cached) return cached;
		const match = titleMatcher(name);
		const found = new Map<TFile, TitleMatch>();
		for (const file of this.app.vault.getMarkdownFiles()) {
			const result = match(file.basename);
			if (result) found.set(file, result);
		}
		// Bound memory even when a workspace cycles through many different notes.
		if (this.titles.size >= 32) {
			const first = this.titles.keys().next();
			if (!first.done) this.titles.delete(first.value);
		}
		this.titles.set(name, found);
		return found;
	}

	*created(property: string, period: Period) {
		if (!this.ready || this.property !== property) {
			this.dates.clear();
			this.days.clear();
			for (const file of this.app.vault.getMarkdownFiles()) this.dirty.add(file);
			this.property = property;
			this.ready = true;
		}
		for (const file of this.dirty) {
			this.removeDate(file);
			const metadata = this.app.metadataCache.getFileCache(file);
			const date = createdAt(metadata?.frontmatter, property, file.stat.ctime, obsidianMoment);
			const day = bucket(date.time);
			const entries = this.dates.get(day) ?? new Map<TFile, CreatedAt>();
			entries.set(file, date);
			this.dates.set(day, entries);
			this.days.set(file, day);
		}
		this.dirty.clear();
		for (let day = bucket(period.start); day <= bucket(period.end - 1); day++) {
			const entries = this.dates.get(day);
			if (entries) yield* entries;
		}
	}
}

/**
 * All notes with at least one resolved link to `target`, plus (when enabled)
 * notes whose title contains its name, in no particular order (the view sorts
 * them). Synchronous and cheap: it reads only the metadata cache and file
 * names, so the header can render before any file is read.
 */
export function findBacklinkSources(app: App, target: TFile, options: FindOptions, index = new VaultIndex(app)): BacklinkSource[] {
	if (target.extension !== "md") return [];

	const sources: BacklinkSource[] = [];
	for (const [sourcePath, dests] of Object.entries(app.metadataCache.resolvedLinks)) {
		if (!(target.path in dests) || sourcePath === target.path) continue;
		if (isExcluded(sourcePath, options.excluded)) continue;

		const file = app.vault.getFileByPath(sourcePath);
		if (!file || file.extension !== "md") continue;

		const source = collectLinks(app, file, target, options.includePropertyLinks);
		if (mentionCount(source) > 0) sources.push(source);
	}

	if (options.includeTitleMatches) {
		// A note that links here already has a card; a title match only adds the rest.
		const linked = new Set(sources.map((s) => s.file.path));
		for (const [file, titleMatch] of index.matches(target.basename)) {
			if (file === target || linked.has(file.path) || isExcluded(file.path, options.excluded)) continue;
			sources.push({ kind: "linked", file, mentions: [], targetEmbeds: [], propertyMentions: [], titleMatch });
		}
	}

	return sources;
}

const SCAN_BATCH = 100;

/**
 * Finds unlinked mentions of `target` across the vault. Reading every note
 * takes a while in a large vault, so it runs in batches, handing each batch's
 * finds to `onFound` and yielding between batches. Stops when `cancelled()`.
 */
export async function scanUnlinked(
	app: App,
	target: TFile,
	excluded: Exclusions,
	onFound: (sources: BacklinkSource[]) => void,
	cancelled: () => boolean,
): Promise<void> {
	const files = app.vault
		.getMarkdownFiles()
		.filter((file) => file !== target && !isExcluded(file.path, excluded));
	for (let i = 0; i < files.length; i += SCAN_BATCH) {
		if (cancelled()) return;
		const batch = files.slice(i, i + SCAN_BATCH);
		const found = await Promise.all(batch.map((file) => findUnlinked(app, file, target)));
		if (cancelled()) return;
		onFound(found.filter((source): source is BacklinkSource => source !== null));
		await new Promise((resolve) => window.setTimeout(resolve, 0));
	}
}

/**
 * Notes created during `period` (a daily note's day or a weekly note's week),
 * going by `property` when a note has it and the file's creation date
 * otherwise. Reads only the metadata cache and file stats, so it's quick even
 * in a large vault.
 */
export function findCreatedIn(
	app: App,
	target: TFile,
	period: Period,
	property: string,
	excluded: Exclusions,
	index = new VaultIndex(app),
): BacklinkSource[] {
	const sources: BacklinkSource[] = [];
	for (const [file, created] of index.created(property, period)) {
		if (file === target || isExcluded(file.path, excluded)) continue;
		if (created.time < period.start || created.time >= period.end) continue;
		sources.push({
			kind: "created",
			file,
			mentions: [],
			targetEmbeds: [],
			propertyMentions: [],
			titleMatch: null,
			created,
		});
	}
	return sources;
}

/** The unlinked mentions of `target` in one note, or null if there are none. */
export async function findUnlinked(app: App, file: TFile, target: TFile): Promise<BacklinkSource | null> {
	const cache = app.metadataCache.getFileCache(file);
	if (!cache || file === target) return null;
	const text = await app.vault.cachedRead(file);
	const mentions = findUnlinkedMentions(text, cache, target.basename);
	if (mentions.length === 0) return null;
	return { kind: "unlinked", file, mentions, targetEmbeds: [], propertyMentions: [], titleMatch: null };
}

/**
 * The backlinks among `linked` that have tasks related to the current note,
 * each as a "task" source for the Tasks group. Reads only notes whose cache
 * shows they have tasks at all.
 */
export async function findTaskSources(
	app: App,
	linked: BacklinkSource[],
	includeCompleted: boolean,
): Promise<BacklinkSource[]> {
	const found = await Promise.all(
		linked.map(async (source): Promise<BacklinkSource | null> => {
			if (source.mentions.length === 0 && source.targetEmbeds.length === 0) return null;
			const cache = app.metadataCache.getFileCache(source.file);
			if (!cache?.listItems?.some((item) => item.task !== undefined)) return null;
			const text = await app.vault.cachedRead(source.file);
			const taskCount = extractTasks(text, cache, source.mentions, source.targetEmbeds, { includeCompleted }).length;
			if (taskCount === 0) return null;
			return { ...source, kind: "task", propertyMentions: [], titleMatch: null, taskCount };
		}),
	);
	return found.filter((source): source is BacklinkSource => source !== null);
}

/**
 * Reads the source note and builds its card's excerpts: for a Tasks card, its
 * related tasks; otherwise the blocks around its links, then the blocks around
 * its plain-text mentions, or, when it has neither, a preview of how it starts
 * if it's there for being created in the current periodic note's day or week.
 */
export async function loadExcerpts(
	app: App,
	source: BacklinkSource,
	target: TFile,
	{ includeCompletedTasks = false } = {},
): Promise<CardExcerpt[]> {
	const cache = app.metadataCache.getFileCache(source.file);
	if (!cache) return [];
	const text = await app.vault.cachedRead(source.file);
	const excerpts: CardExcerpt[] = [];

	if (source.kind === "task") {
		const options = { includeCompleted: includeCompletedTasks };
		return extractTasks(text, cache, source.mentions, source.targetEmbeds, options).map((excerpt) => ({
			excerpt,
			kind: "task",
		}));
	}

	if (source.kind === "linked") {
		for (const excerpt of extractExcerpts(text, cache, source.mentions, source.targetEmbeds)) {
			excerpts.push({ excerpt, kind: "linked" });
		}
	}
	if (source.kind === "unlinked" || source.unlinked?.length) {
		// Find the mentions again in the text being rendered, in case it changed since the scan.
		const mentions = findUnlinkedMentions(text, cache, target.basename);
		for (const excerpt of extractExcerpts(text, cache, mentions, [], { markMentions: true })) {
			excerpts.push({ excerpt, kind: "unlinked" });
		}
	}
	if (source.created && excerpts.length === 0 && source.propertyMentions.length === 0) {
		const start = noteStartExcerpt(text, cache);
		if (start) excerpts.push({ excerpt: start, kind: "created" });
	}
	return excerpts;
}

/** True when `linktext` (as written in `sourcePath`) resolves to `target`. */
export function resolvesTo(app: App, linktext: string, sourcePath: string, target: TFile): boolean {
	const dest = app.metadataCache.getFirstLinkpathDest(getLinkpath(linktext), sourcePath);
	return dest?.path === target.path;
}

function collectLinks(app: App, file: TFile, target: TFile, includePropertyLinks: boolean): BacklinkSource {
	const cache = app.metadataCache.getFileCache(file);
	const codeSections = (cache?.sections ?? []).filter((s) => s.type === "code");
	const inCode = (line: number) =>
		codeSections.some((s) => s.position.start.line <= line && line <= s.position.end.line);

	// Frontmatter links live in cache.frontmatterLinks and embeds in cache.embeds,
	// so cache.links already leaves both out.
	const mentions: Mention[] = (cache?.links ?? [])
		.filter((link) => !inCode(link.position.start.line) && resolvesTo(app, link.link, file.path, target))
		.map((link) => ({ position: link.position, displayText: link.displayText ?? link.link }));

	const targetEmbeds = (cache?.embeds ?? [])
		.filter((embed) => resolvesTo(app, embed.link, file.path, target))
		.map((embed) => embed.position);

	const propertyMentions = includePropertyLinks
		? (cache?.frontmatterLinks ?? []).filter((link) => resolvesTo(app, link.link, file.path, target))
		: [];

	return { kind: "linked", file, mentions, targetEmbeds, propertyMentions, titleMatch: null };
}
