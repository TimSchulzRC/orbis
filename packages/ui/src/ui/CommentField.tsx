// The field to write a comment in: Markdown in a few lines, "@" names a member or links a page, "[["
// links a page, as in the text of a page.

import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import type { Passage } from "@orbis/core/model";
import { plainText } from "@orbis/core/search";
import { Send, X } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { usePhone } from "../hooks";
import { useT } from "../i18n";
import { modName } from "../lib/platform";
import { cn } from "../lib/utils";
import { ScopeContext } from "../scope";
import { linkCompletion, mentionCompletion, renderOption } from "./editor/completion";
import { editorSpace } from "./editor/context";
import { links } from "./editor/links";
import { Button, IconButton, Kbd } from "./primitives";

/** What is being written, kept while the panel is closed. */
export interface CommentDraft {
	text: string;
	passage?: Passage;
}

/** Enter breaks the line, ⌘/Strg+Enter posts. One line until it is used. */
export function CommentField({
	entry,
	draft,
	onDraft,
	onPost,
	onCancel,
	label,
	placeholder,
	post,
	autoFocus,
}: {
	/** The entry it is about, which it does not link. */
	entry: string;
	draft: CommentDraft;
	onDraft: (d: CommentDraft) => void;
	onPost: () => void;
	/** Escape in a field that holds nothing. */
	onCancel?: () => void;
	label: string;
	placeholder: string;
	/** What the button says. */
	post: string;
	autoFocus: boolean;
}) {
	const { t, lang } = useT();
	const phone = usePhone();
	const space = useContext(ScopeContext)?.id;
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EditorView | null>(null);
	const [used, setUsed] = useState(autoFocus);
	const now = useRef({ draft, onDraft, onPost, onCancel });
	now.current = { draft, onDraft, onPost, onCancel };
	const setup = useRef({ entry, space, label, placeholder, autoFocus });
	useEffect(() => {
		const { entry, space, label, placeholder, autoFocus } = setup.current;
		const submit = () => {
			if (now.current.draft.text.trim()) now.current.onPost();
			return true;
		};
		const view = new EditorView({
			parent: host.current!,
			state: EditorState.create({
				doc: now.current.draft.text,
				extensions: [
					Prec.highest(keymap.of([{ key: "Mod-Enter", run: submit }])),
					autocompletion({
						override: [linkCompletion(entry), mentionCompletion(entry)],
						icons: false,
						addToOptions: [renderOption],
						maxRenderedOptions: 40,
					}),
					keymap.of([
						{
							key: "Escape",
							run: () => {
								if (now.current.draft.text || !now.current.onCancel) return false;
								now.current.onCancel();
								return true;
							},
						},
						...historyKeymap,
						...defaultKeymap,
					]),
					history(),
					markdown({ base: markdownLanguage }),
					EditorView.lineWrapping,
					links,
					editorSpace.of(space),
					placeholderExt(placeholder),
					EditorView.contentAttributes.of({
						spellcheck: "true",
						autocapitalize: "sentences",
						"aria-label": label,
						"aria-keyshortcuts": "Control+Enter Meta+Enter",
					}),
					EditorView.updateListener.of((u) => {
						if (u.focusChanged && u.view.hasFocus) setUsed(true);
						if (u.docChanged)
							now.current.onDraft({ ...now.current.draft, text: u.state.doc.toString() });
					}),
				],
			}),
		});
		editor.current = view;
		if (autoFocus) view.focus();
		return () => {
			editor.current = null;
			view.destroy();
		};
	}, []);
	// posted: the field is empty again
	useEffect(() => {
		const view = editor.current;
		if (view && view.state.doc.toString() !== draft.text)
			view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: draft.text } });
	}, [draft.text]);
	// a passage chosen in the text: on to writing about it
	useEffect(() => {
		if (draft.passage) editor.current?.focus();
	}, [draft.passage]);
	const open = used || !!draft.text || !!draft.passage;
	return (
		<div className="framed rounded-xl border border-line bg-bg px-3 py-2">
			{draft.passage && (
				<div className="mb-1.5 flex items-start gap-1">
					<Quote className="flex-1" passage={draft.passage} />
					<IconButton
						icon={X}
						iconSize={13}
						label={t("comments.whole")}
						onClick={() => onDraft({ text: draft.text })}
						size="xs"
					/>
				</div>
			)}
			<div
				className={cn(
					"comment-field text-[15px] max-md:text-base",
					open && "max-h-60 min-h-14 overflow-y-auto",
				)}
				ref={host}
			/>
			{open && (
				<div className="mt-2 flex items-center justify-end gap-2">
					<span
						aria-hidden
						className={cn(
							"flex items-center gap-1 text-[11px] text-muted-foreground",
							phone && "hidden",
						)}
					>
						<Kbd>{modName(lang)}</Kbd> <Kbd>Enter</Kbd>
					</span>
					<Button
						className="disabled:border disabled:border-line disabled:bg-transparent disabled:text-muted-foreground disabled:opacity-100"
						disabled={!draft.text.trim()}
						onClick={onPost}
						variant="primary"
					>
						<Send aria-hidden size={14} /> {post}
					</Button>
				</div>
			)}
		</div>
	);
}

/** The words a comment is about. */
export function Quote({ passage, className }: { passage: Passage; className?: string }) {
	return (
		<span
			className={cn(
				"line-clamp-2 min-w-0 border-l-2 border-marker/60 pl-2 text-[13px] text-muted-foreground [overflow-wrap:anywhere]",
				className,
			)}
		>
			{plainText(passage.words)}
		</span>
	);
}
