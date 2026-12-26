import { addDays, dayOf, timeOf, todayISO, withTime } from "@orbis/core/date";
import { fmtDate } from "@orbis/core/i18n";
import type { Item } from "@orbis/core/model";
import { dueOf, dueProp, isDone } from "@orbis/core/traits";
import { X } from "lucide-react";
import { useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { DateField } from "./fields";
import { DueLabel } from "./item-look";
import { Button, MenuItem, Popover } from "./primitives";
import { notify } from "./toasts";

/** The days one mostly moves something to: today, tomorrow and the next Monday. */
function nextDays(today: string) {
	const weekday = new Date(`${today}T00:00:00`).getDay();
	const days = [
		{ label: "time.today", day: today },
		{ label: "due.tomorrow", day: addDays(today, 1) },
		{ label: "due.nextWeek", day: addDays(today, (8 - weekday) % 7 || 7) },
	] as const;
	// on a Sunday the next week starts tomorrow
	return days.filter((d, n) => days.findIndex((x) => x.day === d.day) === n);
}

/** When an entry in a list is due; a click moves it to another day, without opening the entry. */
export function DueDate({ item }: { item: Item }) {
	const { t, lang } = useT();
	const repo = useRepo();
	const schema = repo.index().schemaOf(item);
	const due = dueOf(item, schema);
	const prop = dueProp(schema);
	const done = isDone(item, schema);
	if (!due || !prop) return null;
	const label = <DueLabel done={done} due={due} />;
	if (done || prop.range) return label;
	const value = String(item.props[prop.id]);
	const inWords = (date: string) =>
		fmtDate(lang, date, { weekday: "short", day: "numeric", month: "short" });
	return (
		<Popover
			align="right"
			trigger={(p) => (
				<Button
					variant="plain"
					{...p}
					aria-label={t("due.change", { date: inWords(value) })}
					className="tap-edge -mx-1 shrink-0 rounded px-1 hover:bg-fg/10"
				>
					{label}
				</Button>
			)}
		>
			{(close) => {
				const set = (next: string | null) => {
					close();
					if (next === value) return;
					repo.setProp(item.id, prop.id, next);
					notify.undo(
						next
							? t("due.moved", { title: titleOf(item, t), date: inWords(next) })
							: t("due.removed", { title: titleOf(item, t) }),
						() => repo.setProp(item.id, prop.id, value),
					);
				};
				return (
					<>
						{nextDays(todayISO()).map(({ label, day }) => (
							<MenuItem
								active={day === dayOf(value)}
								key={day}
								onClick={() => set(withTime(day, timeOf(value)))}
							>
								<span className="flex justify-between gap-6">
									{t(label)}
									<span className="text-muted-foreground">{inWords(day)}</span>
								</span>
							</MenuItem>
						))}
						<div className="my-1 border-t border-line" />
						<div className="flex items-center justify-between gap-4 px-2.5 py-1 text-sm">
							{t("due.other")}
							<DateField label={t("due.other")} onChange={(x) => set(x || null)} value={value} />
						</div>
						<MenuItem icon={<X size={13} />} onClick={() => set(null)}>
							{t("due.remove")}
						</MenuItem>
					</>
				);
			}}
		</Popover>
	);
}
