// The parts of an entry's page: where it lies, its newest update, what sits below it and the pages
// that link to it. Each shows what one needs first and says how much more there is.

import type { Index } from "@orbis/core/graph";
import { fmtRelative } from "@orbis/core/i18n";
import type { Item } from "@orbis/core/model";
import { belowOf, FILES, isInInbox, NOTES, treeGroupOf, typeRows } from "@orbis/core/placement";
import { dueOf, hasUpdates, isDone, progressSpec, statusOf, statusProp } from "@orbis/core/traits";
import { type FeedEntry, updateFeed } from "@orbis/core/updates";
import type { Repo } from "@orbis/sync";
import { type Href, router } from "expo-router";
import { useState } from "react";
import { ActionSheetIOS, Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import { lang, t, titleOf } from "../lib/i18n";
import { DueText, ItemRow, itemHref, placeOf } from "./item";
import { Icon, Row, Section } from "./list";
import { Markdown } from "./markdown";
import { C, CARD } from "./theme";

export interface PageProps {
	item: Item;
	ix: Index;
	repo: Repo;
	space: string;
	tab: string;
}

/** Entries of a group shown before "Show all". */
const FEW = 5;
/** The newest update is cut at this height; a tap opens it whole. */
const UPDATE_HEIGHT = 170;

/** Something one works on: what is to do and what happened last count before its text. */
export const isWork = (item: Item, ix: Index) => {
	const schema = ix.schemaOf(item);
	return !!statusProp(schema) || hasUpdates(schema);
};

/** The sheet for a new entry below `item`, of the given type (null: a note). */
export function addBelow({ item, space }: Pick<PageProps, "item" | "space">, type: string | null) {
	router.push({
		pathname: "/new",
		params: { space, parent: item.id, ...(type ? { type } : { type: "" }) },
	});
}

/** What one adds below an entry, likeliest first: what its progress counts, what is there already. */
export function typesBelow(item: Item, ix: Index): (string | null)[] {
	const counts = new Map<string, number>();
	for (const c of belowOf(item.id, ix))
		if (c.type && ix.types.has(c.type)) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
	const of = progressSpec(ix.schemaOf(item))?.of;
	if (of && ix.types.has(of)) counts.set(of, Number.POSITIVE_INFINITY);
	const first = [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => id);
	const rest = ix
		.typesByName()
		.map((x) => x.id)
		.filter((id) => !first.includes(id));
	return [...first, null, ...rest];
}

const RANK = { active: 0, todo: 1, done: 2 } as const;

/** Under way before not started, then by due date; otherwise in the order dragged on the web. */
function byUrgency(items: Item[], ix: Index): Item[] {
	const key = (x: Item) => {
		const schema = ix.schemaOf(x);
		const s = statusOf(x, schema);
		return { rank: s ? RANK[s.group] : 0, due: dueOf(x, schema) ?? "9999" };
	};
	return items
		.map((x) => ({ x, k: key(x) }))
		.sort((a, b) => a.k.rank - b.k.rank || (a.k.due < b.k.due ? -1 : a.k.due > b.k.due ? 1 : 0))
		.map(({ x }) => x);
}

/** What sits below, one card per type. `work`: only types with a status, or only the others. */
export function Below({ work, ...props }: PageProps & { work: boolean }) {
	const { item, ix } = props;
	const groups = new Map<string, Item[]>();
	for (const c of belowOf(item.id, ix)) {
		const key = treeGroupOf(c, ix);
		groups.set(key, [...(groups.get(key) ?? []), c]);
	}
	const hasStatus = (key: string) => !!statusProp(ix.types.get(key)?.schema);
	return [NOTES, ...typeRows(ix)]
		.filter((key) => groups.has(key) && hasStatus(key) === work)
		.map((key) => <Group {...props} entries={groups.get(key)!} key={key} type={key} />);
}

function Group({ entries, type, ...props }: PageProps & { entries: Item[]; type: string }) {
	const { ix, repo, space } = props;
	const [all, setAll] = useState(false);
	const [showDone, setShowDone] = useState(false);
	const done = entries.filter((c) => isDone(c, ix.schemaOf(c)));
	const open = byUrgency(
		entries.filter((c) => !done.includes(c)),
		ix,
	);
	// "Show all" for one more row would only take its place
	const shown = all || open.length <= FEW + 1 ? open : open.slice(0, FEW);
	const name =
		type === NOTES ? t("below.untyped") : type === FILES ? t("below.files") : ix.typePlural(type);
	const row = (c: Item) => (
		<ItemRow
			item={c}
			ix={ix}
			key={c.id}
			repo={repo}
			right={<DueText done={isDone(c, ix.schemaOf(c))} due={dueOf(c, ix.schemaOf(c))} />}
			space={space}
		/>
	);
	return (
		<Section
			action={
				type === FILES || repo.readOnly
					? undefined
					: {
							icon: "plus",
							label: t("below.addOf", {
								name: type === NOTES ? t("kind.note") : (ix.typeName(type) ?? ""),
							}),
							onPress: () => addBelow(props, type === NOTES ? null : type),
						}
			}
			title={open.length ? `${name} · ${open.length}` : name}
		>
			{shown.map(row)}
			{shown.length < open.length && (
				<Row
					key="all"
					onPress={() => setAll(true)}
					title={<Text style={styles.more}>{t("mobile.showAll", { count: open.length })}</Text>}
				/>
			)}
			{done.length > 0 && (
				<Row
					icon={<Icon color={C.ok} name="checkmark.circle" />}
					key="done"
					onPress={() => setShowDone(!showDone)}
					right={
						<Icon color={C.tertiary} name={showDone ? "chevron.up" : "chevron.down"} size={13} />
					}
					title={
						<Text style={{ color: C.secondary }}>
							{showDone ? t("mobile.hideDone") : t("mobile.showDone", { count: done.length })}
						</Text>
					}
				/>
			)}
			{showDone && done.map(row)}
		</Section>
	);
}

export const updatesHref = (tab: string, space: string, id: string): Href =>
	`/(tabs)/${tab}/updates/${space}/${id}` as Href;

/** One update: who it is from when it was written below, when, a new status, the text. */
export function UpdateText({
	entry,
	page,
	ix,
	repo,
	space,
	tab,
}: { entry: FeedEntry; page: string } & Omit<PageProps, "item">) {
	const { u, from } = entry;
	const status = u.status
		? statusProp(ix.schemaOf(from))?.options?.find((o) => o.id === u.status)
		: undefined;
	return (
		<>
			<Text style={styles.updateHead}>
				{fmtRelative(lang, u.at)}
				{status && ` · ${t("updates.statusTo", { name: status.name })}`}
				{from.id !== page && (
					<>
						{" · "}
						<Text
							onPress={() => router.push(itemHref(tab, space, from.id))}
							style={{ color: C.accent }}
						>
							{titleOf(from)}
						</Text>
					</>
				)}
			</Text>
			<Markdown body={u.text} item={from} ix={ix} repo={repo} space={space} tab={tab} />
		</>
	);
}

/**
 * The newest update of the page and what lies below it; the others are one tap away. Without one, the
 * way to write the first where the page's bar has another step (in the inbox: sort it, or done).
 */
export function LatestUpdate(props: PageProps) {
	const { item, ix, repo, space, tab } = props;
	const [cut, setCut] = useState(false);
	const dark = useColorScheme() === "dark";
	if (!hasUpdates(ix.schemaOf(item))) return null;
	const feed = updateFeed(ix, item.id);
	const first = feed[0];
	if (!first)
		return isInInbox(item, ix) && !repo.readOnly ? (
			<Section>
				<Row
					onPress={() =>
						router.push({ pathname: "/new", params: { mode: "update", space, id: item.id } })
					}
					title={<Text style={styles.more}>{t("updates.newOne")}</Text>}
				/>
			</Section>
		) : null;
	const open = () => router.push(updatesHref(tab, space, item.id));
	return (
		<Section title={t("updates.latest")}>
			<Pressable
				accessibilityRole="button"
				onPress={open}
				style={({ pressed }) => [styles.update, pressed && { opacity: 0.6 }]}
			>
				<View style={styles.updateBox}>
					<View onLayout={(e) => setCut(e.nativeEvent.layout.height > UPDATE_HEIGHT)}>
						<UpdateText {...props} entry={first} page={item.id} />
					</View>
					{cut && (
						<View
							style={[
								styles.fade,
								{
									experimental_backgroundImage: `linear-gradient(to bottom, ${CARD[dark ? "dark" : "light"]}00, ${CARD[dark ? "dark" : "light"]})`,
								},
							]}
						/>
					)}
				</View>
				{cut && <Text style={styles.readOn}>{t("mobile.readOn")}</Text>}
			</Pressable>
			{feed.length > 1 && (
				<Row
					chevron
					onPress={open}
					title={<Text style={styles.more}>{t("mobile.allUpdates", { count: feed.length })}</Text>}
				/>
			)}
		</Section>
	);
}

export function Mentions({ item, ix, repo, space }: PageProps) {
	const [all, setAll] = useState(false);
	const seen = new Set<string>();
	const from = ix
		.backlinks(item.id)
		.map((b) => ix.get(b.from))
		.filter((x): x is Item => !!x && !x.deleted && !seen.has(x.id) && !!seen.add(x.id))
		.sort((a, b) => b.updated - a.updated);
	const shown = all || from.length <= FEW + 1 ? from : from.slice(0, FEW);
	return (
		<Section title={`${t("item.linkedFrom")} · ${from.length}`}>
			{shown.map((x) => (
				<ItemRow
					item={x}
					ix={ix}
					key={x.id}
					repo={repo}
					space={space}
					status={false}
					subtitle={[fmtRelative(lang, x.updated), placeOf(x, ix)].filter(Boolean).join(" · ")}
				/>
			))}
			{shown.length < from.length && (
				<Row
					onPress={() => setAll(true)}
					title={<Text style={styles.more}>{t("mobile.showAll", { count: from.length })}</Text>}
				/>
			)}
		</Section>
	);
}

/** The page above, one tap away; a long press lists the whole way up. */
export function Path({ item, ix, space, tab }: PageProps) {
	const path = ix
		.ancestors(item.id)
		.map((id) => ix.get(id))
		.filter((x): x is Item => !!x);
	const above = path.at(-1);
	if (!above) return null;
	const go = (x: Item) => router.push(itemHref(tab, space, x.id));
	return (
		<Pressable
			accessibilityHint={t("mobile.pathHint")}
			accessibilityRole="link"
			hitSlop={{ top: 10, bottom: 8, left: 12, right: 12 }}
			onLongPress={() =>
				ActionSheetIOS.showActionSheetWithOptions(
					{ options: [...path.map(titleOf), t("cancel")], cancelButtonIndex: path.length },
					(i) => {
						const x = path[i];
						if (x) go(x);
					},
				)
			}
			onPress={() => go(above)}
			style={({ pressed }) => [styles.path, pressed && { opacity: 0.5 }]}
		>
			{path.length > 1 && (
				<Text numberOfLines={1} style={styles.pathBefore}>
					{titleOf(path.at(-2)!)}
				</Text>
			)}
			{path.length > 1 && <Icon color={C.tertiary} name="chevron.right" size={10} />}
			<Text numberOfLines={1} style={styles.pathAbove}>
				{titleOf(above)}
			</Text>
		</Pressable>
	);
}

const styles = StyleSheet.create({
	more: { color: C.accent, fontSize: 17 },
	update: { gap: 6, paddingHorizontal: 16, paddingVertical: 12 },
	updateBox: { maxHeight: UPDATE_HEIGHT, overflow: "hidden" },
	fade: { bottom: 0, height: 44, left: 0, position: "absolute", right: 0 },
	updateHead: { color: C.secondary, fontSize: 14, marginBottom: 6 },
	readOn: { color: C.accent, fontSize: 15 },
	path: { alignItems: "center", alignSelf: "flex-start", flexDirection: "row", gap: 6 },
	pathBefore: { color: C.secondary, flexShrink: 1, fontSize: 15, maxWidth: 150 },
	pathAbove: { color: C.accent, flexShrink: 1, fontSize: 15, fontWeight: "500" },
});
