// Queries as text, typed and shown in any UI language:
//
//   type:Task status:open under:[[Relaunch]] due<=+7d sort:due group:path
//   (type:Person | #people) #author
//   type:Project in:this -status:done view:board group:status
//   type:Task Project.status:active "Blocked by".status:open
//
// Space = AND, | = OR, - = NOT, parentheses group.
import { FILE_TYPES, type FileType } from "./filetype";
import type { Index } from "./graph";
import { LANGS, type Lang, words } from "./i18n";
import { statusGroupOf } from "./input";
import { META_TYPE, propByName, titleKey, VIEW_KINDS, type ViewKind } from "./model";
import { ME, peopleNamed } from "./people";
import {
	type Cond,
	conjuncts,
	FIELDS,
	fieldPaths,
	type Op,
	type QueryDef,
	type Ref,
	STATUS_KEYS,
	type StatusKey,
	type Without,
} from "./query";
import { foldUmlauts as fold } from "./text";
import { statusProp } from "./traits";

const GROUPS = ["path", "status", "statusGroup", "type"] as const;
const WITHOUT: Without[] = ["type", "parents", "children", "usage", "openChildren"];

type KwTable = Map<string, string>; // word -> neutral key
let kwCache: Record<string, KwTable> | null = null;

const KW_KEYS = {
	key: [
		"type",
		"under",
		"in",
		"linked",
		"status",
		"filetype",
		"without",
		"sort",
		"group",
		"view",
		"columns",
		"limit",
		"collapsed",
	],
	bare: ["inbox", "file", "pinned", "blocked", "dormant"],
	value: ["this", "empty", "today", "yes", "me"],
	field: [...FIELDS],
	status: STATUS_KEYS,
	groupBy: [...GROUPS],
	view: VIEW_KINDS,
	filetype: FILE_TYPES,
	without: WITHOUT,
} as const;

function tables(): Record<string, KwTable> {
	if (kwCache) return kwCache;
	const out: Record<string, KwTable> = {};
	for (const [cat, keys] of Object.entries(KW_KEYS)) {
		const m: KwTable = new Map();
		for (const lang of LANGS)
			for (const k of keys) for (const w of words(lang, `q.${cat}.${k}`)) m.set(fold(w), k);
		for (const k of keys) m.set(fold(k), k);
		out[cat] = m;
	}
	kwCache = out;
	return out;
}

const kw = (cat: keyof typeof KW_KEYS, word: string) => tables()[cat]!.get(fold(word));
const say = (lang: Lang, cat: string, key: string) => words(lang, `q.${cat}.${key}`)[0] ?? key;

interface ParseResult {
	def: QueryDef;
	errors: string[];
}

interface Tok {
	t: "(" | ")" | "|" | "-" | "term";
	v?: string;
}

function tokenize(src: string): Tok[] {
	const out: Tok[] = [];
	let i = 0;
	while (i < src.length) {
		const c = src[i]!;
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		if (c === "(" || c === ")" || c === "|") {
			out.push({ t: c });
			i++;
			continue;
		}
		const beforeWord = i + 1 < src.length && !/\s/.test(src[i + 1]!);
		const afterGap =
			out.length === 0 || out.at(-1)!.t !== "term" || /\s|\(|\|/.test(src[i - 1] ?? " ");
		if (c === "-" && beforeWord && afterGap) {
			out.push({ t: "-" });
			i++;
			continue;
		}
		// the end of a [[link]] or "quote" opened at `from`, or the end of the source when unclosed
		const closeAt = (close: string, from: number) => {
			const end = src.indexOf(close, from);
			return end < 0 ? src.length : end + close.length;
		};
		let j = i;
		let v = "";
		while (j < src.length) {
			const ch = src[j]!;
			if (src.startsWith("[[", j) || ch === '"') {
				const stop = ch === '"' ? closeAt('"', j + 1) : closeAt("]]", j);
				v += src.slice(j, stop);
				j = stop;
				continue;
			}
			if (/\s/.test(ch) || ch === "(" || ch === ")" || ch === "|") break;
			v += ch;
			j++;
		}
		out.push({ t: "term", v });
		i = j;
	}
	return out;
}

const unquote = (s: string) =>
	s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;

/** The names in a list with commas, quoted together or one by one: `"a, b"`, `-"Due date",b`. */
const names = (list: string) =>
	list
		.replaceAll('"', "")
		.split(",")
		.map((name) => name.trim())
		.filter(Boolean);

export function parseQuery(src: string, ix: Index): ParseResult {
	const toks = tokenize(src);
	let pos = 0;
	const errors: string[] = [];
	const def: QueryDef = {};

	const ref = (raw: string): Ref | { unresolved: string } => {
		const v = unquote(raw.trim());
		if (kw("value", v) === "this") return { this: true };
		const title = v.replace(/^\[\[|\]\]$/g, "").trim();
		if (ix.get(title)) return { id: title };
		const id = ix.resolveTitle(title);
		return id ? { id } : { unresolved: title };
	};

	/** A field as it is stored: built-in ones neutral, also in "Blocked by".status, step by step. */
	const fieldName = (raw: string): string => {
		const field = kw("field", raw);
		const own = () => [...ix.types.values()].some((t) => propByName(t.schema, raw));
		if (field || !raw.includes(".") || own()) return field ?? raw;
		const step = (s: string) => kw("field", s) ?? (kw("key", s) === "status" ? "status" : s);
		return raw.replaceAll('"', "").split(".").map(step).join(".");
	};

	/** A synonym of a whole group ("in Arbeit", "fertig") is the group; option names stay names. */
	const statusKey = (value: string): StatusKey | undefined => {
		const s = kw("status", value) as StatusKey | undefined;
		const g = s || isStatusOptionName(ix, value) ? undefined : statusGroupOf(value);
		return s ?? (g === "todo" ? "new" : g);
	};

	/** An unknown link target is reported and becomes an `unresolved` condition. */
	const linkCond = (raw: string, cond: (r: Ref) => Cond): Cond => {
		const r = ref(raw);
		if (!("unresolved" in r)) return cond(r);
		errors.push(`link:${r.unresolved}`);
		return { unresolved: r.unresolved };
	};

	/** `sort:`, `view:` … say how the result shows; false for a key that is a condition. */
	const setting = (key: string, value: string): boolean => {
		switch (key) {
			case "sort":
				def.sort = names(value).map((s) => {
					const desc = s.startsWith("-");
					const name = desc ? s.slice(1) : s;
					return { key: kw("field", name) ?? name, desc: desc || undefined };
				});
				return true;
			case "group":
				def.group = kw("groupBy", value) ?? kw("field", value) ?? value;
				return true;
			case "view": {
				const v = kw("view", value) as ViewKind | undefined;
				if (v) def.view = v;
				else errors.push(`view:${value}`);
				return true;
			}
			case "columns":
				def.columns = names(value).map((c) => kw("field", c) ?? c);
				return true;
			case "limit": {
				const n = Number(value);
				if (n > 0) def.limit = Math.floor(n);
				return true;
			}
			case "collapsed":
				if (kw("value", value) === "yes") def.collapsed = true;
				return true;
		}
		return false;
	};

	/** A condition with a word of its own: `type:`, `under:`, `status:` … */
	const keyCond = (key: string, value: string): Cond | null => {
		switch (key) {
			case "type": {
				if (!value) return null;
				if (LANGS.some((l) => words(l, "q.metaType").some((w) => fold(w) === fold(value))))
					return { type: META_TYPE };
				if (ix.types.has(value)) return { type: value };
				const id = ix.typeByName(value);
				if (!id) errors.push(`type:${value}`);
				return id ? { type: id } : { typeName: value };
			}
			case "under":
				return linkCond(value, (r) => ({ under: r }));
			case "in":
				return linkCond(value, (r) => ({ in: r }));
			case "linked": {
				// linked:under:[[X]]
				const sub = /^([^:[]+):(.*)$/.exec(value);
				return sub && kw("key", sub[1]!) === "under"
					? linkCond(sub[2]!, (r) => ({ linkedUnder: r }))
					: linkCond(value, (r) => ({ linked: r }));
			}
			case "status": {
				const s = statusKey(value);
				return s ? { status: s } : { prop: "status", op: ":", value };
			}
			case "without": {
				const w = kw("without", value) as Without | undefined;
				if (!w) errors.push(`without:${value}`);
				return w ? { without: w } : null;
			}
			case "filetype": {
				const f = kw("filetype", value) as FileType | undefined;
				if (!f) errors.push(`filetype:${value}`);
				return f ? { filetype: f } : null;
			}
		}
		return null;
	};

	const term = (raw: string): Cond | null => {
		if (raw.startsWith("#") && raw.length > 1) return { tag: raw.slice(1).toLowerCase() };
		const m = /^("[^"]*"|[^:<>!=]+)(<=|>=|!=|:|<|>|=)(.*)$/.exec(raw);
		if (!m) {
			const bare = kw("bare", raw);
			if (bare) return { [bare]: true } as Cond;
			if (raw.startsWith("[[")) {
				const r = ref(raw);
				return "unresolved" in r ? r : { linked: r };
			}
			return { text: unquote(raw) };
		}
		const keyRaw = unquote(m[1]!);
		const op = (m[2] === "=" ? ":" : m[2]) as Op;
		const value = unquote(m[3]!);
		const key = op === ":" ? kw("key", keyRaw) : undefined;
		if (key) return setting(key, value) ? null : keyCond(key, value);
		const prop = fieldName(keyRaw);
		const valueKw = kw("value", value);
		if (valueKw === "empty") return { prop, op: "empty" };
		if (value.startsWith("[[") || valueKw === "this")
			return linkCond(value, (r) => ({ prop, op, value: { ref: r } }));
		if (prop.endsWith(".status")) return { prop, op, value: statusKey(value) ?? value };
		if (isPersonField(ix, prop)) {
			if (valueKw === "me") return { prop, op, value: { person: ME } };
			const [hit, ...more] = peopleNamed(ix, value);
			if (hit && !more.length) return { prop, op, value: { person: hit.id } };
		}
		return { prop, op, value: valueKw === "today" ? "+0d" : value };
	};

	const parseOr = (): Cond | null => {
		const parts: Cond[] = [];
		let cur = parseAnd();
		if (cur) parts.push(cur);
		while (toks[pos]?.t === "|") {
			pos++;
			cur = parseAnd();
			if (cur) parts.push(cur);
		}
		return joinParts(parts, "or");
	};
	const parseAnd = (): Cond | null => {
		const parts: Cond[] = [];
		while (pos < toks.length && toks[pos]!.t !== ")" && toks[pos]!.t !== "|") {
			const c = parseUnary();
			if (c) parts.push(c);
		}
		return joinParts(parts, "and");
	};
	const parseUnary = (): Cond | null => {
		const tok = toks[pos++]!;
		if (tok.t === "-") {
			const c = parseUnary();
			return c ? { not: c } : null;
		}
		if (tok.t === "(") {
			const c = parseOr();
			if (toks[pos]?.t === ")") pos++;
			return c;
		}
		if (tok.t === "term") return term(tok.v!);
		return null;
	};
	let where: Cond | null = null;
	while (pos < toks.length) {
		const c = parseOr();
		if (c) where = where ? { and: [...conjuncts(where), c] } : c;
		if (toks[pos]?.t === ")") pos++;
	}
	if (where) def.where = where;
	return { def, errors };
}

function joinParts(parts: Cond[], op: "and" | "or"): Cond | null {
	if (parts.length === 0) return null;
	if (parts.length === 1) return parts[0]!;
	return op === "and" ? { and: parts } : { or: parts };
}

function isStatusOptionName(ix: Index, word: string): boolean {
	const k = titleKey(word);
	for (const t of ix.types.values())
		if (statusProp(t.schema)?.options?.some((o) => titleKey(o.name) === k)) return true;
	return false;
}

/** Also one of a linked entry ("Project.Editor"). */
function isPersonField(ix: Index, name: string): boolean {
	const names = [name, ...fieldPaths(name).map(([, rest]) => rest)];
	for (const t of ix.types.values())
		if (names.some((n) => propByName(t.schema, n)?.kind === "person")) return true;
	return false;
}

export function printQuery(def: QueryDef, lang: Lang, ix: Index): string {
	const parts: string[] = [];
	if (def.where) parts.push(printCond(def.where, lang, ix, true));
	const k = (key: string) => say(lang, "key", key);
	const field = (f: string) => printField(f, lang);
	if (def.sort?.length)
		parts.push(`${k("sort")}:${def.sort.map((s) => (s.desc ? "-" : "") + field(s.key)).join(",")}`);
	if (def.group)
		parts.push(
			`${k("group")}:${(GROUPS as readonly string[]).includes(def.group) ? say(lang, "groupBy", def.group) : field(def.group)}`,
		);
	if (def.view) parts.push(`${k("view")}:${say(lang, "view", def.view)}`);
	if (def.columns?.length) parts.push(`${k("columns")}:${def.columns.map(field).join(",")}`);
	if (def.limit) parts.push(`${k("limit")}:${def.limit}`);
	if (def.collapsed) parts.push(`${k("collapsed")}:${say(lang, "value", "yes")}`);
	return parts.filter(Boolean).join(" ");
}

const isField = (f: string) => (FIELDS as readonly string[]).includes(f);

function printField(f: string, lang: Lang) {
	return isField(f) ? say(lang, "field", f) : quoteIf(f);
}

/** A field of a condition: "above.status" step by step in the language's words. */
function printPath(f: string, lang: Lang) {
	const step = (s: string) =>
		s === "status" ? say(lang, "key", s) : isField(s) ? say(lang, "field", s) : s;
	return quoteIf(f.split(".").map(step).join("."));
}

function quoteIf(s: string) {
	return /[\s:()|<>!=]/.test(s) ? `"${s}"` : s;
}

function printRef(r: Ref, lang: Lang, ix: Index) {
	if ("this" in r) return say(lang, "value", "this");
	const t = (ix.get(r.id) ?? ix.all.get(r.id))?.title;
	return `[[${t ?? r.id}]]`;
}

/** By name, where that means nobody else. */
function printPerson(id: string, lang: Lang, ix: Index) {
	if (id === ME) return say(lang, "value", "me");
	const name = ix.peopleIn([id])[0]?.name ?? id;
	return quoteIf(peopleNamed(ix, name).length === 1 ? name : id);
}

function printCond(c: Cond, lang: Lang, ix: Index, top = false): string {
	const k = (key: string) => say(lang, "key", key);
	if ("and" in c) return c.and.map((x) => printCond(x, lang, ix)).join(" ");
	if ("or" in c) {
		const s = c.or.map((x) => printCond(x, lang, ix)).join(" | ");
		return top ? s : `(${s})`;
	}
	// -(a b): without the brackets it would read as -a b
	if ("not" in c)
		return "and" in c.not && c.not.and.length > 1
			? `-(${printCond(c.not, lang, ix)})`
			: `-${printCond(c.not, lang, ix)}`;
	if ("type" in c) {
		if (c.type === META_TYPE) return `${k("type")}:${words(lang, "q.metaType")[0] ?? "Type"}`;
		return `${k("type")}:${quoteIf(ix.typeName(c.type) ?? c.type)}`;
	}
	if ("typeName" in c) return `${k("type")}:${quoteIf(c.typeName)}`;
	if ("tag" in c) return `#${c.tag}`;
	if ("under" in c) return `${k("under")}:${printRef(c.under, lang, ix)}`;
	if ("in" in c) return `${k("in")}:${printRef(c.in, lang, ix)}`;
	if ("linked" in c) return `${k("linked")}:${printRef(c.linked, lang, ix)}`;
	if ("linkedUnder" in c)
		return `${k("linked")}:${k("under")}:${printRef(c.linkedUnder, lang, ix)}`;
	if ("status" in c) return `${k("status")}:${say(lang, "status", c.status)}`;
	if ("inbox" in c) return say(lang, "bare", "inbox");
	if ("pinned" in c) return say(lang, "bare", "pinned");
	if ("blocked" in c) return say(lang, "bare", "blocked");
	if ("dormant" in c) return say(lang, "bare", "dormant");
	if ("without" in c) return `${k("without")}:${say(lang, "without", c.without)}`;
	if ("file" in c) return say(lang, "bare", "file");
	if ("filetype" in c) return `${k("filetype")}:${say(lang, "filetype", c.filetype)}`;
	if ("text" in c) return quoteIf(c.text);
	if ("unresolved" in c) return `[[${c.unresolved}]]`;
	const name = printPath(c.prop, lang);
	if (c.op === "empty") return `${name}:${say(lang, "value", "empty")}`;
	const v = c.value;
	const value = () => {
		if (v === "+0d") return say(lang, "value", "today");
		if (c.prop.endsWith(".status") && STATUS_KEYS.some((s) => s === v))
			return say(lang, "status", String(v));
		if (typeof v !== "object" || !v) return quoteIf(String(v ?? ""));
		return "ref" in v ? printRef(v.ref, lang, ix) : printPerson(v.person, lang, ix);
	};
	return `${name}${c.op}${value()}`;
}
