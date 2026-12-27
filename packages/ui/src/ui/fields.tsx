import { dayOf, timeOf, todayISO, withTime } from "@orbis/core/date";
import { dateText, parseDateTime } from "@orbis/core/input";
import { CalendarDays } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { useFocusDraft } from "../hooks";
import { useT } from "../i18n";
import { isCoarse } from "../lib/platform";
import { cn } from "../lib/utils";
import { Button } from "./primitives";

/** Commits on blur or Enter. */
export function InlineText({
	value,
	onCommit,
	placeholder,
	className,
	multiline,
	autoFocus,
	label,
}: {
	value: string;
	onCommit: (v: string) => void;
	placeholder?: string;
	className?: string;
	multiline?: boolean;
	autoFocus?: boolean;
	label?: string;
}) {
	const { draft, setDraft, focused, onKeyDown } = useFocusDraft(value);
	const commit = () => {
		focused.current = false;
		if (draft !== value) onCommit(draft);
	};
	const props = {
		value: draft,
		placeholder,
		autoFocus,
		"aria-label": label ?? placeholder,
		onFocus: () => (focused.current = true),
		onBlur: commit,
		onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
			setDraft(e.target.value),
		className: cn("field w-full bg-transparent placeholder:text-muted-foreground", className),
	};
	if (multiline)
		return (
			<Textarea
				variant="inline"
				{...props}
				className={cn(props.className, "resize-none [field-sizing:content]")}
				rows={Math.max(2, draft.split("\n").length)}
			/>
		);
	return <Input variant="bare" {...props} onKeyDown={onKeyDown} />;
}

/**
 * Commits only complete, plausible dates. Parses in the app language, not the browser's
 * (30.10.2026, 10/30/2026, morgen, Freitag …), the same way as the agent's input. A time is
 * optional (30.10.2026 14:30); another day, picked in the calendar or typed, keeps the time there was,
 * and the same day typed without it removes it.
 */
export function DateField({
	value,
	onChange,
	label,
	autoFocus,
	placeholder = "–",
	tone,
}: {
	value?: string;
	onChange: (v: string) => void;
	label: string;
	/** A colour for the date, e.g. of one that has passed. */
	tone?: string;
	autoFocus?: boolean;
	/** Shown while empty and not being edited. */
	placeholder?: string;
}) {
	const { t, lang } = useT();
	const shown = dateText(lang, value);
	const { draft: text, setDraft: setText, focused, onKeyDown } = useFocusDraft(shown);
	const [bad, setBad] = useState(false);
	const [editing, setEditing] = useState(false);
	const picker = useRef<HTMLInputElement>(null);
	const openPicker = () => {
		const el = picker.current;
		if (!el) return;
		el.value = value ? dayOf(value) : "";
		el.showPicker?.();
	};
	const pick = useEffectEvent((day: string) => {
		if (day) onChange(withTime(day, value ? timeOf(value) : undefined));
	});
	// React's onChange listens to "input", which Chromium also sends for every month paged through
	useEffect(() => {
		const el = picker.current!;
		const picked = () => pick(el.value);
		el.addEventListener("change", picked);
		return () => el.removeEventListener("change", picked);
	}, []);
	const commit = () => {
		focused.current = false;
		setEditing(false);
		const raw = text.trim();
		if (!raw) {
			setBad(false);
			if (value) onChange("");
			return;
		}
		let iso = parseDateTime(raw, todayISO());
		if (!iso) {
			setBad(true);
			setTimeout(() => {
				setBad(false);
				setText(shown);
			}, 1500);
			return;
		}
		setBad(false);
		if (value && !timeOf(iso) && iso !== dayOf(value)) iso = withTime(iso, timeOf(value));
		setText(dateText(lang, iso));
		if (iso !== value) onChange(iso);
	};
	return (
		<span className="field-within group/date -ml-1 inline-flex items-center rounded-md hover:bg-hover">
			<Input
				aria-invalid={bad || undefined}
				aria-label={label}
				autoFocus={autoFocus}
				className={cn(
					text.length > 10 ? "w-[9.2rem]" : "w-[6.6rem]",
					"bg-transparent px-1 py-0.5 tabular-nums placeholder:text-muted-foreground",
					tone,
					bad && "text-danger",
				)}
				onBlur={commit}
				onChange={(e) => setText(e.target.value)}
				// typing a date on a touch screen is awkward, so an empty one opens the picker
				onClick={() => !value && isCoarse() && openPicker()}
				onFocus={() => {
					focused.current = true;
					setEditing(true);
				}}
				onKeyDown={onKeyDown}
				placeholder={editing ? t("date.placeholder") : placeholder}
				value={text}
				variant="bare"
			/>
			<Button
				aria-label={t("date.calendar")}
				className="tap relative rounded p-0.5 text-muted-foreground opacity-60 hover:text-fg focus-visible:opacity-100 group-hover/date:opacity-100"
				onClick={openPicker}
				type="button"
				variant="plain"
			>
				<CalendarDays size={13} />
				<Input
					aria-hidden
					className="pointer-events-none absolute inset-0 opacity-0"
					ref={picker}
					tabIndex={-1}
					type="date"
					variant="bare"
				/>
			</Button>
		</span>
	);
}
