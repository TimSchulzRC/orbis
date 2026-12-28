// A type's entries ("Tasks") with the views made on the web: each filters, sorts and groups the list
// its own way, whatever it looks like there. Done ones are folded away. The search field filters by
// title, "+" adds one.

import { todayISO } from "@orbis/core/date";
import { type Group, groupId, groupItems, orderGroups } from "@orbis/core/groups";
import type { ViewTab } from "@orbis/core/model";
import { runQuery, tabDef } from "@orbis/core/query";
import { typeTabs } from "@orbis/core/setup";
import { dueOf, isDone, isStatusProp, statusProp } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { useRepo } from "../../../../../lib/hooks";
import { lang, t, titleOf } from "../../../../../lib/i18n";
import { DueText, ItemRow, placeOf } from "../../../../../ui/item";
import { Empty, Icon, Row, Screen, Section } from "../../../../../ui/list";
import { SpaceGone, TooNew } from "../../../../../ui/status";
import { C, GUTTER } from "../../../../../ui/theme";

/** Rows of a group before "Show all". */
const FEW = 30;

export default function TypePage() {
	const { space, id } = useLocalSearchParams<{ space: string; id: string }>();
	const repo = useRepo(space);
	if (!repo) return <SpaceGone />;
	return <Entries id={id} repo={repo} space={space} />;
}

function Entries({ space, id, repo }: { space: string; id: string; repo: Repo }) {
	const [filter, setFilter] = useState("");
	const [chosen, choose] = useState<string | null>(null);
	/** Groups unfolded (done ones) or shown whole (long ones), by view and group. */
	const [open, setOpen] = useState(() => new Set<string>());
	const ix = repo.index();
	const type = ix.types.get(id);
	if (!type) return <Empty symbol="questionmark.folder" title={t("item.missing")} />;
	const { schema } = type;
	const views = typeTabs(type, lang).filter((v) => v.kind !== "triage");
	const view: ViewTab | undefined = views.find((v) => v.id === chosen) ?? views[0];
	const status = statusProp(schema);
	const ctx = { ix, today: todayISO() };
	const q = filter.trim().toLowerCase();
	const items = runQuery(view ? tabDef({ type: id }, view) : { where: { type: id } }, ctx).items;
	const found = q ? items.filter((i) => titleOf(i).toLowerCase().includes(q)) : items;
	// a view without groups still tells what is under way from what is done
	const by = view?.group ?? (status ? "statusGroup" : undefined);
	const byStatus =
		by === "status" ||
		by === "statusGroup" ||
		(!!status && isStatusProp(schema, status) && by === status.name.toLowerCase());
	const groups = orderGroups(groupItems(found, by, ctx), view?.groupOrder).filter(
		(g) => q || !view?.hiddenGroups?.includes(groupId(g)),
	);
	const nameOf = (g: Group) =>
		g.path
			? ix.pathText(g.path.slice(-2)) || t("view.noGroup")
			: (g.label ??
				(g.statusGroup
					? t(`group.${g.statusGroup as "todo" | "active" | "done"}`)
					: t("view.noGroup")));
	const toggle = (key: string) =>
		setOpen((now) => {
			const next = new Set(now);
			if (!next.delete(key)) next.add(key);
			return next;
		});
	return (
		<>
			<Stack.Screen options={{ title: ix.typePlural(id) }} />
			{!repo.readOnly && (
				<Stack.Toolbar placement="right">
					<Stack.Toolbar.Button
						icon="plus"
						onPress={() => router.push({ pathname: "/new", params: { space, type: id } })}
					>
						{t("type.addNew")}
					</Stack.Toolbar.Button>
				</Stack.Toolbar>
			)}
			<Stack.SearchBar
				hideWhenScrolling
				onCancelButtonPress={() => setFilter("")}
				onChangeText={(e) => setFilter(e.nativeEvent.text)}
				placeholder={t("nav.searchPlaceholder")}
			/>
			<Screen>
				<TooNew repos={[repo]} />
				{views.length > 1 && (
					<ScrollView
						contentContainerStyle={styles.views}
						horizontal
						showsHorizontalScrollIndicator={false}
					>
						{views.map((v) => (
							<Pressable
								accessibilityRole="tab"
								accessibilityState={{ selected: v === view }}
								hitSlop={{ top: 6, bottom: 6 }}
								key={v.id}
								onPress={() => choose(v.id)}
								style={[styles.view, v === view && styles.viewOn]}
							>
								<Text style={[styles.viewText, v === view && styles.viewTextOn]}>
									{v.name || t(`view.${v.kind}`)}
								</Text>
							</Pressable>
						))}
					</ScrollView>
				)}
				{!found.length && (
					<Empty symbol={q ? "magnifyingglass" : "tray"} title={t("view.emptyFiltered")} />
				)}
				{groups.map((g) => {
					const key = `${view?.id}/${g.key}`;
					const done = byStatus && g.statusGroup === "done" && groups.length > 1;
					const unfolded = open.has(key) || !!q;
					const shown = done && !unfolded ? [] : unfolded ? g.items : g.items.slice(0, FEW);
					return (
						<Section key={key} title={by ? `${nameOf(g)} · ${g.items.length}` : undefined}>
							{done && !q && (
								<Row
									onPress={() => toggle(key)}
									right={
										<Icon
											color={C.tertiary}
											name={unfolded ? "chevron.up" : "chevron.down"}
											size={13}
										/>
									}
									title={
										unfolded
											? t("mobile.hideDone")
											: t("mobile.showDone", { count: g.items.length })
									}
								/>
							)}
							{shown.map((item) => (
								<ItemRow
									item={item}
									ix={ix}
									key={item.id}
									repo={repo}
									right={<DueText done={isDone(item, schema)} due={dueOf(item, schema)} />}
									space={space}
									// grouped by the place or a relation the title says where already
									subtitle={g.path || g.ref ? undefined : placeOf(item, ix)}
								/>
							))}
							{!done && shown.length < g.items.length && (
								<Row
									onPress={() => toggle(key)}
									title={
										<Text style={{ color: C.accent }}>
											{t("mobile.showAll", { count: g.items.length })}
										</Text>
									}
								/>
							)}
						</Section>
					);
				})}
			</Screen>
		</>
	);
}

const styles = StyleSheet.create({
	views: { gap: 8, paddingHorizontal: GUTTER, paddingTop: 10 },
	view: {
		backgroundColor: C.card,
		borderRadius: 18,
		height: 36,
		justifyContent: "center",
		paddingHorizontal: 14,
	},
	viewOn: { backgroundColor: C.accent },
	viewText: { color: C.label, fontSize: 15, fontWeight: "500" },
	viewTextOn: { color: C.onAccent },
});
