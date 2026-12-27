// The data model shared by server, devices and agents. Every item is one Yjs document (guid = item id).
// Kinds: "note" (a type is a note of type META_TYPE plus a `schema` map), "file" (metadata only,
// content on the server by SHA-256), "op" (a reversible bulk operation), "settings" (the one shared
// settings doc), "people" (the one list of members, kept by the server).
//
// Top-level Yjs types of a document:
//   meta     Y.Map   scalars: kind, title, type, pinned, created, updated, deleted,
//                    inbox, later (what counts for everybody without a mark in "inboxes") …
//   parents  Y.Map   parentId -> { sort, at }  (the one place, at = when placed; moved on two devices at
//                    once it holds both, and the newest counts; entries that had several places before
//                    keep the one in meta.home until they are moved)
//   props    Y.Map   propId -> value
//   extra    Y.Map   name -> { k, v }          (left over from a removed type or property; k "list": v is string[])
//   rels     Y.Map   propId -> Y.Map<targetId, true>
//   tags     Y.Map   tag -> true
//   refs     Y.Map   targetId -> sort key      (explicit only; links in the text are derived)
//   body     Y.Text  Markdown with [[links]], ```query blocks and ```excalidraw blocks
//   rules    Y.Text  "Rules for agents": Markdown, binding for agents on this item and all below it
//                    (see rules.ts); in the settings doc: the rules of the whole workspace
//   updates  Y.Array { id, at, text, by, status? }
//   schema   Y.Map   types only; capabilities and each property are nested Y.Maps
//   tabs     Y.Map   types only: tabId -> Y.Map (ViewTab); empty means the default views
//   notesTabs  Y.Map  settings doc only: the tabs of the "Notes" page, like a type's `tabs`
//   file     Y.Map   files only: hash, name, mime, filetype, size, width, height, pages, duration,
//                    display, thumb, text, extracted, history
//   inboxes  Y.Map   account id -> what the entry is to this person's inbox (InboxMark)
//   comments Y.Map   comment id -> CommentRecord
//   closed   Y.Map   id of a conversation's first comment -> when it was closed
//   said     Y.Map   what was said to somebody in it and they did not check off yet (Said), each
//                    under its own key, so that none is lost to what happens at the same time
//   op, settings, people  Y.Map  only in documents of that kind
//   drawings Y.Map   notes only: drawingId -> the scene of a drawing block (see drawing.ts)
import * as Y from "yjs";
import { type DrawingInfo, drawingsInfo } from "./drawing";
import type { FileType } from "./filetype";
import { type Person, parseOrigin } from "./origin";
import type { Cond } from "./query";
import { flag, json, list, needs, number, type Reader, record, shape, text, time } from "./read";
import { cmpKey, keyBetween } from "./sortkey";

/** The type of every type document ("Type"). Not a document itself, so it cannot be deleted. */
export const META_TYPE = "sys:type";
export const SETTINGS_ID = "sys:settings";
export const PEOPLE_ID = "sys:people";

type Kind = "note" | "file" | "op" | "settings" | "people";

export type StatusGroup = "todo" | "active" | "done";
export const STATUS_GROUPS: StatusGroup[] = ["todo", "active", "done"];

/**
 * "select" covers single and multiple choice. "status" is a single choice whose options each sit in
 * a group; a type has at most one. "person" names members by their account ids, always as a list.
 */
export type PropKind =
	| "text"
	| "number"
	| "date"
	| "checkbox"
	| "url"
	| "select"
	| "status"
	| "person"
	| "relation"
	| "computed";
export const PROP_KINDS: PropKind[] = [
	"text",
	"number",
	"date",
	"checkbox",
	"url",
	"select",
	"status",
	"person",
	"relation",
	"computed",
];
/** Free properties hold values left over when a type or property goes. Never added by hand. "list" holds a former multiple choice. */
type FreeKind = "text" | "number" | "date" | "checkbox" | "url" | "select" | "list";

export interface OptionDef {
	id: string;
	name: string;
	color?: string;
	// status options only:
	group?: StatusGroup;
	sets?: Record<string, Value>; // property id -> what an entry gets with this status (read only through traits.ts)
}

export interface ComputedDef {
	fn: "progress" | "count";
	of?: string; // type filter
	/**
	 * progress only: read from two number properties of the entry itself (ids), `value` of `total`
	 * (the page you are on of the book's pages) instead of the done entries below. Either one set
	 * means this kind; "" is a number not picked yet (no value then).
	 */
	value?: string;
	total?: string;
}

/** A progress: done entries of those with a status below, or `value` of `total` (`numbers`). */
export interface Progress {
	done: number;
	total: number;
	numbers?: true;
}

export interface PropDef {
	id: string;
	name: string;
	kind: PropKind;
	description?: string;
	options?: OptionDef[];
	multiple?: boolean; // relation: several targets; select: several options; person: several people
	default?: string; // select with one value: the option new items get – then it is never empty
	target?: string; // relation: query in text form (e.g. "type:Person"), only a hint
	/**
	 * relation: follows the place. Its value is the nearest entry of this type above (a task's
	 * project), never stored; setting it places the entry (planAbove).
	 */
	above?: string;
	/**
	 * relation: the other side of `prop` on `type` ("Tasks" of a project for "Projekt" of a task).
	 * Holds nothing itself: it shows the entries whose relation points here, and setting it writes
	 * there. A relation without one goes one way only.
	 */
	mirror?: { type: string; prop: string };
	inverseName?: string;
	symmetric?: boolean;
	range?: boolean; // date: start/end
	computed?: ComputedDef;
	blocks?: boolean; // relation and text: holds the item up while set (a relation: while a target is open)
	removed?: boolean; // removed from the type; kept so its values still have a name
	/**
	 * Names it had before, newest last. Views and queries name properties by text (so one column can
	 * mean the same name across types); a view written with an old name on a device that missed the
	 * rename still finds the property (see propByName).
	 */
	formerNames?: string[];
	sort: string;
}

/** Read only through traits.ts. */
export interface Capabilities {
	due?: string; // propId of the due date property ("Due date")
	updates?: boolean;
	template?: { body?: string; values?: Record<string, Value> };
}

/** How the entries of a type (or the files) show below a place in the sidebar tree: not at all. Unset: shown. */
export type TreeMode = "hide";
const treeMode = (v: unknown): TreeMode | undefined => (v === "hide" ? v : undefined);

export interface TypeSchema {
	name: string;
	plural?: string; // the list name ("Books"); unset: guessed by typePlural
	pos?: string; // order among the types in the sidebar; unset: at the end
	tree?: TreeMode; // its entries hidden in the sidebar tree; unset: shown
	views?: ViewTab[]; // unset: the default views
	icon: string;
	color: string;
	description: string;
	capabilities: Capabilities;
	properties: PropDef[]; // sorted, active only
	removedProperties: PropDef[]; // their values stay in `props` ("Weitere Eigenschaften")
}

export type Value = string | number | boolean | string[];
export interface FreeValue {
	k: FreeKind;
	v: string | number | boolean | string[];
}

/** Where an entry lies: below `parent`, at `sort` among its siblings, since `at`. */
export interface Place {
	parent: string;
	sort: string;
	at: number;
}
type StoredPlace = Omit<Place, "parent">;

export interface UpdateEntry {
	id: string;
	at: number;
	text: string;
	/** Who wrote it (see origin.ts); "you": in a workspace without accounts. */
	by: string;
	status?: string; // option id set with this update
}

/** A passage of an entry's text (see comments.ts). */
export interface Passage {
	/** As they were when it was commented; of a long one the beginning and the end. */
	words: string;
	/** Its ends (see text-place.ts); unset in a copy of the entry. */
	from?: string;
	to?: string;
}

/** One comment about an entry (see comments.ts). */
export interface CommentRecord {
	at: number;
	/** As in UpdateEntry. */
	by: string;
	/** Markdown. */
	text: string;
	/** It answers this comment, the first of its conversation. */
	to?: string;
	/** On the first one: what it is about. */
	passage?: Passage;
}

/**
 * Somebody named a person, or answered what they said: in a comment, or without one in the text. It
 * puts the entry into that person's inbox until checked off, as long as it is still there to read.
 */
export interface Said {
	at: number;
	/** See origin.ts. */
	by: string;
	/** Their account. */
	to: string;
	comment?: string;
	/** They put the entry off after it ("Back tomorrow"). */
	seen?: true;
}

export const VIEW_KINDS = [
	"list",
	"table",
	"board",
	"tree",
	"gallery",
	"triage",
	"calendar",
	"timeline",
] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

export interface FileMeta {
	hash: string;
	name: string;
	mime: string;
	filetype: FileType;
	size: number;
	width?: number;
	height?: number;
	pages?: number;
	duration?: number;
	display?: string; // hash of the display version (images, 1600 px WebP)
	thumb?: string; // hash of the preview (320 px)
	text?: string; // extracted text (PDF, Office, text files, a ZIP's entries)
	extracted?: string; // the server read the text of this content: its hash prefix
	history?: { hash: string; at: number }[];
}

interface Suggestion {
	type?: string;
	parent?: string;
	props?: Record<string, Value>;
	note?: string;
	by: string;
	at: number;
}

interface OpRecord {
	action: string; // e.g. "deleteType"
	label: string;
	payload: unknown;
	undone?: boolean;
}

/**
 * Every item belongs to exactly one area, the unit of sync and later of rights. Until teams exist
 * there is only this one.
 */
export const PERSONAL = "personal";

/**
 * An older app that meets newer data still reads it but asks for an update before it writes.
 * 2: the status is a property kind, no longer the capability `status` on a select.
 * 3: dates may carry a time (2026-10-30T14:30), free properties may hold lists, properties
 *    keep their former names; an older app would drop times and lists on edit.
 * 4: stored names in English: kinds note, file, drawing; file types image, document, other;
 *    query fences ```query. An older app would write the old names, which this one no longer reads.
 * 5: relations may follow the place (`above`) or be another relation's other side (`mirror`);
 *    the built-in field "Above" is stored as `above`, no longer `project`. An older app would store
 *    links in such relations that this one does not read, and write the old field key.
 * 6: properties may name people (kind "person"), which an older app neither shows nor keeps when
 *    the type changes.
 */
export const FORMAT = 6;

interface SettingsRecord {
	setupLang?: string;
	format?: number;
	icon?: string; // the workspace's icon in the sidebar (ICONS); unset: the default one
	filesPos?: string; // where "Files" stands among the types in the sidebar
	filesPinned?: boolean; // "Files" is a tile at the top of the sidebar
	filesTree?: TreeMode; // files hidden in the sidebar tree; unset: shown
	notesPos?: string; // the same for "Notes", the notes without a type; unset: first
	notesPinned?: boolean;
	notesTree?: TreeMode;
	/** The views of the "Notes" page (NOTES_TABS); unset: the default one. */
	notesViews?: ViewTab[];
}

/** A member, or someone who was one: their name stays for what they wrote and what names them. */
export interface PersonRecord {
	name: string;
	left?: true;
}

/** What an entry is to a person's inbox (see inbox.ts). */
export interface InboxMark {
	/**
	 * Kept there since then, with whatever type and place it has, until checked off ("Done") or its
	 * status is done. 0: checked off while it still belongs nowhere, a note without a type and a
	 * place; it counts until the entry is sorted. Unset: in it by the rule.
	 */
	since?: number;
	/** Out of it until then ("Back tomorrow"). */
	later?: number;
	/** The account that assigned it to them; the mark goes once no property names them any more. */
	by?: string;
}

/**
 * One view shown as a tab. `where` is ANDed with the base query; grouping, sorting and columns are
 * its own. An empty name shows the kind's name.
 */
export interface ViewTab {
	id: string;
	pos: string; // sort key
	name?: string;
	kind: ViewKind;
	where?: Cond;
	sort?: { key: string; desc?: boolean }[];
	order?: string[]; // entries put in order by hand; counts while the view has no sort
	group?: string; // "status" | "statusGroup" | "type" | "path" | field or property name
	subgroup?: string; // boards: rows ("swimlanes") within the columns
	hideEmpty?: boolean; // hide empty groups
	hiddenGroups?: string[]; // group ids hidden by hand
	groupOrder?: string[]; // group ids in the order put by hand
	columns?: string[]; // shown properties in this order (table columns, lines of a card or a calendar entry)
	widths?: Record<string, number>; // table column widths in px
	date?: string; // calendar and timeline: the date property
}

/** The tab a query block with a single view is read as. */
export const MAIN_TAB = "main";
export function singleTab(view: {
	display?: ViewKind;
	sort?: { key: string; desc?: boolean }[];
	group?: string;
	columns?: string[];
}): ViewTab {
	const tab: ViewTab = { id: MAIN_TAB, pos: "V", kind: view.display ?? "list" };
	if (view.sort?.length) tab.sort = view.sort;
	if (view.group) tab.group = view.group;
	if (view.columns?.length) tab.columns = view.columns;
	return tab;
}

export interface Item {
	id: string;
	kind: Kind;
	area: string;
	title: string;
	type: string | null;
	pinned?: string; // sort key when pinned to the top of the sidebar (counts as a place)
	place?: Place; // as stored; Index.parentOf leaves out deleted parents and cycles
	props: Record<string, Value>;
	extra: Record<string, FreeValue>;
	rels: Record<string, string[]>;
	tags: string[];
	refs: string[];
	body: string;
	/** "Rules for agents" (see rules.ts); "" when there are none. */
	rules: string;
	updates: UpdateEntry[];
	/** By id. */
	comments?: Record<string, CommentRecord>;
	/** When a conversation was closed, by the id of its first comment (see threadsOf). */
	closed?: Record<string, number>;
	schema?: TypeSchema;
	file?: FileMeta;
	/** The drawings kept in a note's document, by id (see drawing.ts). */
	drawings?: Record<string, DrawingInfo>;
	op?: OpRecord;
	settings?: SettingsRecord;
	/** By account id. */
	people?: Record<string, PersonRecord>;
	suggestion?: Suggestion;
	/**
	 * `since` and `later` of InboxMark for everybody without a mark of their own: in a workspace on
	 * this device alone, and 0 for a note made elsewhere than in the inbox.
	 */
	inbox?: number;
	later?: number;
	/** What each person's inbox holds of it, by account id. */
	inboxes?: Record<string, InboxMark>;
	said?: Record<string, Said>;
	created: number;
	updated: number;
	createdBy?: string;
	/** In the trash: deleted itself, or together with a deleted root. */
	deleted: boolean;
	/** meta.deleted = "via:<root>": deleted together with that root (raw mark). */
	deletedVia?: string;
	/** meta.done: when the status last entered the group done (read it via traits.doneAt). */
	doneAt?: number;
	source?: string;
}

export type TypeItem = Item & { schema: TypeSchema };

/** meta.deleted is true, or "via:<root>" when deleted together with that root. */
export const VIA = "via:";
function viaRoot(raw: unknown): string | undefined {
	return typeof raw === "string" && raw.startsWith(VIA) ? raw.slice(VIA.length) : undefined;
}

/** The top-level maps of a document. */
export const DOC_MAPS = [
	"meta",
	"parents",
	"props",
	"extra",
	"rels",
	"tags",
	"refs",
	"schema",
	"tabs",
	"notesTabs",
	"file",
	"op",
	"settings",
	"people",
	"inboxes",
	"comments",
	"closed",
	"said",
] as const;

/** Narrow on reading: the data comes from other devices. */
type MetaValue = string | number | boolean | Suggestion;

export function metaMap(doc: Y.Doc): Y.Map<MetaValue> {
	return doc.getMap<MetaValue>("meta");
}

function schemaMap(doc: Y.Doc): Y.Map<unknown> {
	return doc.getMap<unknown>("schema");
}

/** A status is never empty (without a default, its first option is it) and every option has a group. */
export function statusParts({ options, default: preset }: Pick<PropDef, "options" | "default">) {
	const grouped = options?.map((o) => ({ ...o, group: o.group ?? ("todo" as const) }));
	const keeps = preset && grouped?.some((o) => o.id === preset);
	return { options: grouped, default: keeps ? preset : grouped?.[0]?.id };
}

// What readItem makes of the stored values, see read.ts. A name from a newer version (a kind, say)
// stays as it is.

const texts = list(text);
const value: Reader<Value> = (v) => text(v) ?? number(v) ?? flag(v) ?? texts(v);
const values = record(value);
const freeValue = needs(shape<FreeValue>({ k: text as Reader<FreeKind>, v: value }), "k", "v");
const storedPlace = needs(shape<StoredPlace>({ sort: text, at: number }), "sort", "at");

const option = needs(
	shape<OptionDef>({
		id: text,
		name: text,
		group: text as Reader<StatusGroup>,
		color: text,
		sets: values,
	}),
	"id",
	"name",
);
const propDef = shape<PropDef>({
	id: text,
	name: text,
	kind: text as Reader<PropKind>,
	description: text,
	options: list(option),
	multiple: flag,
	default: text,
	target: text,
	above: text,
	mirror: needs(shape<NonNullable<PropDef["mirror"]>>({ type: text, prop: text }), "type", "prop"),
	inverseName: text,
	symmetric: flag,
	range: flag,
	computed: needs(
		shape<ComputedDef>({
			fn: text as Reader<ComputedDef["fn"]>,
			of: text,
			value: text,
			total: text,
		}),
		"fn",
	),
	blocks: flag,
	removed: flag,
	formerNames: texts,
	sort: text,
});
const capabilities = shape<Capabilities>({
	due: text,
	updates: flag,
	template: shape<NonNullable<Capabilities["template"]>>({ body: text, values }),
});
const viewTab = needs(
	shape<ViewTab>({
		id: text,
		pos: text,
		name: text,
		kind: text as Reader<ViewKind>,
		where: record(json) as Reader<unknown> as Reader<Cond>,
		sort: list(needs(shape<{ key: string; desc?: boolean }>({ key: text, desc: flag }), "key")),
		order: texts,
		group: text,
		subgroup: text,
		hideEmpty: flag,
		hiddenGroups: texts,
		groupOrder: texts,
		columns: texts,
		widths: record(number),
		date: text,
	}),
	"kind",
);

const updateEntry = needs(
	shape<UpdateEntry>({ id: text, at: time, text, by: text, status: text }),
	"id",
	"at",
	"text",
	"by",
);
const suggestion = needs(
	shape<Suggestion>({
		type: text,
		parent: text,
		props: values,
		note: text,
		by: text,
		at: time,
	}),
	"by",
	"at",
);
const fileMeta = shape<FileMeta>({
	hash: text,
	name: text,
	mime: text,
	filetype: text as Reader<FileType>,
	size: number,
	width: number,
	height: number,
	pages: number,
	duration: number,
	display: text,
	thumb: text,
	text,
	extracted: text,
	history: list(needs(shape<{ hash: string; at: number }>({ hash: text, at: time }), "hash", "at")),
});
const opRecord = shape<OpRecord>({ action: text, label: text, payload: json, undone: flag });
const yes: Reader<true> = (v) => v === true || undefined;
const personRecord = needs(shape<PersonRecord>({ name: text, left: yes }), "name");
const peopleRecord = record(personRecord);
const inboxMark = shape<InboxMark>({ since: time, later: time, by: text });
const inboxMarks = record(inboxMark);
const commentRecord = needs(
	shape<CommentRecord>({
		at: time,
		by: text,
		text,
		to: text,
		passage: needs(shape<Passage>({ words: text, from: text, to: text }), "words"),
	}),
	"at",
	"by",
	"text",
);
const saidRecord = needs(
	shape<Said>({ at: time, by: text, to: text, comment: text, seen: yes }),
	"at",
	"by",
	"to",
);
const settingsRecord = shape<Omit<SettingsRecord, "notesViews">>({
	setupLang: text,
	format: number,
	icon: text,
	filesPos: text,
	filesPinned: flag,
	filesTree: treeMode,
	notesPos: text,
	notesPinned: flag,
	notesTree: treeMode,
});

function readSchema(doc: Y.Doc): TypeSchema {
	const s = schemaMap(doc);
	const str = (k: string) => text(s.get(k));
	const properties = Object.entries(record(propDef)(s.get("properties")) ?? {})
		.filter(([, def]) => def.name || def.kind)
		.map(
			([id, def]): PropDef => ({
				...def,
				id,
				name: def.name ?? "",
				kind: def.kind ?? "text",
				sort: def.sort ?? "V",
			}),
		);
	properties.sort((a, b) => cmpKey(a.sort, b.sort) || a.id.localeCompare(b.id));
	// Two devices may each add a status at once: the first live one counts, the others read as selects.
	const statusId = properties.find((p) => !p.removed && p.kind === "status")?.id;
	for (const [i, p] of properties.entries())
		if (p.kind === "status")
			properties[i] =
				p.id === statusId
					? { ...p, multiple: undefined, ...statusParts(p) }
					: { ...p, kind: "select", multiple: undefined };
	return {
		removedProperties: properties.filter((p) => p.removed),
		name: str("name") ?? "",
		plural: str("plural") || undefined,
		pos: str("pos") || undefined,
		tree: treeMode(s.get("tree")),
		icon: str("icon") ?? "circle",
		color: str("color") ?? "slate",
		description: str("description") ?? "",
		capabilities: capabilities(s.get("capabilities")) ?? {},
		properties: properties.filter((p) => !p.removed),
	};
}

/**
 * Bump when readItem returns something else for the same document. Server and devices store
 * readItem's result next to each document's state, and read every document again once this changes.
 */
export const RECORD_VERSION = 11;

function placeOf(doc: Y.Doc): Place | undefined {
	const home = text(metaMap(doc).get("home"));
	let place: Place | undefined;
	for (const [parent, v] of doc.getMap<unknown>("parents")) {
		const stored = storedPlace(v);
		if (!stored) continue;
		const { sort, at } = stored;
		if (parent === home) return { parent, sort, at };
		if (!place || at > place.at || (at === place.at && parent < place.parent))
			place = { parent, sort, at };
	}
	return place;
}

/** Never throws, whatever the document holds: the server reads what any device sends. */
export function readItem(id: string, doc: Y.Doc): Item | null {
	const meta = metaMap(doc);
	const kind = meta.get("kind");
	// half-synced
	if (typeof kind !== "string" || !kind) return null;
	const rels: Record<string, string[]> = {};
	for (const [p, m] of doc.getMap<unknown>("rels"))
		if (m instanceof Y.Map && m.size) rels[p] = [...m.keys()];
	const str = (k: string) => {
		const v = meta.get(k);
		return v === undefined || v === "" || typeof v === "object" ? undefined : String(v);
	};
	const at = (k: string) => time(meta.get(k));
	const deletedVia = viaRoot(meta.get("deleted"));
	const item: Item = {
		id,
		kind: kind as Kind,
		area: str("area") ?? PERSONAL, // initItem always sets it; the default only guards a malformed document
		title: str("title") ?? "",
		type: str("type") ?? null,
		pinned: str("pinned"),
		place: placeOf(doc),
		props: values(doc.getMap("props")) ?? {},
		extra: record(freeValue)(doc.getMap("extra")) ?? {},
		rels,
		tags: [...doc.getMap("tags").keys()].sort(),
		refs: refOrder(doc),
		body: doc.getText("body").toString(),
		rules: doc.getText("rules").toString(),
		updates: list(updateEntry)(doc.getArray("updates")) ?? [],
		created: at("created") ?? 0,
		updated: at("updated") ?? at("created") ?? 0,
		createdBy: str("createdBy"),
		deleted: meta.get("deleted") === true || deletedVia !== undefined,
		deletedVia,
		doneAt: at("done"),
		source: str("source"),
	};
	const later = at("later");
	if (later !== undefined) item.later = later;
	const inbox = at("inbox");
	if (inbox !== undefined) item.inbox = inbox;
	const inboxes = inboxMarks(doc.getMap("inboxes"));
	if (inboxes && Object.keys(inboxes).length) item.inboxes = inboxes;
	const comments = readComments(doc);
	if (Object.keys(comments).length) item.comments = comments;
	const closed = readClosed(doc);
	if (Object.keys(closed).length) item.closed = closed;
	const said = readSaid(doc);
	if (Object.keys(said).length) item.said = said;
	const sug = suggestion(meta.get("suggestion"));
	if (sug) item.suggestion = sug;
	if (item.type === META_TYPE) {
		item.schema = readSchema(doc);
		if (doc.getMap("tabs").size) item.schema.views = readTabs(doc);
	}
	if (kind === "file") item.file = fileMeta(doc.getMap("file")) as FileMeta;
	if (kind === "note") {
		const drawings = drawingsInfo(doc);
		if (drawings) item.drawings = drawings;
	}
	if (kind === "op") item.op = opRecord(doc.getMap("op")) as OpRecord;
	if (kind === "people") item.people = peopleRecord(doc.getMap("people"));
	if (kind === "settings") {
		item.settings = settingsRecord(doc.getMap("settings")) ?? {};
		const views = readTabs(doc, NOTES_TABS);
		if (views.length) item.settings.notesViews = views;
	}
	return item;
}

/** Where a document keeps its tabs: `tabs`, or in the settings doc those of the "Notes" page. */
export const NOTES_TABS = "notesTabs";
type TabsKey = "tabs" | typeof NOTES_TABS;

function readTabs(doc: Y.Doc, key: TabsKey = "tabs"): ViewTab[] {
	return Object.entries(record(viewTab)(doc.getMap(key)) ?? {})
		.map(([id, tab]) => ({ ...tab, id, pos: tab.pos ?? "V" }))
		.sort((a, b) => cmpKey(a.pos, b.pos) || a.id.localeCompare(b.id));
}

// Writers: call inside doc.transact.

export interface ItemInit {
	kind?: Kind;
	area?: string; // default: PERSONAL
	title?: string;
	type?: string | null;
	body?: string;
	rules?: string;
	tags?: string[];
	refs?: string[];
	parent?: string;
	props?: Record<string, Value>;
	extra?: Record<string, FreeValue>;
	rels?: Record<string, string[]>;
	pinned?: string;
	inbox?: number; // kept in its maker's inbox since; 0: in nobody's though it belongs nowhere
	created?: number;
	updated?: number;
	createdBy?: string;
	source?: string;
}

export function initItem(doc: Y.Doc, init: ItemInit, now = Date.now()) {
	const meta = metaMap(doc);
	meta.set("kind", init.kind ?? "note");
	meta.set("area", init.area ?? PERSONAL);
	meta.set("title", init.title ?? "");
	if (init.type) meta.set("type", init.type);
	if (init.pinned) meta.set("pinned", init.pinned);
	if (init.source) meta.set("source", init.source);
	if (init.createdBy) meta.set("createdBy", init.createdBy);
	meta.set("created", init.created ?? now);
	meta.set("updated", init.updated ?? init.created ?? now);
	if (init.body) doc.getText("body").insert(0, init.body);
	if (init.rules?.trim()) doc.getText("rules").insert(0, init.rules);
	for (const t of init.tags ?? []) setMember(doc, "tags", t, true);
	for (const r of init.refs ?? []) setMember(doc, "refs", r, true);
	if (init.parent) setPlace(doc, init.parent, undefined, init.created ?? now);
	if (init.inbox)
		setInboxMark(doc, parseOrigin(init.createdBy ?? "").person?.id, { since: init.inbox });
	else if (init.inbox === 0) meta.set("inbox", 0);
	for (const [k, v] of Object.entries(init.props ?? {})) setProp(doc, k, v);
	for (const [k, v] of Object.entries(init.extra ?? {})) setExtra(doc, k, v);
	for (const [p, ids] of Object.entries(init.rels ?? {}))
		for (const t of ids) setRel(doc, p, t, true);
}

type MetaField =
	"title" | "type" | "pinned" | "deleted" | "source" | "suggestion" | "later" | "inbox";

/** null, "" or false clears a field. */
export function setMeta(
	doc: Y.Doc,
	fields: Partial<Record<MetaField, MetaValue | null>>,
	now = Date.now(),
) {
	const meta = metaMap(doc);
	for (const [k, v] of Object.entries(fields)) {
		if (v === undefined) continue;
		if (v === null || v === "" || v === false) {
			if (meta.has(k)) meta.delete(k);
		} else if (meta.get(k) !== v) meta.set(k, v);
	}
	touch(doc, now);
}

export function touch(doc: Y.Doc, now = Date.now()) {
	metaMap(doc).set("updated", now);
}

/** What the entry is to `person`'s inbox from now on (null: by the rule); without one, to everybody's. */
export function setInboxMark(doc: Y.Doc, person: string | undefined, mark: InboxMark | null) {
	if (!person) return setMeta(doc, { inbox: mark?.since ?? null, later: mark?.later ?? null });
	const inboxes = doc.getMap<InboxMark>("inboxes");
	const kept = Object.entries(mark ?? {}).filter(([, v]) => v !== undefined);
	if (kept.length) inboxes.set(person, Object.fromEntries(kept));
	else inboxes.delete(person);
}

/** What the document says the entry is to `person`'s inbox. */
export const inboxMarkOf = (doc: Y.Doc, person: string) =>
	inboxMark(doc.getMap("inboxes").get(person));

/** What a document holds of the conversations about its entry (see comments.ts). */
export const readComments = (doc: Y.Doc) => record(commentRecord)(doc.getMap("comments")) ?? {};
export const readClosed = (doc: Y.Doc) => record(time)(doc.getMap("closed")) ?? {};
export const readSaid = (doc: Y.Doc) => record(saidRecord)(doc.getMap("said")) ?? {};

const TOUCH_ORIGIN = "touch";
const TOUCH_EVERY_MS = 3000;

/**
 * Local text edits move meta.updated right away, then at most every TOUCH_EVERY_MS (the last edit
 * of a burst counts too). Remote edits don't, they bring their own time. Stamps in a separate
 * transaction so it stays out of the text's undo history. Returns a stop function.
 */
export function touchOnTextEdit(doc: Y.Doc, clock: () => number = Date.now): () => void {
	const text = doc.getText("body");
	let last = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stamp = () => {
		timer = undefined;
		last = clock();
		doc.transact(() => touch(doc, last), TOUCH_ORIGIN);
	};
	const onEdit = (_e: Y.YTextEvent, tr: Y.Transaction) => {
		if (!tr.local || timer) return;
		const wait = Math.max(0, last + TOUCH_EVERY_MS - clock());
		timer = setTimeout(stamp, wait);
	};
	text.observe(onEdit);
	return () => {
		text.unobserve(onEdit);
		if (timer) {
			clearTimeout(timer);
			stamp();
		}
	};
}

/** Puts the entry below `parentId` and nowhere else, or with null nowhere. Where it lies already, only `sort` changes. */
export function setPlace(doc: Y.Doc, parentId: string | null, sort?: string, at = Date.now()) {
	const places = doc.getMap<StoredPlace>("parents");
	const meta = metaMap(doc);
	if (meta.has("home")) meta.delete("home");
	for (const p of [...places.keys()]) if (p !== parentId) places.delete(p);
	if (!parentId) return;
	const now = places.get(parentId);
	if (now && (sort === undefined || sort === now.sort)) return;
	places.set(parentId, { sort: sort ?? keyBetween(null, null), at: now?.at ?? at });
}

/** No value: such a property is not stored. */
export function isEmpty(v: unknown): v is null | undefined | "" | [] {
	return v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
}

export function setProp(doc: Y.Doc, propId: string, value: Value | null | undefined) {
	const props = doc.getMap<Value>("props");
	if (isEmpty(value)) props.delete(propId);
	else if (JSON.stringify(props.get(propId)) !== JSON.stringify(value)) props.set(propId, value);
}

export function setExtra(doc: Y.Doc, name: string, value: FreeValue | null | undefined) {
	const extra = doc.getMap<FreeValue>("extra");
	const key = name.trim();
	if (!key) return;
	if (!value || isEmpty(value.v)) extra.delete(key);
	else extra.set(key, value);
}

export function setRel(doc: Y.Doc, propId: string, target: string, on: boolean) {
	const rels = doc.getMap<unknown>("rels");
	if (on) ensureSubMap(rels, propId).set(target, true);
	else {
		const targets = rels.get(propId);
		if (targets instanceof Y.Map) targets.delete(target);
	}
}

export function setMember(doc: Y.Doc, set: "tags" | "refs", key: string, on: boolean) {
	const m = doc.getMap(set);
	const k = set === "tags" ? normalizeTag(key) : key;
	if (!k) return;
	if (on && set === "refs") addRef(doc, k);
	else if (on) m.set(k, true);
	else m.delete(k);
}

/** The refs in their order, by sort key. */
export function refOrder(doc: Y.Doc): string[] {
	return [...doc.getMap<unknown>("refs").entries()]
		.map(([k, sort]) => [k, text(sort) ?? ""] as const)
		.sort((a, b) => cmpKey(a[1], b[1]) || cmpKey(a[0], b[0]))
		.map(([k]) => k);
}

/**
 * Gives a new key to each ref that shares its place with the one before (added at once on two
 * devices), so one can go between two. Other refs keep theirs: rewriting a ref would bring it back
 * if another device removed it meanwhile.
 */
function keyedRefs(doc: Y.Doc): Y.Map<string> {
	const m = doc.getMap<string>("refs");
	let prev: string | null = null;
	for (const k of refOrder(doc)) {
		const v = m.get(k)!;
		if (prev === null || cmpKey(v, prev) > 0) prev = v;
		else {
			prev = keyBetween(prev, null);
			m.set(k, prev);
		}
	}
	return m;
}

/**
 * A ref at the front (a link from the text, pinned) or the end (set by hand); one already there
 * keeps its place. Writes no other ref, see keyedRefs.
 */
export function addRef(doc: Y.Doc, target: string, front = false) {
	const m = doc.getMap<string>("refs");
	if (m.has(target)) return;
	const keys = [...m.values()].sort(cmpKey);
	m.set(target, front ? keyBetween(null, keys[0] ?? null) : keyBetween(keys.at(-1) ?? null, null));
}

/** Moves a ref in front of `before`, or to the end. */
export function moveRef(doc: Y.Doc, target: string, before: string | null) {
	const m = keyedRefs(doc);
	if (!m.has(target) || target === before) return;
	const rest = refOrder(doc).filter((k) => k !== target);
	const at = before === null ? rest.length : rest.indexOf(before);
	if (at < 0) return;
	const lo = rest[at - 1];
	const hi = rest[at];
	m.set(
		target,
		keyBetween(lo === undefined ? null : m.get(lo)!, hi === undefined ? null : m.get(hi)!),
	);
}

/** The texts of a document (Y.Text): the body and the rules for agents. */
export const DOC_TEXTS = ["body", "rules"] as const;
export type DocText = (typeof DOC_TEXTS)[number];

/** Replace body text with minimal edits (common prefix/suffix), so concurrent edits elsewhere merge. */
export function replaceBody(doc: Y.Doc, next: string) {
	replaceText(doc, "body", next);
}

/** "Rules for agents": only blank lines or spaces count as none. */
export function setRules(doc: Y.Doc, next: string | null) {
	replaceText(doc, "rules", next?.trim() ? next : "");
}

/** Replace one text of the document with minimal edits (see replaceBody). */
export function replaceText(doc: Y.Doc, name: DocText, next: string) {
	const text = doc.getText(name);
	const prev = text.toString();
	if (prev === next) return;
	let start = 0;
	while (start < prev.length && start < next.length && prev[start] === next[start]) start++;
	let endPrev = prev.length;
	let endNext = next.length;
	while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
		endPrev--;
		endNext--;
	}
	// Never between the two halves of an emoji: 🟢 and 🔴 share the first one, and half a pair is stored as "�"
	const half = (i: number) => prev.charCodeAt(i) & 0xfc00;
	if (start > 0 && half(start - 1) === 0xd800) start--;
	if (endPrev < prev.length && half(endPrev) === 0xdc00) {
		endPrev++;
		endNext++;
	}
	if (endPrev > start) text.delete(start, endPrev - start);
	if (endNext > start) text.insert(start, next.slice(start, endNext));
}

export function appendUpdate(doc: Y.Doc, entry: Omit<UpdateEntry, "id">) {
	doc.getArray<UpdateEntry>("updates").push([{ ...entry, id: newId() }]);
}

/** Takes an update out; returns it and where it was, to put it back. */
export function removeUpdate(
	doc: Y.Doc,
	id: string,
): { entry: UpdateEntry; at: number } | undefined {
	const arr = doc.getArray<UpdateEntry>("updates");
	const at = arr.toArray().findIndex((u) => u?.id === id);
	if (at < 0) return undefined;
	const entry = arr.get(at);
	arr.delete(at, 1);
	return { entry, at };
}

/** Puts a removed update back where it was (or at the end, if the list got shorter). */
export function putBackUpdate(doc: Y.Doc, entry: UpdateEntry, at: number) {
	const arr = doc.getArray<UpdateEntry>("updates");
	if (arr.toArray().some((u) => u?.id === entry.id)) return;
	arr.insert(Math.min(at, arr.length), [entry]);
}

export function initSchema(
	doc: Y.Doc,
	s: Partial<Omit<TypeSchema, "properties" | "removedProperties">> & {
		properties?: Omit<PropDef, "sort">[];
	},
) {
	const schema = schemaMap(doc);
	for (const k of ["name", "icon", "color", "description"] as const)
		if (s[k] !== undefined) schema.set(k, s[k]);
	if (s.plural) schema.set("plural", s.plural);
	if (!(schema.get("capabilities") instanceof Y.Map)) schema.set("capabilities", new Y.Map());
	if (!(schema.get("properties") instanceof Y.Map)) schema.set("properties", new Y.Map());
	for (const [k, v] of Object.entries(s.capabilities ?? {}))
		setCapability(doc, k as keyof Capabilities, v);
	let prev: string | null = null;
	for (const p of s.properties ?? []) {
		prev = keyBetween(prev, null);
		upsertProp(doc, p.id, { ...p, sort: prev });
	}
}

export function initType(
	doc: Y.Doc,
	s: Parameters<typeof initSchema>[1] & { name: string },
	init: Pick<ItemInit, "createdBy" | "created" | "source"> = {},
	now = Date.now(),
) {
	initItem(doc, { kind: "note", type: META_TYPE, title: s.name, ...init }, now);
	initSchema(doc, { ...s, icon: s.icon ?? "box", description: s.description ?? "" });
}

export function setSchemaField(
	doc: Y.Doc,
	field: "name" | "plural" | "icon" | "color" | "description" | "pos" | "tree",
	value: string,
) {
	if (value) schemaMap(doc).set(field, value);
	else schemaMap(doc).delete(field);
}

export function setCapability<K extends keyof Capabilities>(
	doc: Y.Doc,
	key: K,
	value: Capabilities[K] | null | undefined,
) {
	const caps = ensureSubMap(schemaMap(doc), "capabilities");
	if (value === null || value === undefined || value === false) caps.delete(key);
	else caps.set(key, value);
}

/** A change of a record: undefined leaves a field, null clears it. */
export type Patch<T> = { [K in keyof T]?: T[K] | null };

/** Writes a patch into a map. `clears`: other values that count as null. */
function patchMap(m: Y.Map<unknown>, patch: object, clears = (_v: unknown): boolean => false) {
	for (const [k, v] of Object.entries(patch)) {
		if (v === undefined) continue;
		if (v === null || clears(v)) m.delete(k);
		else m.set(k, v);
	}
}

/** Each property is its own Y.Map, so two devices can change different properties at once. */
export function upsertProp(doc: Y.Doc, propId: string, patch: Patch<Omit<PropDef, "id">>) {
	const props = ensureSubMap(schemaMap(doc), "properties");
	const isNew = !(props.get(propId) instanceof Y.Map);
	const prop = ensureSubMap(props, propId);
	if (isNew && !patch.sort) prop.set("sort", keyBetween(lastSortKey(props), null));
	// a rename keeps the old name, so views that still name it keep working (see propByName)
	const was = prop.get("name");
	if (
		typeof patch.name === "string" &&
		typeof was === "string" &&
		was.trim() &&
		titleKey(was) !== titleKey(patch.name) &&
		patch.formerNames === undefined
	) {
		const former = (prop.get("formerNames") as string[] | undefined) ?? [];
		const next = [
			...former.filter(
				(n) => titleKey(n) !== titleKey(was) && titleKey(n) !== titleKey(patch.name!),
			),
			was,
		].slice(-5);
		prop.set("formerNames", next);
	}
	patchMap(prop, patch, (v) => v === "");
}

/**
 * The property a view or query means by `name`: the current name first, then the id, then a
 * former name (a view written on a device that missed a rename). Removed properties don't count.
 */
export function propByName(
	schema: Pick<TypeSchema, "properties"> | undefined,
	name: string,
	ok: (p: PropDef) => boolean = () => true,
): PropDef | undefined {
	const props = schema?.properties.filter(ok) ?? [];
	const key = titleKey(name);
	return (
		props.find((p) => titleKey(p.name) === key) ??
		props.find((p) => p.id === name) ??
		props.find((p) => p.formerNames?.some((n) => titleKey(n) === key))
	);
}

/** The highest sort key among the properties, null when none has one. */
function lastSortKey(props: Y.Map<unknown>): string | null {
	const keys = [...props.values()]
		.map((p) => (p instanceof Y.Map ? p.get("sort") : undefined))
		.filter((k): k is string => typeof k === "string" && !!k);
	return keys.sort().at(-1) ?? null;
}

/** Keeps the values and the definition as a tombstone, so they still show by name under "Weitere Eigenschaften". */
export function removeProp(doc: Y.Doc, propId: string) {
	upsertProp(doc, propId, { removed: true });
}

export function setFileMeta(doc: Y.Doc, patch: Patch<FileMeta>) {
	patchMap(doc.getMap<unknown>("file"), patch);
}

export function setOp(doc: Y.Doc, op: OpRecord) {
	patchMap(doc.getMap<unknown>("op"), op);
}

/** `null` as the patch removes the tab. */
export function setTab(
	doc: Y.Doc,
	id: string,
	patch: Patch<Omit<ViewTab, "id">> | null,
	key: TabsKey = "tabs",
) {
	const tabs = doc.getMap<unknown>(key);
	if (patch === null) tabs.delete(id);
	else {
		const found = tabs.get(id);
		let m: Y.Map<unknown>;
		if (found instanceof Y.Map) m = found;
		else {
			m = toMap(record(json)(found) ?? {});
			tabs.set(id, m);
		}
		patchMap(m, patch, (v) => Array.isArray(v) && !v.length);
	}
	touch(doc);
}

/** An empty list goes back to the default views. */
export function setTabs(doc: Y.Doc, list: Omit<ViewTab, "pos">[], key: TabsKey = "tabs") {
	const tabs = doc.getMap<unknown>(key);
	for (const k of [...tabs.keys()]) tabs.delete(k);
	let pos: string | null = null;
	for (const { id, ...t } of list) {
		pos = keyBetween(pos, null);
		tabs.set(id, toMap({ ...t, pos }));
	}
	touch(doc);
}

function ensureSubMap(parent: Y.Map<unknown>, key: string): Y.Map<unknown> {
	const m = parent.get(key);
	if (m instanceof Y.Map) return m;
	const fresh = new Y.Map<unknown>();
	parent.set(key, fresh);
	return fresh;
}

function toMap(o: Record<string, unknown>): Y.Map<unknown> {
	const m = new Y.Map<unknown>();
	for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) m.set(k, v);
	return m;
}

export function setSettings(doc: Y.Doc, patch: Patch<Omit<SettingsRecord, "notesViews">>) {
	patchMap(doc.getMap<unknown>("settings"), patch);
}

/** Who is a member now. Those no longer in the list stay, marked as gone. */
export function setPeople(doc: Y.Doc, members: Person[]) {
	if (!metaMap(doc).has("kind")) initItem(doc, { kind: "people" });
	const people = doc.getMap<unknown>("people");
	const set = (id: string, name: string, left?: true) => {
		const now = personRecord(people.get(id));
		if (now?.name !== name || now.left !== left) people.set(id, left ? { name, left } : { name });
	};
	for (const { id, name } of members) set(id, name);
	for (const [id, { name }] of Object.entries(peopleRecord(people) ?? {}))
		if (!members.some((m) => m.id === id)) set(id, name, true);
}

export function normalizeTag(t: string): string {
	return t.trim().replace(/^#+/, "").replace(/\s+/g, "-").toLowerCase();
}

// Time-sortable ids: 9 chars of time + 8 random chars, base36.
export function newId(): string {
	const time = Date.now().toString(36).padStart(9, "0");
	const random = Array.from(crypto.getRandomValues(new Uint8Array(8)))
		.map((b) => (b % 36).toString(36))
		.join("");
	return time + random;
}

export function shortId(prefix: string): string {
	return `${prefix}_${newId().slice(-8)}`;
}

export function titleKey(title: string) {
	return title.trim().toLowerCase();
}

/** A date range as stored: "2026-03-01/2026-06-30", either side may be empty. */
export function parseRange(v: unknown): { start: string; end: string } {
	const [start = "", end = ""] = typeof v === "string" && v ? v.split("/") : [];
	return { start, end };
}
/** The stored form of a range; "" when both sides are empty. */
export const formatRange = (start: string, end: string) => (start || end ? `${start}/${end}` : "");

export function displayTitle(item: Pick<Item, "title" | "file">): string {
	return item.title || item.file?.name || "";
}

export function areaOf(doc: Y.Doc | undefined): string {
	const a = doc && metaMap(doc).get("area");
	return typeof a === "string" ? a : PERSONAL;
}

/** An unknown option id stays as is. */
export function optionNames(p: PropDef, v: Value): string[] {
	return (Array.isArray(v) ? v : [v]).map(
		(id) => p.options?.find((o) => o.id === id)?.name ?? String(id),
	);
}

/** A note or file rather than an op or the settings. */
export function isContentKind(kind: Kind) {
	return kind === "note" || kind === "file";
}

/** Not deleted, and content (isContentKind). */
export function isContent(i: Item) {
	return !i.deleted && isContentKind(i.kind);
}
