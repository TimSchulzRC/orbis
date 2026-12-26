// Derived indexes over all items. Devices, server and agents run the same code, so everyone sees
// the same structure (including how cycles resolve).

import { sameValue } from "./equal";
import { looksLikeFileName } from "./filetype";
import { sameTypeName } from "./input";
import { parseWikiLinks } from "./links";
import {
	type ComputedDef,
	type Item,
	isContent,
	META_TYPE,
	PEOPLE_ID,
	type PersonRecord,
	type Progress,
	type PropDef,
	SETTINGS_ID,
	type TypeItem,
	type TypeSchema,
	titleKey,
	type Value,
} from "./model";
import type { Person } from "./origin";
import { pluralOf } from "./plural";
import { cmpKey } from "./sortkey";
import { compareNames } from "./text";
import { blockingProps, dueOf, isDone, progressSpec, statusOf } from "./traits";

export interface Backlink {
	from: string;
	kind: "link" | "embed" | "ref" | "rel";
	prop?: string;
}

export type KnownPerson = Person & Pick<PersonRecord, "left">;

const linkCache = new WeakMap<Item, { target: string; embed: boolean; size?: number }[]>();

function linksOf(i: Item) {
	let links = linkCache.get(i);
	if (!links) {
		links = parseWikiLinks(i.body);
		linkCache.set(i, links);
	}
	return links;
}

function pushTo<V>(map: Map<string, V[]>, key: string, value: V) {
	const list = map.get(key);
	if (list) list.push(value);
	else map.set(key, [value]);
}

export class Index {
	/** Includes deleted records (for "type deleted", trash, restore). */
	readonly all: Map<string, Item>;
	/** Live notes and files, types included. */
	readonly live: Item[];
	readonly byId: Map<string, Item>;
	readonly types: Map<string, TypeItem>;

	private _titles?: Map<string, string>;
	private _files?: Map<string, string>;
	/** Title and file name keys that more than one entry answers to. */
	private _shared?: Set<string>;
	private _parents?: Map<string, string>;
	private _children?: Map<string, string[]>;
	private _cycles?: Map<string, string>;
	private _backlinks?: Map<string, Backlink[]>;
	/** The names the texts link to, whether an entry has them or not. */
	private _linked?: Set<string>;
	private _desc = new Map<string, Set<string>>();
	private _byType?: Map<string, Item[]>;
	private _tags?: { tag: string; count: number }[];
	private _as?: Map<string, Index>;
	private _readers?: (string | undefined)[];

	/**
	 * With `prev`, the index before some of the records changed, only what the changes touch is derived
	 * anew. `me`: the account that reads, on a device or through an agent. `source`: the index `as` makes
	 * this one of. It works things out, once and only when asked, and the next one takes them over.
	 */
	constructor(
		records: Map<string, Item> | Item[],
		prev?: Index,
		readonly me?: string,
		private readonly source?: Index,
	) {
		this.all = records instanceof Map ? records : new Map(records.map((r) => [r.id, r]));
		this.live = source?.live ?? [];
		this.byId = source?.byId ?? new Map();
		this.types = source?.types ?? new Map();
		if (source) {
			this._desc = source._desc;
			return;
		}
		for (const r of this.all.values()) {
			if (!isContent(r)) continue;
			this.live.push(r);
			this.byId.set(r.id, r);
			if (r.type === META_TYPE && r.schema) this.types.set(r.id, r as TypeItem);
		}
		if (prev) this.takeOver(prev);
	}

	/** Typing into a text, say, changes neither the tree nor the titles, and rarely a link. */
	private takeOver(prev: Index) {
		if (prev.live.length !== this.live.length) return;
		const changed: { now: Item; old: Item }[] = [];
		for (const now of this.live) {
			const old = prev.byId.get(now.id);
			if (old === now) continue;
			if (!old) return;
			changed.push({ now, old });
		}
		const retitled = changed.filter(({ now, old }) => now.title !== old.title);
		if (
			changed.every(({ now, old }) => sameValue(now.place, old.place)) &&
			!prev.sortedByTitle(retitled.map(({ old }) => old))
		) {
			this._parents = prev._parents;
			this._children = prev._children;
			this._cycles = prev._cycles;
			this._desc = prev._desc;
		}
		const renamed = changed.filter(
			({ now, old }) =>
				now.title !== old.title ||
				now.file?.name !== old.file?.name ||
				// where entries share a title, the last changed one has it; not known who does: any may
				(now.updated !== old.updated &&
					(!prev._shared || prev.namesOf(old).some((k) => prev._shared!.has(k)))),
		);
		this.takeOverNames(prev, renamed);
		if (
			prev._backlinks &&
			changed.every(
				({ now, old }) =>
					sameValue(now.refs, old.refs) &&
					sameValue(now.rels, old.rels) &&
					(now.body === old.body || sameValue(linksOf(now), linksOf(old))),
			) &&
			!renamed.some(({ now, old }) =>
				[now, old].some((x) => this.namesOf(x).some((k) => prev._linked!.has(k))),
			)
		) {
			this._backlinks = prev._backlinks;
			this._linked = prev._linked;
		}
	}

	/** The names of the index before, those of `renamed` replaced; not where entries share one. */
	private takeOverNames(prev: Index, renamed: { now: Item; old: Item }[]) {
		if (!prev._titles) return;
		const titles = renamed.length ? new Map(prev._titles) : prev._titles;
		const files = renamed.length ? new Map(prev._files) : prev._files!;
		for (const { now, old } of renamed) {
			const taken = (k: string) =>
				prev._shared!.has(k) || [titles.get(k), files.get(k)].some((id) => id && id !== now.id);
			if ([...this.namesOf(old), ...this.namesOf(now)].some(taken)) return;
			titles.delete(titleKey(old.title));
			files.delete(titleKey(old.file?.name ?? ""));
			if (now.title.trim()) titles.set(titleKey(now.title), now.id);
			if (now.file?.name) files.set(titleKey(now.file.name), now.id);
		}
		this._titles = titles;
		this._files = files;
		this._shared = prev._shared;
	}

	/** What [[links]] can call an entry, as keys: its title and its file's name. */
	private namesOf(item: Item): string[] {
		return [...new Set([titleKey(item.title), titleKey(item.file?.name ?? "")])].filter(Boolean);
	}

	/** Whether the title of one of them decides where it lies among its siblings: one has the same place in the order. */
	private sortedByTitle(items: Item[]): boolean {
		const key = ({ place }: Item) => `${place?.parent} ${place?.sort}`;
		const count = new Map<string, number>();
		for (const parent of new Set(items.map((i) => i.place?.parent ?? "")))
			for (const x of this.items(this._children?.get(parent) ?? []))
				count.set(key(x), (count.get(key(x)) ?? 0) + 1);
		return items.some((i) => (count.get(key(i)) ?? 0) > 1);
	}

	/** The same entries as `me` reads them. */
	as(me: string): Index {
		if (this.me === me) return this;
		this._as ??= new Map();
		let ix = this._as.get(me);
		if (!ix) {
			ix = new Index(this.all, undefined, me, this);
			this._as.set(me, ix);
		}
		return ix;
	}

	get(id?: string | null): Item | undefined {
		return id ? this.byId.get(id) : undefined;
	}

	/** In order; ids of gone items are skipped. */
	items(ids: Iterable<string>): Item[] {
		const out: Item[] = [];
		for (const id of ids) {
			const x = this.byId.get(id);
			if (x) out.push(x);
		}
		return out;
	}

	/** "Arbeit › Relaunch" */
	pathText(ids: string[]): string {
		return ids.map((id) => this.get(id)?.title ?? "").join(" › ");
	}

	schemaOf(item: Item | undefined): TypeSchema | undefined {
		return item?.type ? this.types.get(item.type)?.schema : undefined;
	}

	/** A deleted type counts as no type. */
	typeOf(item: Item): string | null {
		return item.type && this.types.has(item.type) ? item.type : null;
	}

	typeName(id?: string | null): string | undefined {
		if (!id) return undefined;
		if (id === META_TYPE) return undefined;
		return this.all.get(id)?.schema?.name;
	}

	/** The stored plural ("Books"), else a guess in the setup language. */
	typePlural(id: string): string {
		const s = this.types.get(id)?.schema;
		if (!s) return "";
		return s.plural || pluralOf(s.name, this.all.get(SETTINGS_ID)?.settings?.setupLang ?? "de");
	}

	/** Sidebar order; types without a pos come last. */
	typesInOrder(): TypeItem[] {
		return [...this.types.values()].sort(
			(a, b) => cmpKey(a.schema.pos ?? "~", b.schema.pos ?? "~") || a.created - b.created,
		);
	}

	typesByName(): TypeItem[] {
		return [...this.types.values()].sort((a, b) => a.schema.name.localeCompare(b.schema.name));
	}

	/** Singular and plural both match (Task/Tasks, Project/Projects). */
	typeByName(name: string): string | undefined {
		const k = titleKey(name);
		for (const t of this.types.values())
			if (titleKey(t.schema.name) === k || titleKey(t.title) === k) return t.id;
		for (const t of this.types.values())
			if (sameTypeName(t.schema.name, name) || titleKey(this.typePlural(t.id)) === k) return t.id;
		return undefined;
	}

	private people(left: boolean): KnownPerson[] {
		return Object.entries(this.all.get(PEOPLE_ID)?.people ?? {})
			.filter(([, p]) => !!p.left === left)
			.map(([id, p]) => ({ id, ...p }))
			.sort((a, b) => compareNames(a.name, b.name));
	}

	/** Who is in the workspace, by name. */
	members(): KnownPerson[] {
		return this.people(false);
	}

	/**
	 * Whose inbox "the inbox" is: one's own. The server's own index reads for nobody, so everybody's.
	 * `undefined`: the only one, in a workspace on this device alone.
	 */
	readers(): (string | undefined)[] {
		if (!this._readers) {
			const members = this.me ? [] : this.members().map((p) => p.id);
			this._readers = members.length ? members : [this.me];
		}
		return this._readers;
	}

	/** Who was in it. Values still name them. */
	former(): KnownPerson[] {
		return this.people(true);
	}

	/** The people a stored value names. What is left of another kind of property names nobody. */
	peopleIn(v: Value | undefined): KnownPerson[] {
		const known = this.all.get(PEOPLE_ID)?.people ?? {};
		return Array.isArray(v)
			? v.flatMap((id) => (Object.hasOwn(known, id) ? [{ id, ...known[id]! }] : []))
			: [];
	}

	/** A filter on a deleted type is ignored. */
	private liveType(of?: string): string | undefined {
		return of && this.types.has(of) ? of : undefined;
	}

	private titles(): Map<string, string> {
		if (!this._titles && this.source) {
			this._titles = this.source.titles();
			this._files = this.source._files;
			this._shared = this.source._shared;
		}
		if (!this._titles) {
			const byTitle = new Map<string, string>();
			const byFileName = new Map<string, string>();
			const seen = new Set<string>();
			const shared = new Set<string>();
			// Older first so the most recently edited wins on duplicate titles.
			for (const r of [...this.live].sort((a, b) => a.updated - b.updated)) {
				for (const k of this.namesOf(r)) (seen.has(k) ? shared : seen).add(k);
				if (r.title.trim()) byTitle.set(titleKey(r.title), r.id);
				if (r.file?.name) byFileName.set(titleKey(r.file.name), r.id);
			}
			this._titles = byTitle;
			this._files = byFileName;
			this._shared = shared;
		}
		return this._titles;
	}

	/** File names resolve too, so ![[name.png]] keeps working after a rename. */
	resolveTitle = (title: string): string | undefined => {
		const k = titleKey(title);
		const byTitle = this.titles();
		const file = this._files!.get(k);
		if (looksLikeFileName(title) && file) return file;
		// [[id|Label]] links exactly, also to titles that can't be linked by name
		return byTitle.get(k) ?? file ?? (this.byId.has(title.trim()) ? title.trim() : undefined);
	};

	/**
	 * How a [[link]] to the item is written: its title when that leads to it and to nothing
	 * else, else its id (two entries with one title, or # | [ ] in it), so the link stays exact.
	 */
	linkTarget(item: Item): string {
		const title = item.title.trim();
		const unique =
			!!title &&
			!/[\]|#[\n]/.test(title) &&
			this.resolveTitle(title) === item.id &&
			!this._shared!.has(titleKey(title));
		return unique ? title : item.id;
	}

	/** True when [[links]] by this title lead to the item, so renaming it renames them too. */
	ownsTitle(item: Item): boolean {
		return item.title.trim() !== "" && this.resolveTitle(item.title) === item.id;
	}

	private structure() {
		if (this._parents) return;
		if (this.source) {
			this.source.structure();
			this._parents = this.source._parents;
			this._children = this.source._children;
			this._cycles = this.source._cycles;
			return;
		}
		// Oldest first, skipping a place that would close a cycle, so cycles made offline resolve the
		// same way everywhere: the newest place loses.
		const placed = this.live
			.filter((r) => r.place && r.place.parent !== r.id && this.byId.has(r.place.parent))
			.sort((a, b) => a.place!.at - b.place!.at || a.id.localeCompare(b.id));
		const parents = new Map<string, string>();
		const children = new Map<string, string[]>();
		const cycles = new Map<string, string>();
		for (const { id, place } of placed) {
			let top: string | undefined = place!.parent;
			while (top && top !== id) top = parents.get(top);
			if (top) {
				cycles.set(id, place!.parent);
				continue;
			}
			parents.set(id, place!.parent);
			pushTo(children, place!.parent, id);
		}
		for (const list of children.values())
			list.sort((a, b) => {
				const itemA = this.byId.get(a)!;
				const itemB = this.byId.get(b)!;
				return (
					cmpKey(itemA.place!.sort, itemB.place!.sort) || itemA.title.localeCompare(itemB.title)
				);
			});
		this._parents = parents;
		this._children = children;
		this._cycles = cycles;
	}

	parentOf(id: string): string | undefined {
		this.structure();
		return this._parents!.get(id);
	}

	childrenOf(id: string): string[] {
		this.structure();
		return this._children!.get(id) ?? [];
	}

	/** The place ignored because it closed a cycle ("Part of" made offline on two devices). */
	cycleParentOf(id: string): string | undefined {
		this.structure();
		return this._cycles!.get(id);
	}

	/** Everything above, from the top down. */
	ancestors(id: string): string[] {
		const out: string[] = [];
		for (let p = this.parentOf(id); p; p = this.parentOf(p)) out.push(p);
		return out.reverse();
	}

	/** Everything below, each entry after the one it lies in. */
	descendants(id: string): Set<string> {
		const cached = this._desc.get(id);
		if (cached) return cached;
		const found = new Set<string>();
		const walk = (x: string) => {
			for (const c of this.childrenOf(x)) {
				found.add(c);
				walk(c);
			}
		};
		walk(id);
		this._desc.set(id, found);
		return found;
	}

	wouldCycle(child: string, parent: string): boolean {
		for (let p: string | undefined = parent; p; p = this.parentOf(p)) if (p === child) return true;
		return false;
	}

	/**
	 * Path from `ctx` down to `id`, excluding both. Empty when `id` is a direct child; undefined
	 * when `id` is not below `ctx`.
	 */
	relPath(ctx: string, id: string): string[] | undefined {
		if (ctx === id) return [];
		const path = this.ancestors(id);
		const at = path.indexOf(ctx);
		return at < 0 ? undefined : path.slice(at + 1);
	}

	textLinks(item: Item): { to: string; embed: boolean; size?: number }[] {
		const out: { to: string; embed: boolean; size?: number }[] = [];
		for (const l of linksOf(item)) {
			const to = this.resolveTitle(l.target);
			if (to && to !== item.id) out.push({ to, embed: l.embed, size: l.size });
		}
		return out;
	}

	/** Entries linked (not embedded) in the text, plus refs. */
	mentions(item: Item): string[] {
		return [
			...this.textLinks(item)
				.filter((l) => !l.embed)
				.map((l) => l.to),
			...item.refs,
		];
	}

	missingLinks(item: Item): string[] {
		return linksOf(item)
			.filter((l) => !this.resolveTitle(l.target))
			.map((l) => l.target);
	}

	private backlinkIndex(): Map<string, Backlink[]> {
		if (!this._backlinks && this.source) {
			this._backlinks = this.source.backlinkIndex();
			this._linked = this.source._linked;
		}
		if (!this._backlinks) {
			const m = new Map<string, Backlink[]>();
			const linked = new Set<string>();
			const add = (to: string, b: Backlink) => pushTo(m, to, b);
			for (const r of this.live) {
				for (const l of linksOf(r)) linked.add(titleKey(l.target));
				const seen = new Set<string>();
				for (const l of this.textLinks(r)) {
					const k = l.to + (l.embed ? "e" : "l");
					if (seen.has(k)) continue;
					seen.add(k);
					add(l.to, { from: r.id, kind: l.embed ? "embed" : "link" });
				}
				for (const x of r.refs)
					if (x !== r.id && this.byId.has(x)) add(x, { from: r.id, kind: "ref" });
				for (const [prop, ids] of Object.entries(r.rels))
					for (const x of ids) if (this.byId.has(x)) add(x, { from: r.id, kind: "rel", prop });
			}
			this._backlinks = m;
			this._linked = linked;
		}
		return this._backlinks;
	}

	backlinks(id: string): Backlink[] {
		return this.backlinkIndex().get(id) ?? [];
	}

	/**
	 * Targets of a relation property, including the other side of a symmetric relation. One that
	 * follows the place has the nearest entry of its type above; a mirror has the entries whose
	 * relation points here.
	 */
	relValues(item: Item, p: Pick<PropDef, "id" | "symmetric" | "above" | "mirror">): string[] {
		if (p.above) {
			const above = this.above(item.id, p.above);
			return above ? [above] : [];
		}
		if (p.mirror) {
			const { type, prop } = p.mirror;
			const src = this.mirrored(p);
			if (!src) return [];
			if (src.above)
				return [...this.descendants(item.id)].filter(
					(d) => this.byId.get(d)?.type === type && this.above(d, src.above) === item.id,
				);
			const from = this.backlinks(item.id)
				.filter((b) => b.kind === "rel" && b.prop === prop && this.byId.get(b.from)?.type === type)
				.map((b) => b.from);
			return [...new Set(from)];
		}
		const own = (item.rels[p.id] ?? []).filter((x) => this.byId.has(x));
		if (!p.symmetric) return own;
		const back = this.backlinks(item.id)
			.filter((b) => b.kind === "rel" && b.prop === p.id)
			.map((b) => b.from);
		return [...new Set([...own, ...back])];
	}

	/** The relation a mirror shows from the other side; undefined if it is gone. */
	mirrored(p: Pick<PropDef, "mirror">): PropDef | undefined {
		if (!p.mirror) return undefined;
		const { type, prop } = p.mirror;
		const src = this.types.get(type)?.schema.properties.find((x) => x.id === prop);
		return src?.kind === "relation" && !src.mirror ? src : undefined;
	}

	/** The nearest entry of type `of` above; without `of`, the parent. */
	above(id: string, of?: string): string | undefined {
		let p = this.parentOf(id);
		while (p && of && this.byId.get(p)?.type !== of) p = this.parentOf(p);
		return p;
	}

	/** "Area": the first pinned entry above (Work, Personal …). */
	area(id: string): string | undefined {
		let area: string | undefined;
		for (let p = this.parentOf(id); p; p = this.parentOf(p)) if (this.byId.get(p)?.pinned) area = p;
		return area;
	}

	/** Embedded, linked or referenced from a note; relations don't count. */
	usedIn(fileId: string): Backlink[] {
		return this.backlinks(fileId).filter(
			(b) => b.kind !== "rel" && this.byId.get(b.from)?.kind === "note",
		);
	}

	/** Everything this item is connected to (for linked:). */
	connected(id: string): Set<string> {
		const item = this.byId.get(id);
		const out = new Set<string>();
		if (item) {
			for (const l of this.textLinks(item)) out.add(l.to);
			for (const r of item.refs) out.add(r);
			for (const ids of Object.values(item.rels)) for (const x of ids) out.add(x);
		}
		for (const b of this.backlinks(id)) out.add(b.from);
		out.delete(id);
		return out;
	}

	/**
	 * Counts only descendants with a status. A filter on a deleted type is ignored, so progress
	 * survives deleting a type.
	 */
	progress(id: string, of?: string): { done: number; total: number } {
		const filter = this.liveType(of);
		let done = 0;
		let total = 0;
		for (const d of this.descendants(id)) {
			const x = this.byId.get(d)!;
			if (filter && x.type !== filter) continue;
			const schema = this.schemaOf(x);
			if (!statusOf(x, schema)) continue;
			total++;
			if (isDone(x, schema)) done++;
		}
		return { done, total };
	}

	/**
	 * A computed progress of the item: `value` of `total` from its own number properties when the
	 * definition names them (pages read of pages), else the done entries below (`progress`).
	 */
	progressFor(item: Item, c: Pick<ComputedDef, "of" | "value" | "total"> | undefined): Progress {
		if (c?.value === undefined && c?.total === undefined) return this.progress(item.id, c?.of);
		const live = this.schemaOf(item)?.properties ?? [];
		const num = (id: string) => {
			const v = item.props[id];
			return live.some((p) => p.id === id && p.kind === "number") && typeof v === "number"
				? v
				: undefined;
		};
		const total = num(c.total ?? "") ?? 0;
		if (total <= 0) return { done: 0, total: 0, numbers: true };
		return { done: Math.min(Math.max(num(c.value ?? "") ?? 0, 0), total), total, numbers: true };
	}

	progressOf(item: Item): Progress | undefined {
		const spec = progressSpec(this.schemaOf(item));
		return spec ? this.progressFor(item, spec) : undefined;
	}

	/**
	 * Open targets of blocking relations ("Blocked by") and blocking texts ("Waiting for"). Done
	 * or deleted blockers don't count.
	 */
	blockers(item: Item): { by: Item[]; waiting?: string } {
		const by: Item[] = [];
		const waiting: string[] = [];
		for (const p of blockingProps(this.schemaOf(item))) {
			if (p.kind === "relation") {
				// a symmetric one blocks only the entry that holds the link
				for (const x of this.items(this.relValues(item, { ...p, symmetric: false })))
					if (!isDone(x, this.schemaOf(x)) && !by.includes(x)) by.push(x);
			} else {
				const w = item.props[p.id];
				if (typeof w === "string" && w.trim()) waiting.push(w.trim());
			}
		}
		return { by, waiting: waiting.length ? waiting.join("; ") : undefined };
	}

	isBlocked(item: Item): boolean {
		const b = this.blockers(item);
		return b.by.length > 0 || !!b.waiting;
	}

	/** Children without a status don't count ("open subtasks"). */
	openChildren(id: string): Item[] {
		return this.childrenOf(id)
			.map((c) => this.byId.get(c)!)
			.filter((c) => {
				const s = statusOf(c, this.schemaOf(c));
				return !!s && s.group !== "done";
			});
	}

	/**
	 * "Dormant": the item or something above it is done, so tasks of a finished project stay out of
	 * the focus lists.
	 */
	isDormant(item: Item): boolean {
		for (let id: string | undefined = item.id; id; id = this.parentOf(id)) {
			const x = this.byId.get(id);
			if (x && statusOf(x, this.schemaOf(x))?.group === "done") return true;
		}
		return false;
	}

	/**
	 * An open entry below the item that is not blocked and has no open entries below. Due by today comes first, then in progress, then by due date.
	 */
	nextTask(id: string, today: string): Item | undefined {
		const candidates = [...this.descendants(id)]
			.map((d) => this.byId.get(d)!)
			.filter((x) => {
				const s = statusOf(x, this.schemaOf(x));
				return (
					!!s && s.group !== "done" && !this.isBlocked(x) && this.openChildren(x.id).length === 0
				);
			});
		const key = (x: Item) => {
			const due = dueOf(x, this.schemaOf(x));
			const s = statusOf(x, this.schemaOf(x))!;
			const dueByToday = !!due && due <= today;
			return [
				dueByToday ? 0 : 1,
				dueByToday ? due : "",
				s.group === "active" ? 0 : 1,
				due ?? "9999",
				x.title.toLowerCase(),
			] as const;
		};
		return candidates.sort((a, b) => {
			const ka = key(a);
			const kb = key(b);
			for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! < kb[i]! ? -1 : 1;
			return 0;
		})[0];
	}

	countDescendants(id: string, of?: string): number {
		const filter = this.liveType(of);
		let n = 0;
		for (const d of this.descendants(id)) if (!filter || this.byId.get(d)!.type === filter) n++;
		return n;
	}

	/** The index's own array: sort a copy. */
	itemsOfType(typeId: string): readonly Item[] {
		if (!this._byType) {
			this._byType = new Map();
			for (const r of this.live) if (r.type) pushTo(this._byType, r.type, r);
		}
		return this._byType.get(typeId) ?? [];
	}

	/** The tags in use, the most used first. */
	tags(): { tag: string; count: number }[] {
		if (!this._tags) {
			const counts = new Map<string, number>();
			for (const r of this.live) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
			this._tags = [...counts]
				.map(([tag, count]) => ({ tag, count }))
				.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
		}
		return this._tags;
	}
}

/** `read`'s result, kept with the index it was read from: an index never changes. */
export function perIndex<T>(read: (ix: Index) => T): (ix: Index) => T {
	const known = new WeakMap<Index, { value: T }>();
	return (ix) => {
		const kept = known.get(ix) ?? { value: read(ix) };
		known.set(ix, kept);
		return kept.value;
	};
}
