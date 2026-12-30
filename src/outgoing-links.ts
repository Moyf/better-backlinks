// Outgoing references of one note, from Obsidian's metadata cache alone.
import { getLinkpath, type App, type TFile } from "obsidian";
import { isExcluded, type Exclusions } from "./exclusions";

export interface OutgoingLink {
	file: TFile;
	/** The number of resolved references to this exact note, including note embeds. */
	references: number;
}

/**
 * One result per existing Markdown destination. Resolve links in the source
 * note's context, just as Obsidian does; never scan other notes or read text.
 * Aliases, headings, block links and repeated references share a target row.
 */
export function findOutgoingLinks(
	app: App,
	source: TFile,
	options: { excluded: Exclusions; includePropertyLinks: boolean },
): OutgoingLink[] {
	if (source.extension !== "md") return [];
	const cache = app.metadataCache.getFileCache(source);
	if (!cache) return [];

	const byPath = new Map<string, OutgoingLink>();
	const resolutions = new Map<string, TFile | null>();
	const codeSections = (cache.sections ?? []).filter((section) => section.type === "code");
	const inCode = (line: number) =>
		codeSections.some((section) => section.position.start.line <= line && line <= section.position.end.line);

	const add = (link: string) => {
		const linkpath = getLinkpath(link);
		if (!linkpath) return; // A heading or block in the current note.
		if (!resolutions.has(linkpath)) {
			resolutions.set(linkpath, app.metadataCache.getFirstLinkpathDest(linkpath, source.path));
		}
		const dest = resolutions.get(linkpath);
		if (!dest || dest.path === source.path || dest.extension !== "md") return;

		const existing = byPath.get(dest.path);
		if (existing) {
			existing.references++;
			return;
		}
		if (isExcluded(dest.path, options.excluded)) return;
		// A deletion/rename can precede the next resolved event. Don't show a
		// cached destination that is no longer an existing file at that path.
		const file = app.vault.getFileByPath(dest.path);
		if (!file || file.extension !== "md") return;
		byPath.set(file.path, { file, references: 1 });
	};

	for (const link of cache.links ?? []) {
		if (!inCode(link.position.start.line)) add(link.link);
	}
	for (const embed of cache.embeds ?? []) {
		if (!inCode(embed.position.start.line)) add(embed.link);
	}
	if (options.includePropertyLinks) {
		for (const link of cache.frontmatterLinks ?? []) add(link.link);
	}
	return [...byPath.values()];
}
