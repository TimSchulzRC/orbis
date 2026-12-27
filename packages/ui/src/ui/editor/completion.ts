// What is offered while writing: pages to link after "[[", members to name and pages after "@". And how
// entries of the editor's completion lists look (those of "/" as well, slash.ts).

import {
	autocompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult,
	type CompletionSource,
	closeCompletion,
	completionStatus,
} from "@codemirror/autocomplete";
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { Index } from "@orbis/core/graph";
import { mentionOf } from "@orbis/core/mentions";
import { type Item, titleKey } from "@orbis/core/model";
import type { Person } from "@orbis/core/origin";
import { foldUmlauts } from "@orbis/core/text";
import { FilePlus, FileText } from "lucide-react";
import type { ComponentType } from "react";
import { tr } from "../../i18n";
import { repo } from "../../repo";
import { pal } from "../item-look";
import { initials, personColor } from "../PersonAvatar";
import { kindHint, linkInner, placeHint } from "../text";
import { repoOf } from "./context";
import { el, svgIcon } from "./dom";
import { onEscape } from "./keys";

export type Option = Completion & {
	icon?: ComponentType<{ size?: number }>;
	hint?: string;
	page?: boolean;
	/** A page's path, on a line below. */
	place?: string;
	person?: Person;
};

const renderOption = {
	position: 20,
	render(c: Completion): Node | null {
		const { icon, label, hint, page, place, person }: Option = c;
		if (person) return personRow(person);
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
		);
	},
};

function personRow(person: Person): Node {
	const mark = el("span", "cm-avatar", initials(person.name));
	mark.ariaHidden = "true";
	mark.style.setProperty("--person", pal(personColor(person.id)));
	return el(
		"div",
		"cm-slash page",
		el("span", "cm-slash-icon", mark),
		el("span", "cm-slash-text", el("span", "cm-slash-name", person.name)),
	);
}

/** The list below the cursor, with what the sources find. */
export const offer = (sources: CompletionSource[]) => [
	autocompletion({
		override: sources,
		icons: false,
		addToOptions: [renderOption],
		maxRenderedOptions: 40,
		// until it has caught up with the typing the list takes no Enter, which then breaks the line:
		// "@noa" would stay plain text and nobody be told
		activateOnTypingDelay: 20,
	}),
	onEscape((view) => completionStatus(view.state) === "active" && closeCompletion(view)),
];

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

/** The other members with a name that starts like this. */
function membersNamed(query: string, ix: Index): Person[] {
	const q = foldUmlauts(query.trim());
	return ix.members().filter((p) => p.id !== ix.me && ` ${foldUmlauts(p.name)}`.includes(` ${q}`));
}

/** `told`: a member was named, in the text of `view`. */
export const mentionCompletion =
	(selfId?: string, told?: (view: EditorView, person: string) => void) =>
	(ctx: CompletionContext): CompletionResult | null => {
		if (ctx.state.readOnly) return null;
		const match = ctx.matchBefore(/(?:^|[\s(])@[^@\n[\]]{0,40}$/);
		if (!match) return null;
		const from = match.from + match.text.indexOf("@");
		const query = ctx.state.sliceDoc(from + 1, ctx.pos);
		if (!query && !ctx.explicit && ctx.state.sliceDoc(from - 1, from).trim()) return null;
		const people = membersNamed(query, repoOf(ctx.state).index());
		const hits = pageHits(query, MENTION_HITS, RECENT_MENTIONS, selfId).filter((hit) => hit.title);
		// a space after a word that finds nothing: it was no mention
		if (!people.length && !hits.length && /\s/.test(query)) return null;
		const ix = repo.index();
		const insert = (view: EditorView, text: string, from: number, to: number) =>
			view.dispatch({
				changes: { from, to, insert: text },
				selection: EditorSelection.cursor(from + text.length),
			});
		const options = [
			...people.map(
				(person): Option => ({
					label: person.name,
					person,
					apply: (view, _c, a, b) => {
						insert(view, mentionOf(person), a, b);
						told?.(view, person.id);
					},
				}),
			),
			...hits.map(
				(hit): Option => ({
					...pageOption(hit, ix),
					apply: (view, _c, a, b) => insert(view, `[[${linkInner(hit, ix)}]]`, a, b),
				}),
			),
		].map((option, i) => ({ ...option, boost: -i }));
		return { from, options, filter: false };
	};
