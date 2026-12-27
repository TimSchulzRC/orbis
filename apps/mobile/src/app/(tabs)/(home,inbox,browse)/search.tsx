// Full-text search over the workspaces the switcher shows, on this phone (offline too), behind the
// magnifying glass at the top of each tab. It opens with the keyboard up; before typing it lists
// what was edited last.

import { fmtRelative } from "@orbis/core/i18n";
import { snippet } from "@orbis/core/search";
import { recentlyChanged } from "@orbis/core/today";
import { Stack, useNavigation } from "expo-router";
import type { NativeStackNavigationProp } from "expo-router/native-stack";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet } from "react-native";
import type { SearchBarCommands } from "react-native-screens";
import { useShownSpaces } from "../../../lib/hooks";
import { lang, t } from "../../../lib/i18n";
import { ItemRow, placeOf } from "../../../ui/item";
import { Empty, Screen, Section } from "../../../ui/list";
import { lookOf } from "../../../ui/look";

const LIMIT = 40;
const RECENT = 15;

export default function Search() {
	const spaces = useShownSpaces();
	const [q, setQ] = useState("");
	const bar = useRef<SearchBarCommands>(null);
	const navigation = useNavigation<NativeStackNavigationProp<Record<string, undefined>>>();
	// the field takes focus once the page has slid in (before that iOS has not placed it yet), and
	// only then: back from a hit, the list stays in view. A hit opens with the field still active,
	// and UIKit would hand it the keyboard again on the way back, so it lets go when a page covers it.
	useEffect(() => {
		const off = navigation.addListener("transitionEnd", (e) => {
			if (e.data.closing) return;
			off();
			bar.current?.focus();
		});
		const covered = navigation.addListener("blur", () => bar.current?.blur());
		return () => {
			off();
			covered();
		};
	}, [navigation]);
	const query = q.trim();
	const several = spaces.length > 1;
	const hits = query
		? spaces.flatMap((space) =>
				space.ix ? space.repo.search(query, LIMIT).map((item) => ({ space, item })) : [],
			)
		: spaces
				.flatMap((space) =>
					space.ix ? recentlyChanged(space.ix, RECENT).map((item) => ({ space, item })) : [],
				)
				.sort((a, b) => b.item.updated - a.item.updated)
				.slice(0, RECENT);
	// right after a start the texts are still being indexed: more hits may come
	const ready = spaces.every((space) => space.repo.searchReady);
	return (
		<>
			<Stack.Screen options={{ title: t("nav.search") }} />
			{/* the bar stays while searching, with "back" at its left */}
			<Stack.SearchBar
				autoCapitalize="none"
				hideNavigationBar={false}
				hideWhenScrolling={false}
				onCancelButtonPress={() => setQ("")}
				onChangeText={(e) => setQ(e.nativeEvent.text)}
				placeholder={t("nav.searchPlaceholder")}
				ref={bar}
			/>
			<Screen>
				{query && !hits.length && ready && (
					<Empty symbol="magnifyingglass" title={t("mobile.noResults")} />
				)}
				<Section prominent title={query ? undefined : t("today.recentTitle")}>
					{hits.map(({ space, item }) => {
						const ix = space.ix!;
						const where = [lookOf(item, ix).kind, placeOf(item, ix), several ? space.info.name : ""]
							.filter(Boolean)
							.join(" · ");
						const text = query ? snippet(item.body, query, 90).replace(/\s+/g, " ").trim() : "";
						return (
							<ItemRow
								detail={query ? undefined : fmtRelative(lang, item.updated)}
								item={item}
								ix={ix}
								key={`${space.info.id}/${item.id}`}
								repo={space.repo}
								space={space.info.id}
								status={false}
								subtitle={[where, text].filter(Boolean).join("\n")}
							/>
						);
					})}
				</Section>
				{query && !ready && <ActivityIndicator style={styles.more} />}
			</Screen>
		</>
	);
}

const styles = StyleSheet.create({ more: { marginTop: 24 } });
