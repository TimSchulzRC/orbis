// Links hide their [[ ]] or [ ](…) wherever the cursor is and act as one piece of text.
// Embedded files (![[…]]) show only below their line.
import { syntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState, type Range } from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
	WidgetType,
} from "@codemirror/view";
import { wikiLinkRe } from "@orbis/core/links";
import { PERSON } from "@orbis/core/mentions";
import { ExternalLink, Link2, Pencil, Unlink } from "lucide-react";
import { navigate, openItem } from "../../hooks";
import { tr } from "../../i18n";
import { repo } from "../../repo";
import { webHref } from "../text";
import { repoOf } from "./context";
import { el } from "./dom";
import { refreshEmbeds } from "./embeds";
import { askText, showMenu } from "./menu";
import { formatToolbar } from "./toolbar";

interface Link {
	from: number;
	to: number;
	/** As written: a web link's text can run over several lines. */
	text: string;
	/** A page title, optionally with "#Section", or a web address. */
	target: string;
	web: boolean;
	/** The account id of a member it names. */
	person?: string;
	/** Embedded files show below the line, nothing of them in the line. */
	embed?: boolean;
}

function linksIn(state: EditorState, from: number, to: number): Link[] {
	const out: Link[] = [];
	for (let pos = from; pos <= to; ) {
		const line = state.doc.lineAt(pos);
		if (line.text.includes("[[")) {
			for (const match of line.text.matchAll(wikiLinkRe())) {
				const start = line.from + match.index!;
				const all = match[0];
				const open = `${match[1]}[[`;
				const title = match[2]!;
				const rest = (match[3] ?? "") + (match[4] ?? "");
				const bar = rest.indexOf("|");
				const target = title + (bar >= 0 ? rest.slice(0, bar) : rest);
				const id = open === "![[" ? repo.resolveTitle(title.trim()) : undefined;
				// [[id]] without a text reads as the page's title
				const text = bar >= 0 ? rest.slice(bar + 1) : (repo.get(title.trim())?.title ?? target);
				out.push({
					from: start,
					to: start + all.length,
					text,
					target,
					web: false,
					embed: !!(id && repo.get(id)?.file),
				});
			}
		}
		pos = line.to + 1;
	}
	syntaxTree(state).iterate({
		from,
		to,
		enter: (n) => {
			if (n.name !== "Link") return;
			const marks = n.node.getChildren("LinkMark");
			const url = n.node.getChild("URL");
			if (marks.length < 2 || !url) return false;
			const target = state.sliceDoc(url.from, url.to);
			out.push({
				from: n.from,
				to: n.to,
				text: state.sliceDoc(marks[0]!.to, marks[1]!.from),
				target,
				web: true,
				person: target.startsWith(PERSON) ? target.slice(PERSON.length) : undefined,
			});
			return false;
		},
	});
	// a wikilink's inner [Page] can be a Markdown link too: the wikilink wins
	return out
		.filter((l) => !l.web || !out.some((o) => !o.web && o.from <= l.from && o.to >= l.to))
		.sort((a, b) => a.from - b.from);
}

function linkAt(state: EditorState, pos: number) {
	const line = state.doc.lineAt(pos);
	const all = linksIn(state, line.from, line.to);
	return all.find((l) => l.from === pos) ?? all.find((l) => l.from <= pos && l.to >= pos);
}

const pageTitle = (target: string) => target.split("#")[0]!.trim();

/** What starts a further line of a link's text: its indentation, and the marks of a quote around it. */
const LINE_START = /^[ \t>]*/;
/** The text for a field of one line. */
const oneLine = (text: string) =>
	text
		.split("\n")
		.map((line, i) => (i ? line.replace(LINE_START, "") : line).trim())
		.join(" ");

function openLink(link: Link) {
	if (link.web) return void window.open(webHref(link.target), "_blank", "noopener");
	const title = pageTitle(link.target);
	const id = repo.resolveTitle(title);
	if (id) openItem(id);
	else navigate(`/create?title=${encodeURIComponent(title)}`);
}

function markdownWithText(link: Link, text: string) {
	if (link.web) return `[${text.replace(/[[\]\n]/g, "")}](${link.target})`;
	const clean = text.replace(/[|\]\n]/g, "").trim();
	return !clean || clean === link.target ? `[[${link.target}]]` : `[[${link.target}|${clean}]]`;
}

function linkMenu(view: EditorView, el: HTMLElement, at: { left: number; top: number }) {
	const link = linkAt(view.state, view.posAtDOM(el));
	if (!link) return;
	const below = () => {
		const rect = el.getBoundingClientRect();
		return { left: rect.left, top: rect.bottom + 6 };
	};
	const readOnly = view.state.readOnly;
	showMenu(at, [
		{ entries: [{ label: tr("editor.link.open"), icon: ExternalLink, run: () => openLink(link) }] },
		...(readOnly
			? []
			: [
					{
						entries: [
							{
								label: tr("editor.link.editText"),
								icon: Pencil,
								run: async () => {
									const text = await askText(below(), oneLine(link.text), tr("editor.link.text"));
									const now = linkAt(view.state, link.from);
									if (text !== null && now?.from === link.from && now.to === link.to)
										view.dispatch({
											changes: {
												from: link.from,
												to: link.to,
												insert: markdownWithText(link, text),
											},
										});
									view.focus();
								},
							},
							{
								label: tr("editor.link.editTarget"),
								icon: Link2,
								run: () => {
									view.dispatch({ selection: EditorSelection.range(link.from, link.to) });
									view.focus();
									const page = link.web ? undefined : pageTitle(link.target);
									view.plugin(formatToolbar)?.openLink({
										text: oneLine(link.text),
										target: page === undefined ? link.target : (repo.get(page)?.title ?? page),
									});
								},
							},
							{
								label: tr("editor.link.remove"),
								icon: Unlink,
								run: () => {
									view.dispatch({
										changes: { from: link.from, to: link.to, insert: link.text },
										selection: EditorSelection.cursor(link.from + link.text.length),
									});
									view.focus();
								},
							},
						],
					},
				]),
	]).focusFirst();
}

class LinkWidget extends WidgetType {
	constructor(
		readonly text: string,
		readonly target: string,
		readonly web: boolean,
		readonly exists: boolean,
	) {
		super();
	}
	override eq(o: LinkWidget) {
		return (
			o.text === this.text &&
			o.target === this.target &&
			o.web === this.web &&
			o.exists === this.exists
		);
	}
	toDOM(view: EditorView) {
		const kind = this.web ? "cm-mdlink" : `cm-wikilink${this.exists ? "" : " missing"}`;
		const span = el("span", kind, this.text);
		span.title = this.target;
		span.setAttribute("role", "link");
		span.addEventListener("mousedown", (e) => e.button === 0 && e.preventDefault());
		span.addEventListener("click", (e) => {
			e.preventDefault();
			const link = linkAt(view.state, view.posAtDOM(span));
			if (link) openLink(link);
		});
		span.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			linkMenu(view, span, { left: e.clientX, top: e.clientY + 4 });
		});
		return span;
	}
	override ignoreEvent() {
		return true;
	}
}

class MentionWidget extends WidgetType {
	constructor(readonly text: string) {
		super();
	}
	override eq(o: MentionWidget) {
		return o.text === this.text;
	}
	toDOM() {
		return el("span", "mention", this.text);
	}
}

/** The pieces a link is drawn in, one for each of its lines: a decoration must not span a line break. */
function piecesOf({ doc }: EditorState, link: Link): { from: number; to: number; text: string }[] {
	const first = doc.lineAt(link.from);
	const label = link.text.trim() ? "" : link.target;
	if (link.to <= first.to) return [{ from: link.from, to: link.to, text: label || link.text }];
	const textEnd = link.from + 1 + link.text.length; // behind the "["
	const textOf = (from: number, to: number) => doc.sliceString(from, Math.min(to, textEnd));
	const pieces = [
		{ from: link.from, to: first.to, text: label || textOf(link.from + 1, first.to) },
	];
	for (let n = first.number + 1; pieces.at(-1)!.to < link.to; n++) {
		const line = doc.line(n);
		const start = LINE_START.exec(line.text)![0];
		const textFrom = line.from + start.length;
		const to = Math.min(line.to, link.to);
		// the marks of a quote hide with the piece, an indentation stays in front of it
		pieces.push({
			from: start.includes(">") ? line.from : textFrom,
			to,
			text: textOf(textFrom, to),
		});
	}
	return pieces;
}

function build(view: EditorView): DecorationSet {
	const deco: Range<Decoration>[] = [];
	for (const { from, to } of view.visibleRanges)
		for (const link of linksIn(view.state, from, to)) {
			if (link.embed) {
				deco.push(Decoration.replace({}).range(link.from, link.to));
				continue;
			}
			const pieces = piecesOf(view.state, link);
			if (link.person) {
				const [known] = repoOf(view.state).index().peopleIn([link.person]);
				const name = new MentionWidget(known ? `@${known.name}` : link.text);
				for (const { from, to } of pieces) {
					const widget = from === link.from ? name : undefined;
					deco.push(Decoration.replace({ widget }).range(from, to));
				}
				continue;
			}
			const exists = link.web || !!repo.resolveTitle(pageTitle(link.target));
			for (const { from, to, text } of pieces) {
				const widget = text ? new LinkWidget(text, link.target, link.web, exists) : undefined;
				deco.push(Decoration.replace({ widget }).range(from, to));
			}
		}
	return Decoration.set(deco, true);
}

export const links = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		constructor(view: EditorView) {
			this.decorations = build(view);
		}
		update(u: ViewUpdate) {
			if (
				u.docChanged ||
				u.viewportChanged ||
				syntaxTree(u.startState) !== syntaxTree(u.state) ||
				u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshEmbeds)))
			)
				this.decorations = build(u.view);
		}
	},
	{
		decorations: (v) => v.decorations,
		provide: (p) =>
			EditorView.atomicRanges.of((view) => view.plugin(p)?.decorations ?? Decoration.none),
	},
);
