// Settings › Dictionary: the words dictation writes this way, and learning them from corrections.

import { type DictationWord, readWords } from "@orbis/core/dictation";
import { PlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useOnChange } from "../../hooks";
import { useT } from "../../i18n";
import { cn } from "../../lib/utils";
import type { DictationBridge } from "../../platform";
import { SettingRow, SettingsGroup, SwitchRow } from "../../ui/SettingRows";
import { useDictation } from "./Dictation";

/** There whether dictation is on or not: the words are kept for when it is. */
export function DictionarySettings({ bridge }: { bridge: DictationBridge }) {
	const { t } = useT();
	const [s, set] = useDictation(bridge);
	if (!s) return null;
	return (
		<SettingsGroup title={t("dictation.dictionary")}>
			<SwitchRow
				checked={s.learn}
				hint={t("dictation.learnHint")}
				onChange={(learn) => set({ learn })}
				title={t("dictation.learn")}
			/>
			<SettingRow hint={t("dictation.dictionaryHint")} title={t("dictation.words")}>
				<Dictionary onChange={(words) => set({ words })} words={s.words} />
			</SettingRow>
		</SettingsGroup>
	);
}

/** A spelling as typed: "See Burger, Seeburg" becomes two. */
const splitHeard = (text: string) =>
	text
		.split(",")
		.map((h) => h.trim())
		.filter(Boolean);

/**
 * The dictionary: a field to add a word as it is spelled, then one row per word. What the
 * recognition writes instead stays folded away until it is wanted (or already there). Edited in a
 * draft; a row goes to the desktop app when it is left (or with Enter), an emptied one goes away.
 */
function Dictionary({
	words,
	onChange,
}: {
	words: DictationWord[];
	onChange: (words: DictationWord[]) => void;
}) {
	const { t } = useT();
	const asRows = (list: DictationWord[]) =>
		list.map((w) => ({ word: w.word, heard: w.heard.join(", "), learned: !!w.learned }));
	const [rows, setRows] = useState(() => asRows(words));
	const [adding, setAdding] = useState("");
	/** The row whose "recognized as" field is open. */
	const [open, setOpen] = useState<number | null>(null);
	// what the desktop app keeps replaces the draft when it comes from elsewhere (a learned word,
	// the menu bar), not when it is the row just saved: that would undo what is typed meanwhile
	const key = JSON.stringify(words);
	const saved = useRef(key);
	useOnChange(key, () => {
		if (key !== saved.current) setRows(asRows(words));
		saved.current = key;
	});

	const save = (next = rows) => {
		const kept = next.filter((r) => r.word.trim());
		if (kept.length !== next.length) {
			setRows(kept);
			setOpen(null);
		}
		const list = readWords(
			kept.map((r) => ({ word: r.word, heard: splitHeard(r.heard), learned: r.learned })),
		);
		const json = JSON.stringify(list);
		if (json === saved.current) return;
		saved.current = json;
		onChange(list);
	};
	const add = () => {
		const word = adding.trim();
		if (!word) return;
		setAdding("");
		// a word that is there already stays one row (readWords merges it)
		if (rows.some((r) => r.word.trim().toLowerCase() === word.toLowerCase())) return;
		const next = [...rows, { word, heard: "", learned: false }];
		setRows(next);
		save(next);
	};
	const edit = (i: number, field: "word" | "heard", value: string) =>
		setRows((all) => all.map((r, j) => (j === i ? { ...r, [field]: value, learned: false } : r)));
	const remove = (i: number) => {
		const next = rows.filter((_, j) => j !== i);
		setRows(next);
		setOpen(null);
		save(next);
	};
	const enter = (e: React.KeyboardEvent) => {
		if (e.key === "Enter") (e.target as HTMLInputElement).blur();
	};

	return (
		<div className="space-y-2">
			<div className="flex items-center gap-2">
				<Input
					aria-label={t("dictation.addWord")}
					className="h-8 min-w-0 flex-1"
					onChange={(e) => setAdding(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") add();
					}}
					placeholder={t("dictation.wordPlaceholder")}
					value={adding}
				/>
				<Button disabled={!adding.trim()} onClick={add} variant="outline">
					<PlusIcon size={14} /> {t("dictation.add")}
				</Button>
			</div>
			{rows.map((row, i) => {
				const heard = splitHeard(row.heard);
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: rows have no id; their word is being typed
					<div className="space-y-1" key={i}>
						<div className="group flex items-center gap-2">
							<Input
								aria-label={t("dictation.word")}
								className="h-8 min-w-0 flex-1"
								onBlur={() => save()}
								onChange={(e) => edit(i, "word", e.target.value)}
								onKeyDown={enter}
								value={row.word}
							/>
							{/* a column of its own, so the words line up */}
							<div className="flex w-52 shrink-0 items-center justify-end gap-2 text-xs text-muted-foreground">
								{open !== i && (
									// what it replaces; without any, only under the pointer (or the keyboard's focus)
									<button
										className={cn(
											"min-w-0 truncate hover:text-foreground",
											!heard.length &&
												"opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
										)}
										onClick={() => setOpen(i)}
										type="button"
									>
										{heard.length
											? t("dictation.heardList", { heard: heard.join(", ") })
											: t("dictation.heardAdd")}
									</button>
								)}
								{row.learned && <span className="shrink-0">{t("dictation.learned")}</span>}
							</div>
							<Button
								aria-label={t("dictation.removeWord", { word: row.word })}
								className="w-8 px-0"
								onClick={() => remove(i)}
								variant="ghost"
							>
								<XIcon size={14} />
							</Button>
						</div>
						{open === i && (
							<Input
								aria-label={t("dictation.heard")}
								autoFocus
								className="h-8"
								onBlur={() => {
									setOpen(null);
									save();
								}}
								onChange={(e) => edit(i, "heard", e.target.value)}
								onKeyDown={enter}
								placeholder={t("dictation.heardPlaceholder")}
								value={row.heard}
							/>
						)}
					</div>
				);
			})}
		</div>
	);
}
