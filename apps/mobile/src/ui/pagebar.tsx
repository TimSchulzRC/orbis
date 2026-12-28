// The bar at the bottom of an entry's page, where the thumb is: at the right what one does next with
// this entry and the pencil, at the left adding below it and its table of contents. In the inbox the
// left side sorts instead. The tab bar makes room for it, as in Mail and Notes.

import { tomorrow } from "@orbis/core/inbox";
import { type Item, META_TYPE } from "@orbis/core/model";
import { hasPlace, isInInbox } from "@orbis/core/placement";
import { hasUpdates, isDone, statusProp } from "@orbis/core/traits";
import * as Haptics from "expo-haptics";
import { router, Stack } from "expo-router";
import { t } from "../lib/i18n";
import { later, moveInbox, toggleDone, write } from "./actions";
import { typeSymbol } from "./look";
import type { HeadingAt } from "./markdown";
import { addBelow, type PageProps, typesBelow } from "./page";

/** From this many headings on, a text gets a table of contents. */
const HEADINGS = 3;
/** More than this many make the menu longer than the screen: then the top levels only. */
const MENU = 14;

/** What the button at the right does: the next step for this entry. */
export type Next = "place" | "checkOff" | "update" | "done" | "reopen" | null;

export function nextStep({ item, ix }: Pick<PageProps, "item" | "ix">): Next {
	if (isInInbox(item, ix)) return hasPlace(item, ix) ? "checkOff" : "place";
	const schema = ix.schemaOf(item);
	if (hasUpdates(schema)) return "update";
	if (statusProp(schema)) return isDone(item, schema) ? "reopen" : "done";
	return null;
}

export function PageBar({
	headings,
	onHeading,
	onEdit,
	onOpen,
	...props
}: PageProps & {
	headings: HeadingAt[];
	onHeading: (h: HeadingAt) => void;
	onEdit: () => void;
	/** Opens the file; undefined for a note. */
	onOpen?: () => void;
}) {
	const { item, ix, repo, space } = props;
	const isNote = item.kind === "note";
	const inboxed = isInInbox(item, ix);
	const canWrite = !repo.readOnly;
	const next = canWrite ? nextStep(props) : null;
	const leave = () => router.back();
	const act: Record<Exclude<Next, null>, { label: string; run: () => void }> = {
		place: {
			label: t("triage.place"),
			run: () => router.push({ pathname: "/place", params: { space, id: item.id } }),
		},
		checkOff: {
			label: t("item.outOfInbox"),
			run: () => moveInbox(repo, item, false, leave),
		},
		update: {
			label: t("mobile.update"),
			run: () => router.push({ pathname: "/new", params: { mode: "update", space, id: item.id } }),
		},
		done: { label: t("review.doneAction"), run: () => toggleDone(repo, item, ix) },
		reopen: { label: t("mobile.reopen"), run: () => toggleDone(repo, item, ix) },
	};
	const top = Math.min(...headings.map((h) => h.level));
	const listed = headings.length > MENU ? headings.filter((h) => h.level <= top + 1) : headings;
	const giveType = (type: string | null) => {
		if (write(repo, () => repo.setType(item.id, type)))
			void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
	};
	// the native toolbar takes its elements directly: arrays, no fragments or components
	return (
		<Stack.Toolbar placement="bottom">
			{canWrite && inboxed && isNote && (
				<Stack.Toolbar.Menu
					accessibilityLabel={t("triage.type")}
					icon="tag"
					key="type"
					title={t("triage.type")}
				>
					<Stack.Toolbar.MenuAction
						icon="doc.text"
						isOn={!item.type}
						key="note"
						onPress={() => giveType(null)}
					>
						{t("kind.note")}
					</Stack.Toolbar.MenuAction>
					{ix.typesByName().map((type) => (
						<Stack.Toolbar.MenuAction
							icon={typeSymbol(type.schema)}
							isOn={item.type === type.id}
							key={type.id}
							onPress={() => giveType(type.id)}
						>
							{type.schema.name}
						</Stack.Toolbar.MenuAction>
					))}
				</Stack.Toolbar.Menu>
			)}
			{canWrite && inboxed && (
				<Stack.Toolbar.Button
					accessibilityLabel={t("review.later")}
					disabled={(item.later ?? 0) >= tomorrow()}
					icon="moon.zzz"
					key="later"
					onPress={() => later(repo, item, leave)}
				/>
			)}
			{canWrite && !inboxed && isNote && (
				<Stack.Toolbar.Menu
					accessibilityLabel={t("below.add")}
					icon="plus"
					key="add"
					title={t("below.add")}
				>
					{typesBelow(item, ix).map((type) => (
						<Stack.Toolbar.MenuAction
							icon={type ? typeSymbol(ix.types.get(type)?.schema) : "doc.text"}
							key={type ?? "note"}
							onPress={() => addBelow(props, type)}
						>
							{type ? (ix.typeName(type) ?? "") : t("kind.note")}
						</Stack.Toolbar.MenuAction>
					))}
				</Stack.Toolbar.Menu>
			)}
			{headings.length >= HEADINGS && (
				<Stack.Toolbar.Menu
					accessibilityLabel={t("mobile.contents")}
					icon="list.bullet.indent"
					key="contents"
					title={t("mobile.contents")}
				>
					{listed.map((h) => (
						<Stack.Toolbar.MenuAction key={h.block} onPress={() => onHeading(h)}>
							{"    ".repeat(h.level - top) + h.text}
						</Stack.Toolbar.MenuAction>
					))}
				</Stack.Toolbar.Menu>
			)}
			<Stack.Toolbar.Spacer key="space" />
			{next && (
				<Stack.Toolbar.Button
					key="next"
					onPress={act[next].run}
					separateBackground
					variant={next === "reopen" ? "plain" : "prominent"}
				>
					{act[next].label}
				</Stack.Toolbar.Button>
			)}
			{onOpen && (
				<Stack.Toolbar.Button
					key="open"
					onPress={onOpen}
					separateBackground
					variant={next ? "plain" : "prominent"}
				>
					{t("review.open")}
				</Stack.Toolbar.Button>
			)}
			{canWrite && isNote && (
				<Stack.Toolbar.Button
					accessibilityLabel={t("mobile.editText")}
					icon="square.and.pencil"
					key="edit"
					onPress={onEdit}
					separateBackground
				/>
			)}
		</Stack.Toolbar>
	);
}

/** Whether the page has the bar: not in the trash, not a type (its list is the page). */
export const hasBar = (item: Item) => !item.deleted && item.type !== META_TYPE;
