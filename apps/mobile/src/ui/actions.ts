// What one does with an entry most often, the same from a list, a swipe and its page: it happens
// at once, and a line at the bottom offers to undo it.

import { addDaysISO, timeOf, todayISO, withTime } from "@orbis/core/date";
import type { Index } from "@orbis/core/graph";
import { tomorrow } from "@orbis/core/inbox";
import { type Item, setMeta } from "@orbis/core/model";
import { dueProp, firstOfGroup, isDone, statusOf, statusProp } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { ActionSheetIOS, Alert } from "react-native";
import { t, titleOf } from "../lib/i18n";
import { toast } from "./toast";

const TITLE = 40;
/** The title for a line at the bottom, cut so that the rest of it stays readable. */
function short(item: Item): string {
	const title = titleOf(item);
	return title.length > TITLE ? `${title.slice(0, TITLE - 1).trimEnd()}…` : title;
}

const ok = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

/** Into the trash. Asks only when entries lie below it, which go with it. */
export function trash(repo: Repo, item: Item, after?: () => void) {
	const go = () => {
		repo.ownStep(() => repo.remove(item.id));
		ok();
		after?.();
		toast(t("item.trashed", { title: short(item) }), () =>
			repo.ownStep(() => repo.restore(item.id)),
		);
	};
	const below = repo.index().descendants(item.id).size;
	if (!below) return go();
	Alert.alert(t("delete.title", { title: short(item) }), t("delete.children", { count: below }), [
		{ text: t("cancel"), style: "cancel" },
		{ text: t("delete.all", { count: below + 1 }), style: "destructive", onPress: go },
	]);
}

/** Out of the inbox until tomorrow. */
export function later(repo: Repo, item: Item, after?: () => void) {
	const set = (ts: number | null) =>
		repo.ownStep(() => repo.change(item.id, (doc) => setMeta(doc, { later: ts })));
	const before = item.later ?? null;
	set(tomorrow());
	ok();
	after?.();
	toast(t("mobile.backTomorrow", { title: short(item) }), () => set(before));
}

/** Into the inbox, or done with it there. */
export function moveInbox(repo: Repo, item: Item, on: boolean, after?: () => void) {
	const before = item.inbox ?? null;
	repo.ownStep(() => repo.setInbox(item.id, on));
	ok();
	after?.();
	if (!on)
		toast(t("mobile.checkedOff", { title: short(item) }), () =>
			repo.ownStep(() => repo.change(item.id, (doc) => setMeta(doc, { inbox: before }))),
		);
}

/** Under `parent` instead of where it lies; it stays in the inbox until it is done there. */
export function place(repo: Repo, item: Item, parent: Item): boolean {
	const before = item.place;
	let placed = false;
	repo.ownStep(() => {
		placed = repo.place(item.id, parent.id);
	});
	if (!placed) return false;
	ok();
	toast(t("triage.placedOne", { title: short(item), place: titleOf(parent) }), () =>
		repo.ownStep(() => repo.place(item.id, before?.parent ?? null, before?.sort)),
	);
	return true;
}

/** Done, or open again. */
export function toggleDone(repo: Repo, item: Item, ix: Index) {
	const schema = ix.schemaOf(item);
	const prop = statusProp(schema);
	const before = statusOf(item, schema)?.option.id;
	const done = isDone(item, schema);
	const option = firstOfGroup(schema, done ? "todo" : "done")?.id;
	if (!prop || !option) return;
	repo.ownStep(() => repo.setProp(item.id, prop.id, option));
	ok();
	if (!done && before)
		toast(t("mobile.checkedOff", { title: short(item) }), () =>
			repo.ownStep(() => repo.setProp(item.id, prop.id, before)),
		);
}

/** The days one moves a date to most: today, tomorrow, next Monday. */
export function quickDates(): { label: string; day: string }[] {
	const weekday = new Date().getDay();
	return [
		{ label: t("time.today"), day: todayISO() },
		{ label: t("mobile.due.tomorrow"), day: addDaysISO(1) },
		{ label: t("mobile.due.nextWeek"), day: addDaysISO((8 - weekday) % 7 || 7) },
	];
}

/** Moves the due date; a time it has stays. */
export function setDue(repo: Repo, item: Item, propId: string, day: string | null) {
	const old = item.props[propId];
	const time = typeof old === "string" ? timeOf(old) : undefined;
	void Haptics.selectionAsync();
	repo.ownStep(() => repo.setProp(item.id, propId, day && withTime(day, time)));
}

/** The sheet with a month to choose any other day in. */
export const chooseDate = (space: string, item: Item, propId: string) =>
	router.push({ pathname: "/date", params: { space, id: item.id, prop: propId } });

/** Asks for a day, for a swipe in a list. */
export function askDue(repo: Repo, item: Item, ix: Index, space: string) {
	const prop = dueProp(ix.schemaOf(item));
	if (!prop) return;
	const days = quickDates();
	const has = !!item.props[prop.id];
	ActionSheetIOS.showActionSheetWithOptions(
		{
			title: titleOf(item),
			options: [
				...days.map((d) => d.label),
				t("mobile.due.pick"),
				...(has ? [t("mobile.due.none")] : []),
				t("cancel"),
			],
			cancelButtonIndex: days.length + (has ? 2 : 1),
		},
		(i) => {
			const day = days[i];
			if (day) setDue(repo, item, prop.id, day.day);
			else if (i === days.length) chooseDate(space, item, prop.id);
			else if (has && i === days.length + 1) setDue(repo, item, prop.id, null);
		},
	);
}
