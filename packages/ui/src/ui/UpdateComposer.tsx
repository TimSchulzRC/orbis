import type { Item } from "@orbis/core/model";
import { statusProp } from "@orbis/core/traits";
import { Send } from "lucide-react";
import { useId, useRef, useState } from "react";
import { NativeSelect } from "../components/ui/native-select";
import { Textarea } from "../components/ui/textarea";
import { useIndex, usePhone } from "../hooks";
import { useT } from "../i18n";
import { modName } from "../lib/platform";
import { cn } from "../lib/utils";
import { repo } from "../repo";
import { Button, Kbd } from "./primitives";

/** What is being written, kept while the panel is closed so a click beside it loses nothing. */
export type Draft = { text: string; status: string };

export const NO_DRAFT: Draft = { text: "", status: "" };

/**
 * Write an update, optionally changing the page's status with it. Enter breaks the line, ⌘/Strg+Enter
 * posts. One line until it is used, so reading the updates below has the room.
 */
export function UpdateComposer({
	item,
	draft,
	onDraft,
	autoFocus,
	onPosted,
}: {
	item: Item;
	draft: Draft;
	onDraft: (d: Draft) => void;
	autoFocus: boolean;
	onPosted: () => void;
}) {
	const { t, lang } = useT();
	const ix = useIndex();
	const statusProperty = statusProp(ix.schemaOf(item));
	const choices =
		statusProperty?.options?.filter((o) => o.id !== item.props[statusProperty.id]) ?? [];
	const box = useRef<HTMLTextAreaElement>(null);
	const hintId = useId();
	const phone = usePhone();
	// opens up once used and stays so while the panel is open: folding on blur would move what is
	// below it under the pointer, between press and release
	const [used, setUsed] = useState(autoFocus);
	const expanded = used || !!draft.text;
	const submit = () => {
		if (!draft.text.trim()) return;
		// the status chosen earlier may be the page's status by now
		const status = statusProperty && choices.some((o) => o.id === draft.status) ? draft.status : "";
		repo.addUpdate(
			item.id,
			draft.text.trim(),
			status ? { prop: statusProperty!.id, option: status } : undefined,
		);
		onDraft(NO_DRAFT);
		onPosted();
		box.current?.focus();
	};
	return (
		<div className="framed rounded-xl border border-line bg-bg px-3 py-2">
			<Textarea
				aria-describedby={phone ? undefined : hintId}
				aria-keyshortcuts="Control+Enter Meta+Enter"
				aria-label={t("updates.writeOn", { title: item.title || t("untitled") })}
				autoFocus={autoFocus}
				className={cn(
					"w-full resize-none bg-transparent py-0.5 text-[15px] leading-6 max-md:text-base placeholder:text-muted-foreground",
					expanded ? "max-h-60 min-h-[78px]" : "h-7 overflow-hidden whitespace-nowrap",
				)}
				onChange={(e) => onDraft({ ...draft, text: e.target.value })}
				// the status and the button only show once used, so the text is what gets focus first
				onFocus={() => setUsed(true)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
						e.preventDefault();
						submit();
					}
				}}
				placeholder={t(expanded ? "updates.placeholder" : "updates.placeholderShort")}
				ref={box}
				rows={expanded ? 3 : 1}
				value={draft.text}
				variant="inline"
			/>
			{!phone && (
				<span className="sr-only" id={hintId}>
					{t("updates.postHint", { key: modName(lang) })}
				</span>
			)}
			{expanded && (
				<div className="mt-2 flex flex-wrap items-center gap-2">
					{statusProperty && (
						<NativeSelect
							aria-label={t("updates.status")}
							className="h-8 rounded-lg border-line bg-surface py-1 pl-2.5 pr-8 text-xs text-muted-foreground"
							onChange={(e) => onDraft({ ...draft, status: e.target.value })}
							value={draft.status}
						>
							<option value="">{t("updates.keepStatus")}</option>
							{choices.map((o) => (
								<option key={o.id} value={o.id}>
									→ {o.name}
								</option>
							))}
						</NativeSelect>
					)}
					<span
						aria-hidden
						className="ml-auto flex items-center gap-1 text-[11px] text-muted-foreground max-md:hidden"
					>
						<Kbd>{modName(lang)}</Kbd> <Kbd>Enter</Kbd>
					</span>
					<Button
						className="max-md:ml-auto disabled:border disabled:border-line disabled:bg-transparent disabled:text-muted-foreground disabled:opacity-100"
						disabled={!draft.text.trim()}
						onClick={submit}
						variant="primary"
					>
						<Send aria-hidden size={14} /> {t("updates.post")}
					</Button>
				</div>
			)}
		</div>
	);
}
