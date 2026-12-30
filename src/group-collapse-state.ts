/** The independent section keys. Card collapse keys must remain untouched. */
export const GROUP_COLLAPSE_IDS = ["tasks", "backlinks", "combined", "created-day", "created-week", "unlinked", "outgoing"] as const;
export type GroupCollapseId = (typeof GROUP_COLLAPSE_IDS)[number];

const keyFor = (target: string, group: GroupCollapseId) => `${target}\n${group}`;

/** Only collapsed sections need storage; absent means expanded. */
export class GroupCollapseState {
	private readonly keys = new Set<string>();

	constructor(saved: unknown = {}) {
		if (!saved || typeof saved !== "object" || Array.isArray(saved)) return;
		for (const [key, value] of Object.entries(saved)) {
			const [target, group, extra] = key.split("\n");
			if (value === true && target && extra === undefined &&
				GROUP_COLLAPSE_IDS.some((id) => id === group)) this.keys.add(key);
		}
	}

	get(target: string, group: GroupCollapseId): boolean {
		return this.keys.has(keyFor(target, group));
	}

	set(target: string, group: GroupCollapseId, collapsed: boolean): boolean {
		const key = keyFor(target, group);
		if (!collapsed) return this.keys.delete(key);
		if (this.keys.has(key)) return false;
		this.keys.add(key);
		return true;
	}

	toJSON(): Record<string, true> {
		return Object.fromEntries([...this.keys].map((key) => [key, true]));
	}

	prune(exists: (path: string) => boolean): boolean {
		let changed = false;
		for (const key of this.keys) {
			const target = key.split("\n")[0] ?? "";
			if (!exists(target)) {
				this.keys.delete(key);
				changed = true;
			}
		}
		return changed;
	}

	rename(oldPath: string, newPath: string): boolean {
		if (oldPath === newPath) return false;
		let changed = false;
		for (const group of GROUP_COLLAPSE_IDS) {
			if (this.keys.delete(keyFor(oldPath, group))) {
				this.keys.add(keyFor(newPath, group));
				changed = true;
			}
		}
		return changed;
	}

	/** A folder rename may be a single vault event, with no descendant file events. */
	renameFolder(oldPath: string, newPath: string): boolean {
		if (!oldPath || !newPath || oldPath === newPath) return false;
		const prefix = oldPath + "/";
		const moved = [...this.keys].filter((key) => key.startsWith(prefix));
		// Work from a snapshot, then delete before adding: destination collisions
		// still mean collapsed and a nested path cannot be moved twice.
		for (const key of moved) this.keys.delete(key);
		for (const key of moved) this.keys.add(newPath + key.slice(oldPath.length));
		return moved.length > 0;
	}
}
