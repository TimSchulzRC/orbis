// The pages offered to link while writing, after "[[" and after "@", and how entries of the
// editor's completion lists look (those of "/" as well, slash.ts).

import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { EditorSelection } from "@codemirror/state";
import type { Index } from "@orbis/core/graph";
import { type Item, titleKey } from "@orbis/core/model";
import { FilePlus, FileText } from "lucide-react";
import type { ComponentType } from "react";
import { tr } from "../../i18n";
import { repo } from "../../repo";
import { kindHint, linkInner, placeHint } from "../text";
import { el, svgIcon } from "./dom";

export type Option = Completion & {
	icon?: ComponentType<{ size?: number }>;
	hint?: string;
	page?: boolean;
	/** A page's path, on a line below. */
	place?: string;
	/** What to type instead of choosing this entry, at the right edge. */
	typed?: string;
};

export const renderOption = {
	position: 20,
	render(c: Completion): Node | null {
		const { icon, label, hint, page, place, typed }: Option = c;
		if (!icon) return null;
		const text = el(
			"span",
			"cm-slash-text",
			el("span", "cm-slash-name", label),
			hint && el("span", "cm-slash-hint", hint),
		);
		return el(
			"div",
			page ? "cm-slash page" : "cm-slash",
			el("span", "cm-slash-icon", svgIcon(icon, page ? 15 : 18)),
			// the path goes below the name and the type: two entries with one title differ there
			place ? el("span", "cm-slash-lines", text, el("span", "cm-slash-place", place)) : text,
			typed && el("span", "cm-slash-typed", typed),
		);
	},
};

const LINK_HITS = 40;
const MENTION_HITS = 20;
const RECENT_MENTIONS = 12;

/** The pages that match, or the ones changed last while nothing is typed; never the text's own page. */
const pageHits = (query: string, limit: number, recent: number, selfId?: string) =>
	(query.trim()
		? repo.search(query, limit)
		: [...repo.live()].sort((a, b) => b.updated - a.updated).slice(0, recent)
	).filter((hit) => hit.id !== selfId);

const pageOption = (hit: Item, ix: Index): Option => ({
	label: hit.title,
	icon: FileText,
	page: true,
	hint: kindHint(hit, ix),
	place: placeHint(hit, ix),
});

export const linkCompletion =
	(selfId?: string) =>
	(ctx: CompletionContext): CompletionResult | null => {
		const match = ctx.matchBefore(/\[\[[^\]\n]*$/);
		if (!match) return null;
		const query = match.text.slice(2);
		const close = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === "]]" ? "" : "]]";
		const hits = pageHits(query, LINK_HITS, LINK_HITS, selfId);
		const ix = repo.index();
		const options = hits.map(
			(hit): Option => ({
				...pageOption(hit, ix),
				apply: linkInner(hit, ix) + close,
				boost: hit.title.toLowerCase().startsWith(query.toLowerCase()) ? 10 : 0,
			}),
		);
		if (query.trim() && !hits.some((h) => h.title.toLowerCase() === titleKey(query)))
			options.push({
				label: query.trim(),
				icon: FilePlus,
				page: true,
				hint: tr("editor.newLink"),
				apply: query.trim() + close,
				boost: -10,
			});
		return { from: match.from + 2, options, filter: false };
	};

export const mentionCompletion =
	(selfId?: string) =>
	(ctx: CompletionContext): CompletionResult | null => {
		if (ctx.state.readOnly) return null;
		const match = ctx.matchBefore(/(?:^|[\s(])@[^@\n[\]]{0,40}$/);
		if (!match) return null;
		const from = match.from + match.text.indexOf("@");
		const query = ctx.state.sliceDoc(from + 1, ctx.pos);
		if (!query && !ctx.explicit && ctx.state.sliceDoc(from - 1, from).trim()) return null;
		const hits = pageHits(query, MENTION_HITS, RECENT_MENTIONS, selfId).filter((hit) => hit.title);
		// a space after a word that finds nothing: it was no mention
		if (!hits.length && /\s/.test(query)) return null;
		const ix = repo.index();
		const options = hits.map((hit, i): Option => {
			const insert = `[[${linkInner(hit, ix)}]]`;
			return {
				...pageOption(hit, ix),
				boost: -i,
				apply: (view, _c, a, b) =>
					view.dispatch({
						changes: { from: a, to: b, insert },
						selection: EditorSelection.cursor(a + insert.length),
					}),
			};
		});
		return { from, options, filter: false };
	};
