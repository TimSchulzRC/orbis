// Browse a workspace like the web app's sidebar: what is pinned, unfolding in place down to the page
// one looks for, then every type with its list.
// The switcher at the top left picks the workspace; with all of them, each follows under its name.

import type { Item } from "@orbis/core/model";
import { sidebarGroups, sidebarRoots } from "@orbis/core/placement";
import { isDone } from "@orbis/core/traits";
import { router, Stack } from "expo-router";
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { type Space, useShownSpaces } from "../../../lib/hooks";
import { t } from "../../../lib/i18n";
import { ItemRow, LinkRow, searchHref, typeHref, useTab } from "../../../ui/item";
import { Icon, Screen, Section } from "../../../ui/list";
import { typeSymbol } from "../../../ui/look";
import { SpaceSwitcher } from "../../../ui/spaces";
import { SessionNotice } from "../../../ui/status";
import { C, GUTTER, pal } from "../../../ui/theme";

const INDENT = 18;
/** Deeper rows no longer move in: the titles need the width. */
const DEEPEST = 5;

export default function Browse() {
	const spaces = useShownSpaces();
	const tab = useTab();
	const several = spaces.length > 1;
	return (
		<>
			<Stack.Screen
				options={{
					title: several ? t("mobile.browse") : (spaces[0]?.info.name ?? t("mobile.browse")),
				}}
			/>
			<SpaceSwitcher />
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button icon="magnifyingglass" onPress={() => router.push(searchHref(tab))}>
					{t("nav.search")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<Screen>
				<SessionNotice spaces={spaces} />
				{spaces.map((space) => (
					<Contents key={space.info.id} named={several} space={space} />
				))}
			</Screen>
		</>
	);
}

function Contents({ space, named }: { space: Space; named: boolean }) {
	const tab = useTab();
	const [open, setOpen] = useState(() => new Set<string>());
	const ix = space.ix;
	if (!ix) return null;
	const toggle = (id: string) =>
		setOpen((now) => {
			const next = new Set(now);
			if (!next.delete(id)) next.add(id);
			return next;
		});
	/** The row and, unfolded, those below it. An entry may lie in two places, so rows go by path. */
	const branch = (item: Item, depth: number, above: Set<string>, path = item.id): ReactNode[] => {
		if (above.has(item.id)) return [];
		const below = sidebarGroups(item.id, ix).flatMap((g) => g.items);
		const unfolded = open.has(item.id);
		const inside = new Set(above).add(item.id);
		return [
			<View key={path} style={{ paddingLeft: Math.min(depth, DEEPEST) * INDENT }}>
				<ItemRow
					item={item}
					ix={ix}
					repo={space.repo}
					right={
						below.length > 0 && (
							<Pressable
								accessibilityLabel={unfolded ? t("below.close") : t("below.open")}
								accessibilityRole="button"
								accessibilityState={{ expanded: unfolded }}
								hitSlop={{ top: 14, bottom: 14, left: 8, right: 16 }}
								onPress={() => toggle(item.id)}
								style={styles.fold}
							>
								<Text style={styles.count}>{below.length}</Text>
								<Icon
									color={C.accent}
									name={unfolded ? "chevron.down" : "chevron.right"}
									size={14}
								/>
							</Pressable>
						)
					}
					space={space.info.id}
					status={false}
				/>
			</View>,
			...(unfolded ? below.flatMap((c) => branch(c, depth + 1, inside, `${path}/${c.id}`)) : []),
		];
	};
	return (
		<>
			{named && <Text style={styles.name}>{space.info.name}</Text>}
			<Section title={t("place.pinned")}>
				{sidebarRoots(ix).flatMap((item) => branch(item, 0, new Set()))}
			</Section>
			<Section title={t("nav.types")}>
				{ix.typesInOrder().map((type) => {
					const open = ix
						.itemsOfType(type.id)
						.filter((i) => !i.deleted && !isDone(i, type.schema)).length;
					return (
						<LinkRow
							chevron
							detail={open ? String(open) : undefined}
							href={typeHref(tab, space.info.id, type.id)}
							icon={<Icon color={pal(type.schema.color)} name={typeSymbol(type.schema)} />}
							key={type.id}
							title={ix.typePlural(type.id)}
						/>
					);
				})}
			</Section>
		</>
	);
}

const styles = StyleSheet.create({
	fold: {
		alignItems: "center",
		flexDirection: "row",
		gap: 8,
		minWidth: 44,
		justifyContent: "flex-end",
	},
	count: { color: C.secondary, fontSize: 15, fontVariant: ["tabular-nums"] },
	name: {
		color: C.label,
		fontSize: 22,
		fontWeight: "700",
		marginHorizontal: GUTTER + 4,
		marginTop: 30,
	},
});
