// Formatting toolbar above selected text.
import { EditorSelection, Facet, Prec } from "@codemirror/state";
import { type EditorView, keymap, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { titleKey } from "@orbis/core/model";
import {
	Bold,
	ChevronDown,
	Code,
	FileText,
	Globe,
	Italic,
	Link2,
	MessageCircle,
	Scissors,
	Strikethrough,
} from "lucide-react";
import { getLang, tr } from "../../i18n";
import { shortcut } from "../../lib/platform";
import { repo } from "../../repo";
import { extractAs } from "../extract";
import { ICON, NOTE_ICON } from "../icons";
import { pal } from "../item-look";
import { kindHint, placeHint, webHref } from "../text";
import { KINDS, kindName, kindOfRange, markActive, setKindRange, toggleMark } from "./blocks";
import { el, iconButton, svgIcon } from "./dom";
import { type MenuEntry, menuRow, showMenu } from "./menu";
import { commentSelection, onTopic } from "./passages";

const EXTRACT_MENU_ROWS = 10;
const LINK_HITS = 6;
/** The bar keeps this many px away from the window's edges and from the selection. */
const GAP = 8;

const key = (k: string) => ` (${shortcut(k, getLang())})`;

/** Set for the page's own text, where the toolbar offers to extract the selection. */
export const toolbarExtract = Facet.define<boolean, boolean>({ combine: (v) => v.some(Boolean) });

const isURL = (s: string) => /^(https?:\/\/|mailto:|www\.)\S+$/i.test(s.trim());

/** Writes [[Page]] when the text equals the page title. */
function link(
	view: EditorView,
	target: { page?: string; url?: string },
	text = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
) {
	const { from, to } = view.state.selection.main;
	const insert = target.page ? pageLink(target.page, text) : `[${text}](${webHref(target.url!)})`;
	view.dispatch({
		changes: { from, to, insert },
		selection: EditorSelection.cursor(from + insert.length),
	});
	view.focus();
}

/** `page` is a title or, for a page its title can't name exactly, its id. */
function pageLink(page: string, text: string) {
	if (titleKey(text) === page.toLowerCase() && !repo.get(page)) return `[[${page}]]`;
	return `[[${page}|${text.replace(/[|\]\n]/g, "").trim()}]]`; // a | or ] would end the link
}

const MARKS = [
	{ icon: Bold, name: "bold", keys: "B", chars: "**" },
	{ icon: Italic, name: "italic", keys: "I", chars: "*" },
	{ icon: Strikethrough, name: "strike", keys: "⇧S", chars: "~~" },
	{ icon: Code, name: "code", keys: "E", chars: "`" },
];

class Toolbar {
	kindBtn = el("button", "cm-tb kind");
	linkBtn = iconButton(Link2, tr("editor.fmt.link") + key("K"), "cm-tb wide");
	linkSep = el("span", "cm-tb-sep");
	extractBtn = iconButton(Scissors, tr("editor.fmt.extract"), "cm-tb wide extract");
	extractSep = el("span", "cm-tb-sep");
	commentBtn = iconButton(MessageCircle, tr("comments.selection"), "cm-tb");
	marks = MARKS.map(({ icon, name, keys, chars }) => {
		const button = iconButton(icon, tr(`editor.fmt.${name}`) + key(keys), "cm-tb");
		button.setAttribute("aria-pressed", "false");
		button.addEventListener("click", () => toggleMark(this.view, chars));
		return { button, chars };
	});
	input = el("input", "framed");
	results = el("div", "cm-toolbar-results");
	dom = el(
		"div",
		"cm-toolbar",
		el(
			"div",
			"cm-toolbar-bar",
			this.kindBtn,
			el("span", "cm-tb-sep"),
			this.linkBtn,
			this.linkSep,
			...this.marks.map((m) => m.button),
			this.commentBtn,
			this.extractSep,
			this.extractBtn,
		),
		el("div", "cm-toolbar-link", this.input, this.results),
	);
	pointerDown = false;
	/** Keeps the bar shown while a menu below it has the focus. */
	menuOpen = false;
	linking = false;
	picked = 0;
	/** Set while relinking; the selection is then the whole link. */
	relinkText: string | null = null;
	constructor(readonly view: EditorView) {
		this.dom.addEventListener("mousedown", (e) => {
			if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
		});
		this.kindBtn.type = "button";
		this.kindBtn.addEventListener("click", () => this.openKinds());
		this.linkBtn.append(el("span", "", tr("editor.fmt.linkShort")));
		this.linkBtn.addEventListener("click", () => this.openLink());
		this.commentBtn.hidden = !view.state.facet(onTopic).length;
		this.commentBtn.addEventListener("click", () => commentSelection(view));
		this.extractBtn.append(el("span", "", tr("editor.fmt.extract")), svgIcon(ChevronDown, 14));
		this.extractBtn.addEventListener("click", () => this.openExtract());
		this.input.placeholder = tr("editor.fmt.linkPlaceholder");
		this.input.setAttribute("aria-label", tr("editor.fmt.link"));
		this.input.addEventListener("input", () => this.search());
		this.input.addEventListener("keydown", (e) => this.key(e));
		this.input.addEventListener("blur", () =>
			setTimeout(
				() => this.linking && !this.dom.contains(document.activeElement) && this.closeLink(false),
				0,
			),
		);
		view.dom.append(this.dom);
		view.contentDOM.addEventListener("mousedown", this.down);
		window.addEventListener("mouseup", this.up);
		this.place();
	}
	down = () => {
		this.pointerDown = true;
		this.place();
	};
	up = () => {
		if (!this.pointerDown) return;
		this.pointerDown = false;
		setTimeout(() => this.place());
	};
	get wanted() {
		const sel = this.view.state.selection.main;
		const textSelected =
			!sel.empty &&
			this.view.hasFocus &&
			!this.pointerDown &&
			!!this.view.state.sliceDoc(sel.from, sel.to).trim();
		return !this.view.state.readOnly && (this.linking || this.menuOpen || textSelected);
	}
	place() {
		if (!this.wanted) {
			this.dom.classList.remove("shown");
			return;
		}
		const { view } = this;
		const sel = view.state.selection.main;
		const kind = kindOfRange(view.state, sel.from, sel.to);
		this.kindBtn.replaceChildren(
			el("span", "", kind ? kindName(kind) : tr("editor.block.mixed")),
			svgIcon(ChevronDown, 14),
		);
		// a link is inline: one block only
		const multi = view.state.doc.lineAt(sel.from).number !== view.state.doc.lineAt(sel.to).number;
		this.linkBtn.hidden = this.linkSep.hidden = multi;
		for (const { button, chars } of this.marks)
			button.setAttribute("aria-pressed", String(markActive(view.state, chars)));
		this.extractBtn.hidden = this.extractSep.hidden = !view.state.facet(toolbarExtract);
		view.requestMeasure({
			read: () => {
				// read the selection at measure time, a change may land first (extracting shortens the text)
				const sel = view.state.selection.main;
				const start = view.coordsAtPos(sel.from, 1);
				const end = view.coordsAtPos(sel.to, -1);
				return { start, end, dom: view.dom.getBoundingClientRect() };
			},
			write: ({ start, end, dom }) => {
				if (!start || !end) return;
				this.dom.classList.add("shown");
				const width = this.dom.offsetWidth;
				// centred over a one-line selection, else at its start
				const preferred =
					start.top === end.top ? (start.left + end.right) / 2 - width / 2 : start.left;
				const left = Math.max(
					-dom.left + GAP,
					Math.min(preferred - dom.left, innerWidth - dom.left - width - GAP),
				);
				this.dom.style.left = `${left}px`;
				this.dom.style.top = `${start.top - dom.top - this.dom.offsetHeight - GAP}px`;
			},
		});
	}
	openKinds() {
		const { view } = this;
		const { from, to } = view.state.selection.main;
		const current = kindOfRange(view.state, from, to);
		const entries = KINDS.map((k) => ({
			label: kindName(k.kind),
			icon: k.icon,
			active: k.kind === current,
			run: () => setKindRange(view, from, to, k.kind),
		}));
		this.openMenu(this.kindBtn, tr("editor.turnInto"), entries);
	}
	openExtract() {
		const { view } = this;
		const types = repo.index().typesInOrder();
		const entries = [
			{ label: tr("kind.note"), icon: NOTE_ICON, run: () => extractAs(view, null) },
			...types.map((t) => ({
				label: t.schema.name,
				icon: ICON[t.schema.icon] ?? ICON.circle,
				color: pal(t.schema.color),
				run: () => extractAs(view, t.id),
			})),
		];
		this.openMenu(this.extractBtn, tr("editor.extractAs"), entries, EXTRACT_MENU_ROWS);
	}
	openMenu(btn: HTMLElement, title: string, entries: MenuEntry[], maxRows?: number) {
		const { view } = this;
		this.menuOpen = true;
		const onClose = () => {
			this.menuOpen = false;
			// closed by Escape: refocus the text so the selection and the bar stay
			if (!document.activeElement || document.activeElement === document.body) view.focus();
			this.place();
		};
		showMenu(
			{ left: btn.getBoundingClientRect().left, top: this.dom.getBoundingClientRect().bottom + 4 },
			[{ title, entries }],
			onClose,
			maxRows,
		).focusFirst();
	}
	/** With `relink`, picks a new target for the selected link. */
	openLink(relink?: { text: string; target: string }) {
		if (this.view.state.selection.main.empty) return;
		this.linking = true;
		this.relinkText = relink?.text ?? null;
		this.dom.classList.add("linking");
		this.input.value = relink?.target ?? "";
		this.search();
		// now, not with its place in the next frame: a hidden field takes no focus, and what one types
		// would replace the selected text
		this.dom.classList.add("shown");
		this.place();
		setTimeout(() => {
			this.input.focus();
			this.input.select();
		});
	}
	choose(target: { page?: string; url?: string }) {
		const text = this.relinkText ?? undefined;
		this.closeLink(false);
		link(this.view, target, text);
	}
	closeLink(refocus = true) {
		this.linking = false;
		this.relinkText = null;
		this.dom.classList.remove("linking");
		if (refocus) this.view.focus();
		this.place();
	}
	search() {
		const query = this.input.value;
		const sel = this.view.state.selection.main;
		const text = this.relinkText ?? this.view.state.sliceDoc(sel.from, sel.to);
		const ix = repo.index();
		const hits = repo.search(query.trim() ? query : text, LINK_HITS).filter((hit) => hit.title);
		const isWeb = isURL(query);
		this.picked = 0;
		this.results.replaceChildren();
		const add = (row: Parameters<typeof menuRow>[0], target: { page?: string; url?: string }) => {
			const button = menuRow(row, 15);
			button.classList.toggle("active", !this.results.childElementCount);
			button.addEventListener("click", () => this.choose(target));
			this.results.append(button);
		};
		if (isWeb)
			add(
				{ icon: Globe, label: query.trim(), hint: tr("editor.fmt.linkWeb") },
				{ url: query.trim() },
			);
		for (const hit of hits)
			add(
				{ icon: FileText, label: hit.title, hint: kindHint(hit, ix), place: placeHint(hit, ix) },
				{ page: ix.linkTarget(hit) },
			);
		if (!isWeb && !hits.length)
			this.results.append(el("div", "cm-toolbar-empty", tr("editor.fmt.linkNone")));
	}
	key(e: KeyboardEvent) {
		const rows = [...this.results.querySelectorAll<HTMLButtonElement>("button")];
		if (e.key === "Escape") {
			e.preventDefault();
			this.closeLink();
		} else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			if (!rows.length) return;
			this.picked = (this.picked + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
			for (const [i, row] of rows.entries()) row.classList.toggle("active", i === this.picked);
		} else if (e.key === "Enter") {
			e.preventDefault();
			rows[this.picked]?.click();
		}
	}
	update(u: ViewUpdate) {
		if (u.selectionSet || u.focusChanged || u.docChanged || u.geometryChanged) {
			if (this.linking && u.selectionSet && u.view.hasFocus) this.closeLink(false);
			this.place();
		}
	}
	destroy() {
		this.view.contentDOM.removeEventListener("mousedown", this.down);
		window.removeEventListener("mouseup", this.up);
		this.dom.remove();
	}
}

export const formatToolbar = ViewPlugin.fromClass(Toolbar);

/** Without a selection ⌘K stays the search. */
function linkKey(view: EditorView) {
	if (view.state.readOnly || view.state.selection.main.empty) return false;
	view.plugin(formatToolbar)?.openLink();
	return true;
}

export const formatKeymap = Prec.high(
	keymap.of([
		{ key: "Mod-b", run: (v) => toggleMark(v, "**") },
		{ key: "Mod-i", run: (v) => toggleMark(v, "*") },
		{ key: "Mod-Shift-s", run: (v) => toggleMark(v, "~~") },
		{ key: "Mod-e", run: (v) => toggleMark(v, "`") },
		{ key: "Mod-k", run: linkKey },
	]),
);
