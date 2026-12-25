import type { FileMeta } from "@orbis/core/model";
import { useEffect, useState } from "react";
import { useFiles } from "../hooks";
import { useT } from "../i18n";

/** Formats whose text the server takes out (Office, mails); the rest is shown as it is. */
const EXTRACTED = /\.(docx?|docm|dotx|xlsx?|xlsm|pptx?|potx|od[tsp]|msg|pdf)$/i;
/** Prose in a proportional font; code, lists and tables (columns by tabs) in monospace. */
const PROSE = /\.(docx?|docm|dotx|pptx?|potx|odt|odp|msg|pdf)$/i;

/**
 * The text of a file that is neither image, PDF nor media: a text or code file as it is, an
 * Office file's text, a ZIP's list of entries – as the server read it (the file's `text`), never
 * rendered as HTML.
 */
export function FileText({ file: f, missing }: { file: FileMeta; missing: boolean }) {
	const { t } = useT();
	if (!f.text) {
		const reading = !missing && f.extracted === undefined;
		return (
			<div className="flex h-40 flex-col items-center justify-center gap-1 px-4 text-center text-sm text-muted-foreground">
				<span className="break-all">{f.name}</span>
				<span className="text-[13px] text-faint">
					{t(reading ? "file.reading" : "file.noText")}
				</span>
			</div>
		);
	}
	const extracted = EXTRACTED.test(f.name);
	return (
		<div>
			<div className="border-b border-line px-4 py-2 text-[13px] text-muted-foreground">
				{t(extracted ? "file.extracted" : "file.content")}
			</div>
			<TextBlock hash={f.hash} mono={!PROSE.test(f.name)} text={f.text} />
		</div>
	);
}

/** The facts carry the start of a long text ("…" at the end); the whole one comes from the server. */
function useWholeText(text: string, hash: string): string {
	const files = useFiles();
	const [whole, setWhole] = useState<{ hash: string; text: string }>();
	const cut = text.endsWith("\n…");
	useEffect(() => {
		if (!cut) return;
		let alive = true;
		void files.wholeText(hash).then((w) => alive && w && setWhole({ hash, text: w }));
		return () => {
			alive = false;
		};
	}, [files, hash, cut]);
	return whole?.hash === hash ? whole.text : text;
}

export function TextBlock({
	text: start,
	hash,
	mono,
}: {
	text: string;
	hash: string;
	mono: boolean;
}) {
	const { t } = useT();
	const text = useWholeText(start, hash);
	const cut = text.endsWith("\n…");
	return (
		<>
			<pre
				className={`max-h-[70vh] overflow-auto px-4 py-3 text-[13px] leading-[1.55] whitespace-pre-wrap break-words ${mono ? "font-mono" : "font-sans"}`}
				data-testid="file-text"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take the focus so the keyboard can scroll it
				tabIndex={0}
			>
				{cut ? text.slice(0, -2) : text}
			</pre>
			{cut && (
				<p className="border-t border-line px-4 py-2 text-[13px] text-muted-foreground">
					{t("file.truncated")}
				</p>
			)}
		</>
	);
}
