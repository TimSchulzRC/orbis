// An entry in a list: status circle, icon, title, where it lives and when it is due. A tap opens
// it, a swipe to the left offers another day and the trash, a long press shows its page as a preview
// with every action (iOS context menu).

import { todayISO } from "@orbis/core/date";
import type { Index } from "@orbis/core/graph";
import { type Item, META_TYPE } from "@orbis/core/model";
import { dueOf, dueProp, firstOfGroup, isDone, statusOf, statusProp } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import * as Haptics from "expo-haptics";
import { type Href, Link } from "expo-router";
import {
	Children,
	type ComponentProps,
	createContext,
	Fragment,
	isValidElement,
	type ReactNode,
	useContext,
} from "react";
import { ActionSheetIOS, Pressable, StyleSheet, Text } from "react-native";
import Svg, { Circle } from "react-native-svg";
import type { SFSymbol } from "sf-symbols-typescript";
import { nearDate, t, titleOf } from "../lib/i18n";
import { inboxMove } from "../lib/inbox";
import {
	askDue,
	chooseDate,
	moveInbox,
	quickDates,
	setDue,
	toggleDone,
	trash,
	write,
} from "./actions";
import { Icon, Row } from "./list";
import { lookOf } from "./look";
import { Swipe, type SwipeAction } from "./swipe";
import { C, palHex } from "./theme";

/** The tab whose stack a screen sits in ("(inbox)"), set by the tab's layout. */
export const TabContext = createContext("(home)");

/**
 * The tab a screen belongs to: pages open on its own stack. Not the route on screen (useSegments):
 * the other tabs stay mounted, and their links must not change while you are elsewhere.
 */
export function useTab(): string {
	return useContext(TabContext);
}

export function itemHref(tab: string, space: string, id: string): Href {
	return `/(tabs)/${tab}/item/${space}/${id}` as Href;
}

export function typeHref(tab: string, space: string, id: string): Href {
	return `/(tabs)/${tab}/type/${space}/${id}` as Href;
}

export function searchHref(tab: string): Href {
	return `/(tabs)/${tab}/search` as Href;
}

export function DueText({ due, done }: { due?: string; done?: boolean }) {
	if (!due) return null;
	const today = todayISO();
	const overdue = !done && due < today;
	const isToday = due === today;
	return (
		<Text
			style={[
				styles.due,
				overdue && { color: C.red, fontWeight: "600" },
				isToday && { color: C.warn, fontWeight: "600" },
			]}
		>
			{isToday ? t("time.today") : nearDate(due)}
		</Text>
	);
}

/** The circle of each status group, in lists and on the entry's page. */
export const StatusSymbol = {
	todo: "circle",
	active: "circle.lefthalf.filled",
	done: "checkmark.circle.fill",
} as const satisfies Record<string, SFSymbol>;

/** Done or not with a tap; every status option with a long press. */
export function StatusCircle({ item, repo, ix }: { item: Item; repo: Repo; ix: Index }) {
	const schema = ix.schemaOf(item);
	const prop = statusProp(schema);
	const status = statusOf(item, schema);
	if (!prop || !status) return null;
	const group = status.group;
	const set = (option?: string) => {
		if (!option || option === status.option.id) return;
		if (!write(repo, () => repo.setProp(item.id, prop.id, option))) return;
		const done = prop.options?.find((o) => o.id === option)?.group === "done";
		void Haptics.notificationAsync(
			done ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
		);
	};
	const toggle = () => set(firstOfGroup(schema, group === "done" ? "todo" : "done")?.id);
	const choose = () => {
		const options = prop.options ?? [];
		ActionSheetIOS.showActionSheetWithOptions(
			{
				title: prop.name,
				options: [
					...options.map((o) => (o.id === status.option.id ? `✓ ${o.name}` : o.name)),
					t("cancel"),
				],
				cancelButtonIndex: options.length,
			},
			(i) => set(options[i]?.id),
		);
	};
	const color =
		group === "done"
			? C.ok
			: group === "active"
				? C.accent
				: status.option.color
					? palHex(status.option.color)
					: C.faint;
	return (
		<Pressable
			accessibilityLabel={`${prop.name}: ${status.option.name}`}
			accessibilityRole="button"
			hitSlop={{ top: 12, bottom: 12, left: 14, right: 8 }}
			onLongPress={choose}
			onPress={toggle}
		>
			<Icon color={color} name={StatusSymbol[group]} size={24} />
		</Pressable>
	);
}

/** Progress as a ring, like the web app's "Running" list. */
export function Ring({ share, color, size = 28 }: { share: number; color: string; size?: number }) {
	const r = size / 2 - 3;
	const c = 2 * Math.PI * r;
	return (
		<Svg height={size} style={{ transform: [{ rotate: "-90deg" }] }} width={size}>
			<Circle cx={size / 2} cy={size / 2} fill="none" r={r} stroke="#8a8a8a33" strokeWidth={3} />
			<Circle
				cx={size / 2}
				cy={size / 2}
				fill="none"
				r={r}
				stroke={color}
				strokeDasharray={`${share * c} ${c}`}
				strokeLinecap="round"
				strokeWidth={3}
			/>
		</Svg>
	);
}

/** "Website › Relaunch", where the entry lives. */
export function placeOf(item: Item, ix: Index): string {
	return ix.pathText(ix.ancestors(item.id).slice(-2));
}

/** Not a type: it goes with its page on the web, which asks what becomes of the values. */
export const canDelete = (repo: Repo, item: Item) =>
	!repo.readOnly && !item.deleted && item.type !== META_TYPE;

/** The inbox entry of an entry's menus (inboxMove): its title and symbol, and where it puts it. */
export function inboxAction(
	item: Item,
	ix: Index,
): { on: boolean; title: string; icon: SFSymbol } | null {
	const on = inboxMove(item, ix);
	if (on === null) return null;
	return on
		? { on, title: t("item.toInbox"), icon: "tray.and.arrow.down" }
		: { on, title: t("item.outOfInbox"), icon: "checkmark.circle" };
}

/** Menu entries without their fragments: Link.Menu keeps only its direct actions and submenus. */
function menuItems(node: ReactNode): ReactNode[] {
	return Children.toArray(node).flatMap((child) =>
		isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
			? menuItems(child.props.children)
			: [child],
	);
}

/**
 * An entry as a row. `menu` adds actions to its context menu (Open, the inbox, Pin and Delete are
 * always there).
 */
export function ItemRow({
	space,
	item,
	ix,
	repo,
	subtitle,
	subtitleLines = 1,
	indent,
	detail,
	right: end,
	status = true,
	icon,
	menu,
	left,
	swipes,
}: {
	space: string;
	item: Item;
	ix: Index;
	repo: Repo;
	subtitle?: string;
	subtitleLines?: number;
	indent?: number;
	detail?: ReactNode;
	right?: ReactNode;
	status?: boolean;
	/** Instead of the status circle or the type's symbol. */
	icon?: ReactNode;
	menu?: ReactNode;
	/** For a swipe to the right, on a tab's first page only (elsewhere it goes back). */
	left?: SwipeAction[];
	/** For a swipe to the left, before the trash; by default another day for an open entry. */
	swipes?: SwipeAction[];
}) {
	const tab = useTab();
	const look = lookOf(item, ix);
	const schema = ix.schemaOf(item);
	const circle =
		status && statusProp(schema) ? <StatusCircle item={item} ix={ix} repo={repo} /> : null;
	const done = isDone(item, schema);
	const inbox = inboxAction(item, ix);
	const due = done ? undefined : dueProp(schema);
	const day = dueOf(item, schema)?.slice(0, 10);
	const right: SwipeAction[] = [
		...(swipes ??
			(due
				? [
						{
							title: due.name,
							icon: "calendar" as const,
							color: "#5c6b80",
							run: () => askDue(repo, item, ix, space),
						},
					]
				: [])),
		...(canDelete(repo, item)
			? [
					{
						title: t("triage.delete"),
						icon: "trash" as const,
						color: C.red,
						run: () => trash(repo, item),
					},
				]
			: []),
	];
	const link = (
		<Link asChild href={itemHref(tab, space, item.id)}>
			<Link.Trigger>
				<Pressable style={({ pressed }) => pressed && styles.pressed}>
					<Row
						detail={detail}
						icon={icon ?? circle ?? <Icon color={look.color} name={look.symbol} />}
						indent={indent}
						right={end}
						subtitle={subtitle}
						subtitleLines={subtitleLines}
						title={<Text style={done ? styles.done : undefined}>{titleOf(item)}</Text>}
						titleLines={2}
					/>
				</Pressable>
			</Link.Trigger>
			<Link.Preview />
			<Link.Menu>
				{statusProp(schema) && (
					<Link.MenuAction
						icon={done ? "arrow.uturn.backward" : "checkmark.circle"}
						onPress={() => toggleDone(repo, item, ix)}
						title={done ? t("mobile.reopen") : t("review.doneAction")}
					/>
				)}
				{menuItems(menu)}
				{due && (
					<Link.Menu icon="calendar" title={due.name}>
						{quickDates().map((d) => (
							<Link.MenuAction
								isOn={d.day === day}
								key={d.label}
								onPress={() => setDue(repo, item, due.id, d.day)}
								title={d.label}
							/>
						))}
						<Link.MenuAction
							onPress={() => chooseDate(space, item, due.id)}
							title={t("mobile.due.pick")}
						/>
					</Link.Menu>
				)}
				{inbox && (
					<Link.MenuAction
						icon={inbox.icon}
						onPress={() => moveInbox(repo, item, inbox.on)}
						title={inbox.title}
					/>
				)}
				<Link.MenuAction
					icon={item.pinned ? "pin.slash" : "pin"}
					onPress={() => write(repo, () => repo.pin(item.id, !item.pinned))}
					title={item.pinned ? t("item.unpin") : t("item.pin")}
				/>
				{canDelete(repo, item) && (
					<Link.MenuAction
						destructive
						icon="trash"
						onPress={() => trash(repo, item)}
						title={t("item.delete")}
					/>
				)}
			</Link.Menu>
		</Link>
	);
	return (
		<Swipe left={left} right={right}>
			{link}
		</Swipe>
	);
}

/** A row that opens a page. */
export function LinkRow({ href, ...row }: { href: Href } & ComponentProps<typeof Row>) {
	return (
		<Link asChild href={href}>
			<Pressable style={({ pressed }) => pressed && styles.pressed}>
				<Row {...row} />
			</Pressable>
		</Link>
	);
}

const styles = StyleSheet.create({
	due: { color: C.secondary, fontSize: 15, fontVariant: ["tabular-nums"] },
	pressed: { opacity: 0.6 },
	done: { color: C.secondary, textDecorationLine: "line-through" },
});
