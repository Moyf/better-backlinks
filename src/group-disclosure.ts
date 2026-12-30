import { Component, setIcon } from "obsidian";

let nextBodyId = 0;

/**
 * A native disclosure button for a whole group. Sorting and card-wide actions
 * remain siblings, and closing a group never mutates or unloads its cards.
 */
export class GroupDisclosure extends Component {
	readonly button: HTMLButtonElement;
	readonly titleEl: HTMLElement;
	readonly countEl: HTMLElement;
	private readonly chevron: HTMLElement;
	private collapsed = false;

	constructor(
		header: HTMLElement,
		private readonly body: HTMLElement,
		title: string,
		private readonly onToggle: (collapsed: boolean) => void,
	) {
		super();
		body.id = `better-backlinks-group-body-${++nextBodyId}`;
		this.button = header.createEl("button", {
			cls: "better-backlinks-group-toggle",
			attr: { type: "button", "aria-controls": body.id, "aria-expanded": "true" },
		});
		this.chevron = this.button.createSpan({ cls: "better-backlinks-group-chevron", attr: { "aria-hidden": "true" } });
		this.titleEl = this.button.createSpan({ cls: "better-backlinks-title", text: title });
		this.countEl = this.button.createSpan({ cls: "better-backlinks-count" });
		header.prepend(this.button);
		setIcon(this.chevron, "chevron-down");
	}

	override onload() {
		this.registerDomEvent(this.button, "click", (event) => {
			event.stopPropagation();
			if (!this.button.disabled) this.onToggle(!this.collapsed);
		});
	}

	setAvailable(available: boolean) {
		this.button.disabled = !available;
	}

	setCollapsed(collapsed: boolean) {
		// A peer pane can close this group while a descendant has keyboard focus.
		// Move focus before hiding it, rather than leave focus in unavailable content.
		if (collapsed && this.body.contains(this.body.ownerDocument.activeElement)) this.button.focus();
		this.body.hidden = collapsed;
		this.button.setAttr("aria-expanded", String(!collapsed));
		if (collapsed === this.collapsed) return;
		this.collapsed = collapsed;
		setIcon(this.chevron, collapsed ? "chevron-right" : "chevron-down");
	}
}
