// Read-only Markdown mirror in data/vault, for backup, grep, git and file-based agents.
// Changes made there get overwritten.
import {
	copyFileSync,
	existsSync,
	linkSync,
	mkdirSync,
	readdirSync,
	rmdirSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { threadsOf } from "@orbis/core/comments";
import { excalidrawFile, findDrawings, readScene, replaceDrawings } from "@orbis/core/drawing";
import type { Index } from "@orbis/core/graph";
import { type Lang, translate } from "@orbis/core/i18n";
import { type CommentRecord, type Item, META_TYPE } from "@orbis/core/model";
import { originText } from "@orbis/core/origin";
import { valueNames } from "@orbis/core/people";
import { isInInbox } from "@orbis/core/placement";
import { blocksAsText } from "@orbis/core/query-blocks";
import { workspaceRules } from "@orbis/core/rules";
import type { Blobs } from "./blobs";
import { minuteText } from "./ops/text";
import type { Store } from "./store";

/** Records change in bursts (typing, imports): the first change starts the timer, and one write covers everything until it fires. */
const SYNC_DELAY_MS = 1500;
/** In a large workspace the timer runs longer: writing takes at most this share of the server's time. */
const MAX_SHARE = 0.03;
const README =
	"# Orbis mirror\n\nGenerated from the Orbis database: every note as Markdown below its parent. Read freely; changes made here are overwritten. To change data, use the app or the MCP tools.\n";

export class Mirror {
	private files = new Map<string, string>(); // relative path -> content signature
	private timer: ReturnType<typeof setTimeout> | null = null;
	private stopped = false;
	/** How long the last write took, in ms. */
	private took = 0;

	constructor(
		private store: Store,
		private root: string,
		private blobs: Blobs,
	) {}

	start() {
		rmSync(this.root, { recursive: true, force: true });
		mkdirSync(this.root, { recursive: true });
		this.write();
		this.store.on({ record: () => this.schedule() });
		const prev = this.blobs.onStored;
		this.blobs.onStored = (h) => {
			prev?.(h);
			this.schedule();
		};
	}

	private schedule() {
		if (this.timer || this.stopped) return;
		this.timer = setTimeout(
			() => {
				this.timer = null;
				this.write();
			},
			Math.max(SYNC_DELAY_MS, this.took / MAX_SHARE),
		);
	}

	/** A file that can't be written (a name too long for the disk) must not keep the workspace from opening. */
	private write() {
		const start = performance.now();
		try {
			this.sync();
		} catch (e) {
			console.error("[mirror]", e);
		}
		this.took = performance.now() - start;
	}

	stop() {
		this.stopped = true;
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
	}

	/** Brings the files on disk in line with the notes. */
	sync() {
		const want = this.wanted();
		let failed: unknown;
		for (const [rel, w] of want) {
			const sig = w.content ?? `blob:${w.blob}`;
			if (this.files.get(rel) === sig) continue;
			if (w.blob !== undefined && !this.blobs.has(w.blob)) continue; // content not on the server yet
			try {
				const abs = this.onDisk(rel);
				mkdirSync(dirname(abs), { recursive: true });
				// never written in place: the old file may be a link to a blob
				if (existsSync(abs)) unlinkSync(abs);
				if (w.content !== undefined) writeFileSync(abs, w.content);
				else this.linkBlob(w.blob!, abs);
				this.files.set(rel, sig);
			} catch (e) {
				failed ??= e; // e.g. a name too long for the disk: the others are still written
			}
		}
		if (failed) console.error("[mirror] not every file could be written, the first:", failed);
		for (const rel of [...this.files.keys()]) {
			if (want.has(rel)) continue;
			const abs = this.onDisk(rel);
			if (existsSync(abs)) unlinkSync(abs);
			this.files.delete(rel);
			pruneEmpty(dirname(abs), this.root);
		}
	}

	/** Where the file at `rel` lies on disk. Throws when that is not below the root. */
	private onDisk(rel: string): string {
		const abs = join(this.root, rel);
		if (!abs.startsWith(join(this.root, "/"))) throw new Error(`not in the mirror: ${rel}`);
		return abs;
	}

	/** Every file the mirror should have, by its path below the root. */
	private wanted() {
		const ix = this.store.index();
		const lang = this.store.lang();
		const want = new Map<string, { content?: string; blob?: string }>();
		const used = new Set<string>();
		const unique = (path: string, id: string) => {
			let p = path;
			if (used.has(p.toLowerCase())) p = p.replace(/(\.[^./]+)?$/, ` (${id.slice(-6)})$1`);
			used.add(p.toLowerCase());
			return p;
		};
		const folderOf = (i: Item): string => {
			const path = ix.ancestors(i.id).map((id) => safe(ix.get(id)!.title));
			if (path.length) return path.join("/");
			if (i.type === META_TYPE) return `_${translate(lang, "nav.types")}`; // pinned or not
			if (i.pinned) return "."; // pinned items without a parent sit at the top of the mirror
			if (isInInbox(i, ix)) return translate(lang, "nav.inbox");
			const tn = ix.typeName(i.type);
			return tn ? safe(tn) : translate(lang, "mirror.noPlace");
		};
		const pathOf = (i: Item, name: string) =>
			unique(`${folderOf(i)}/${name}`.replace(/^\.\//, ""), i.id);
		for (const i of ix.live) {
			if (i.kind === "file" && i.file) {
				want.set(pathOf(i, safe(i.file.name)), { blob: i.file.hash });
				continue;
			}
			// each drawing as a file Excalidraw opens, next to its note (its images are blobs and stay out)
			const drawings = new Map<string, string>();
			for (const [n, { id }] of findDrawings(i.body).entries()) {
				if (drawings.has(id)) continue;
				const path = pathOf(i, `${safe(i.title)}${n ? ` ${n + 1}` : ""}.excalidraw`);
				want.set(path, { content: excalidrawFile(readScene(this.store.getDoc(i.id), id)) });
				drawings.set(id, path.split("/").pop()!);
			}
			// children go into a folder named after this item (folder-note style)
			want.set(pathOf(i, `${safe(i.title)}.md`), { content: render(i, ix, lang, drawings) });
		}
		const ws = workspaceRules(ix);
		const rulesHead = translate(lang, "rules.title");
		want.set("README.md", {
			content:
				README +
				`\n## ${rulesHead}\n\nBinding for agents. A page's "${rulesHead}" section applies to it and everything below it.${ws ? ` These apply to the whole workspace:\n\n${ws.text.trimEnd()}\n` : "\n"}`,
		});
		return want;
	}

	private linkBlob(hash: string, abs: string) {
		try {
			linkSync(this.blobs.path(hash), abs);
		} catch {
			copyFileSync(this.blobs.path(hash), abs);
		}
	}
}

/** `drawings`: the file name of each drawing of the note in the mirror. */
function render(i: Item, ix: Index, lang: Lang, drawings: Map<string, string>): string {
	const out = frontmatter(facts(i, ix));
	if (i.schema && i.type === META_TYPE) {
		const props = i.schema.properties.map(
			(p) =>
				`- ${p.name} (${p.kind})${p.options ? `: ${p.options.map((o) => o.name).join(", ")}` : ""}`,
		);
		return `${out}${i.schema.description}\n\n## Properties\n\n${props.join("\n")}\n`;
	}
	const body = replaceDrawings(blocksAsText(i.body, lang, ix), (b) =>
		drawings.has(b.id) ? `![[${drawings.get(b.id)}]]` : "",
	);
	const kids = ix.childrenOf(i.id).map((id) => {
		const kid = ix.get(id)!;
		const type = ix.typeName(kid.type);
		return `- [[${kid.title}]]${type ? ` (${type})` : ""}`;
	});
	const updates = i.updates.map((u) => `- ${minuteText(u.at)} (${originText(u.by)}): ${u.text}`);
	const line = (text: string) => text.replace(/\s+/g, " ");
	const said = (c: CommentRecord) =>
		c.text
			? `${minuteText(c.at)} (${originText(c.by)}): ${line(c.text)}`
			: `(${translate(lang, "comments.deleted")})`;
	const comments = threadsOf(i).flatMap(({ first, answers, closed }) => [
		`- ${closed ? "✓ " : ""}${first.passage ? `„${line(first.passage.words)}“ ` : ""}${said(first)}`,
		...answers.map((a) => `  - ${said(a)}`),
	]);
	const section = (title: string, text: string) => (text ? `\n## ${title}\n\n${text}\n` : "");
	return (
		`${out}${body.trimEnd()}\n` +
		section(translate(lang, "rules.title"), i.rules.trim() && i.rules.trimEnd()) +
		section(translate(lang, "below.title"), kids.join("\n")) +
		section("Updates", updates.join("\n")) +
		section(translate(lang, "comments.title"), comments.join("\n"))
	);
}

/** What stands above a note's text: its type, place, properties, tags and dates. */
function facts(i: Item, ix: Index): Record<string, unknown> {
	const fm: Record<string, unknown> = { id: i.id };
	if (i.type === META_TYPE && i.schema) fm.kind = "type";
	else fm.type = ix.typeName(i.type);
	if (isInInbox(i, ix)) fm.inbox = true;
	if (i.pinned) fm.pinned = true;
	const parent = ix.get(ix.parentOf(i.id));
	if (parent) fm.part_of = `[[${parent.title}]]`;
	for (const p of ix.schemaOf(i)?.properties ?? []) {
		const v = i.props[p.id];
		if (p.kind === "relation") {
			const ids = ix.relValues(i, p);
			if (ids.length) fm[p.name] = ids.map((x) => `[[${ix.get(x)?.title}]]`);
		} else if (p.kind === "computed") {
			const pr = ix.progressFor(i, p.computed);
			if (p.computed?.fn === "count") fm[p.name] = ix.countDescendants(i.id, p.computed.of);
			else if (pr.total) fm[p.name] = `${pr.done}/${pr.total}`;
		} else if (v !== undefined) fm[p.name] = valueNames(ix, p, v) ?? v;
	}
	for (const [k, v] of Object.entries(i.extra)) fm[k] = v.v;
	if (i.tags.length) fm.tags = i.tags;
	if (i.refs.length) fm.refs = i.refs.map((r) => `[[${ix.get(r)?.title ?? r}]]`);
	fm.created = new Date(i.created).toISOString();
	fm.updated = new Date(i.updated).toISOString();
	return fm;
}

function frontmatter(fields: Record<string, unknown>): string {
	let out = "---\n";
	for (const [k, v] of Object.entries(fields)) {
		if (v === undefined) continue;
		const key = /^[\w-]+$/.test(k) ? k : JSON.stringify(k);
		if (Array.isArray(v)) out += `${key}:\n${v.map((x) => `  - ${yaml(String(x))}`).join("\n")}\n`;
		else out += `${key}: ${yaml(String(v))}\n`;
	}
	return `${out}---\n\n`;
}

function safe(title: string) {
	return (
		(title || "Untitled")
			.replace(/[\\/:*?"<>|#^[\]]/g, "-")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 120)
			.replace(/^[. ]+$/, "-") || "Untitled"
	);
}

function yaml(s: string) {
	return /^[\w ./@()&+,–-]*$/.test(s) && !/^\s|\s$/.test(s) && s !== "" ? s : JSON.stringify(s);
}

function pruneEmpty(start: string, root: string) {
	for (let dir = start; dir.startsWith(root) && dir !== root; dir = dirname(dir)) {
		try {
			if (readdirSync(dir).length) return;
			rmdirSync(dir);
		} catch {
			return;
		}
	}
}
