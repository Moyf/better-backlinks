// Compact destination rows for the forward direction. These are not
// backlink excerpts: the text around a link lives in the current note.
import { Component, Keymap, type App, type HoverParent, type TFile } from "obsidian";
import { formatAge, plural } from "./format";
import type { GroupDisclosure } from "./group-disclosure";
import type { OutgoingLink } from "./outgoing-links";
import { compareBy, type SortOrder } from "./sort";

interface OutgoingRow {
	el: HTMLElement;
	title: HTMLAnchorElement;
	count: HTMLElement;
	label: HTMLElement;
	age: HTMLElement;
}

export class OutgoingLinksGroup extends Component {
	readonly el: HTMLElement;
	readonly headerEl: HTMLElement;
	private readonly disclosure: GroupDisclosure;
	readonly cardsEl: HTMLElement;
	private readonly rows = new Map<string, OutgoingRow>();
	private sourcePath: string | null = null;

	constructor(
		parent: HTMLElement,
		private readonly app: App,
		private readonly hoverParent: HoverParent,
		private readonly hoverSource: string,
		createDisclosure: (header: HTMLElement, cards: HTMLElement) => GroupDisclosure,
	) {
		super();
		this.el = parent.createDiv({ cls: "better-backlinks-group better-backlinks-outgoing" });
		this.el.hide();
		this.headerEl = this.el.createDiv({ cls: "better-backlinks-header" });
		this.cardsEl = this.el.createDiv({ cls: "better-backlinks-cards" });
		this.disclosure = createDisclosure(this.headerEl, this.cardsEl);
		this.disclosure.setAvailable(false);
	}

	override onload() {
		this.registerDomEvent(this.cardsEl, "click", (event) => {
			this.open(event, false);
		});
		this.registerDomEvent(this.cardsEl, "auxclick", (event) => {
			if (event.button === 1) this.open(event, true);
		});
		this.registerDomEvent(this.cardsEl, "mouseover", (event) => {
			const link = this.linkFor(event);
			if (!link || !this.sourcePath) return;
			this.app.workspace.trigger("hover-link", {
				event,
				source: this.hoverSource,
				hoverParent: this.hoverParent,
				targetEl: link.el,
				linktext: link.file.path,
				sourcePath: this.sourcePath,
			});
		});
	}

	override onunload() {
		this.clear();
	}

	/** Keep existing anchors and their focus when the cache refreshes. */
	render(sourcePath: string, links: OutgoingLink[], order: SortOrder) {
		const focused = this.cardsEl.ownerDocument.activeElement;
		const focusedRow = focused && this.cardsEl.contains(focused)
			? [...this.rows.values()].find(row => row.title === focused)
			: undefined;
		this.sourcePath = sourcePath;
		this.el.toggle(links.length > 0);
		this.disclosure.setAvailable(links.length > 0);
		this.disclosure.countEl.setText(plural(links.length, "note"));

		const seen = new Set<string>();
		for (const [index, link] of [...links].sort(compareBy(order)).entries()) {
			const path = link.file.path;
			seen.add(path);
			let row = this.rows.get(path);
			if (!row) {
				row = this.createRow();
				this.rows.set(path, row);
			}
			row.title.setText(link.file.basename);
			row.title.setAttrs({ href: path, "data-outgoing-path": path, title: path });
			row.count.setText(String(link.references));
			row.label.setText(link.references === 1 ? " link" : " links");
			row.age.setText(order.startsWith("created")
				? `created ${formatAge(link.file.stat.ctime)}`
				: formatAge(link.file.stat.mtime));
			if (this.cardsEl.children[index] !== row.el) {
				this.cardsEl.insertBefore(row.el, this.cardsEl.children[index] ?? null);
			}
		}
		for (const [path, row] of this.rows) {
			if (seen.has(path)) continue;
			row.el.remove();
			this.rows.delete(path);
		}
		// Moving a live anchor can blur it even when its DOM identity is preserved.
		if (focusedRow && this.cardsEl.contains(focusedRow.title) &&
			focusedRow.title !== this.cardsEl.ownerDocument.activeElement &&
			focusedRow.title.getClientRects().length > 0) {
			focusedRow.title.focus({ preventScroll: true });
		}
	}

	clear() {
		this.sourcePath = null;
		this.disclosure.setAvailable(false);
		this.el.hide();
		this.cardsEl.empty();
		this.rows.clear();
	}

	private createRow(): OutgoingRow {
		const el = this.cardsEl.createDiv({ cls: "better-backlinks-card is-collapsed is-title-match" });
		const header = el.createDiv({ cls: "better-backlinks-card-header" });
		header.createSpan({ cls: "better-backlinks-card-hash", text: "↗", attr: { "aria-hidden": "true" } });
		// A real anchor (not a card toggle) also gives keyboard users Enter.
		const title = header.createEl("a", { cls: "better-backlinks-card-title" });
		const meta = header.createSpan({ cls: "better-backlinks-card-meta" });
		const count = meta.createSpan();
		const label = meta.createSpan({ cls: "better-backlinks-card-meta-label" });
		meta.appendText(" · ");
		const age = meta.createSpan();
		return { el, title, count, label, age };
	}

	private linkFor(event: MouseEvent): { el: HTMLAnchorElement; file: TFile } | null {
		const el = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[data-outgoing-path]");
		const path = el?.dataset.outgoingPath;
		if (!el || !path || this.rows.get(path)?.title !== el) return null;
		const file = this.app.vault.getFileByPath(path);
		return file?.extension === "md" ? { el, file } : null;
	}

	private open(event: MouseEvent, newTab: boolean) {
		// Prevent a stale/deleted anchor from turning into a browser navigation.
		if (!(event.target as Element | null)?.closest("a[data-outgoing-path]")) return;
		event.preventDefault();
		const link = this.linkFor(event);
		if (link) void this.app.workspace.getLeaf(newTab || Keymap.isModEvent(event)).openFile(link.file);
	}
}
