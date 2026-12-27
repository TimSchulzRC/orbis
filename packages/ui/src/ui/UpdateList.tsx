// A page's updates by day, and what one says of itself: who wrote it, where, and the status it set.

import { addDays, dateOf, todayISO } from "@orbis/core/date";
import type { Index } from "@orbis/core/graph";
import { fmtDate, fmtTime, type T } from "@orbis/core/i18n";
import type { Item } from "@orbis/core/model";
import { originText } from "@orbis/core/origin";
import { authorOf } from "@orbis/core/people";
import { statusProp } from "@orbis/core/traits";
import { byAgent, type FeedEntry } from "@orbis/core/updates";
import { Bot, Trash2 } from "lucide-react";
import { useId } from "react";
import { itemHref, useIndex } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { agentLabel } from "./actor";
import { ItemIcon, statusColor } from "./item-look";
import { IconButton, REVEAL } from "./primitives";

/** Meta parts in a row, "·" between them, never at the start of a wrapped line. */
export const META =
	"flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground [&>*+*]:before:mr-1.5 [&>*+*]:before:content-['·']";

/** Who wrote an update or a comment: "Du", somebody's name, an import, or an agent and for whom. */
export function authorLabel(by: string, t: T, ix: Index): string {
	if (by.startsWith("import:")) return t("updates.import");
	const { person, agent } = authorOf(ix, by);
	const mine = by === "you" || person?.id === ix.me;
	if (by === "you" || (person && agent === undefined))
		return mine ? t("updates.you") : person!.name;
	const name = agentLabel(agent ?? by, t);
	return person && !mine ? t("activity.agentFor", { agent: name, name: person.name }) : name;
}

/** The status an update set, in the type of the page it was written on. */
export function useStatusOption() {
	const ix = useIndex();
	return ({ u, from }: FeedEntry) =>
		u.status ? statusProp(ix.schemaOf(from))?.options?.find((o) => o.id === u.status) : undefined;
}

/** Where an update was written (when not on this page) and the status it set. `onLeave`: the page is a link. */
export function Origin({
	e,
	item,
	onLeave,
	className,
}: {
	e: FeedEntry;
	item: Item;
	onLeave?: () => void;
	className?: string;
}) {
	const { t } = useT();
	const status = useStatusOption()(e);
	const other = e.from.id !== item.id;
	if (!other && !status) return null;
	const page = (
		<>
			<ItemIcon item={e.from} size={11} /> <span className="truncate">{e.from.title}</span>
		</>
	);
	return (
		// the outer span carries the "·" of META; a flex box would put its gap between "·" and the text
		<span className={cn("min-w-0 max-w-full", className)}>
			<span className="inline-flex min-w-0 max-w-full items-center gap-1">
				{other &&
					(onLeave ? (
						<a
							className="inline-flex min-w-0 max-w-[14rem] items-center gap-1 hover:text-fg hover:underline"
							href={itemHref(e.from.id)}
							onClick={onLeave}
						>
							{page}
						</a>
					) : (
						<span className="inline-flex min-w-0 max-w-[14rem] items-center gap-1">{page}</span>
					))}
				{status && (
					<span className="truncate" style={{ color: statusColor(status) }}>
						{other ? `→ ${status.name}` : t("updates.statusTo", { name: status.name })}
					</span>
				)}
			</span>
		</span>
	);
}

/** "Today", "Yesterday", else the weekday and date (with the year when it is another one). */
function useDayLabel() {
	const { t, lang } = useT();
	const today = todayISO();
	return (day: string) =>
		day === today
			? t("time.today")
			: day === addDays(today, -1)
				? t("updates.yesterday")
				: fmtDate(lang, day, {
						weekday: "long",
						day: "numeric",
						month: "long",
						year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
					});
}

/** The updates by day, as a line with a dot per update: green for a new one, else the status it set. */
export function UpdateList({
	entries,
	item,
	isNew,
	onLeave,
	onRemove,
}: {
	entries: FeedEntry[];
	item: Item;
	isNew: (e: FeedEntry) => boolean;
	onLeave: () => void;
	onRemove: (e: FeedEntry) => void;
}) {
	const { t, lang } = useT();
	const ix = useIndex();
	const dayLabel = useDayLabel();
	const statusOf = useStatusOption();
	const id = useId();
	const firstNew = entries.find(isNew);
	const dayOf = (e: FeedEntry) => dateOf(e.u.at);
	return [...new Set(entries.map(dayOf))].map((day) => (
		<section aria-labelledby={`${id}-${day}`} className="mt-3 first:mt-0" key={day}>
			<h3
				className="sticky top-0 z-10 -mx-4 bg-surface/95 px-4 py-1 text-xs font-medium text-muted-foreground backdrop-blur"
				id={`${id}-${day}`}
			>
				{dayLabel(day)}
			</h3>
			<ol className="ml-1 mt-1 space-y-4 border-l border-line pl-5">
				{entries
					.filter((e) => dayOf(e) === day)
					.map((e) => {
						const marked = isNew(e);
						const status = statusOf(e);
						return (
							<li
								className="group relative rounded-sm outline-none transition-[background-color,box-shadow] duration-700 focus:bg-hover focus:shadow-[0_0_0_6px_var(--hover)]"
								data-update={e.u.id}
								key={e.u.id}
								tabIndex={-1}
							>
								<span
									aria-hidden
									className={cn(
										"absolute -left-[25px] top-1.5 size-2.5 rounded-full border-2 border-surface",
										marked ? "bg-ok" : "bg-faint",
									)}
									style={marked || !status ? undefined : { background: statusColor(status) }}
								/>
								<div className={cn(META, "pr-7")}>
									<time dateTime={new Date(e.u.at).toISOString()}>{fmtTime(lang, e.u.at)}</time>
									<span title={e.u.by === "you" ? undefined : originText(e.u.by)}>
										<span className="inline-flex items-center gap-1">
											{byAgent(e.u.by) && <Bot aria-hidden size={12} />}
											{authorLabel(e.u.by, t, ix)}
										</span>
									</span>
									<Origin e={e} item={item} onLeave={onLeave} />
									{/* the word once, at the first new one, explains the green dots */}
									{e === firstNew && (
										<span className="font-medium text-ok">{t("updates.new")}</span>
									)}
								</div>
								<IconButton
									className={cn("absolute right-0 top-0 hover:text-destructive", REVEAL.any)}
									icon={Trash2}
									iconSize={14}
									label={t("updates.delete")}
									onClick={() => onRemove(e)}
									size="sm"
								/>
								{marked && e !== firstNew && <span className="sr-only">{t("updates.new")}</span>}
								<div className="mt-0.5 whitespace-pre-wrap text-[15px] [overflow-wrap:anywhere]">
									{e.u.text}
								</div>
							</li>
						);
					})}
			</ol>
		</section>
	));
}
