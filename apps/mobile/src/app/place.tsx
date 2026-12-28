// "Put it in…": choose the page an entry belongs under. First what the entry itself suggests (an
// agent's proposal, pages it mentions, similar ones), then pinned pages and those with entries below
// them; the search finds every page.

import type { Item } from "@orbis/core/model";
import { canPlaceIn } from "@orbis/core/placement";
import { type PlaceReason, placeSuggestions } from "@orbis/core/suggest";
import type { Repo } from "@orbis/sync";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { useRepo } from "../lib/hooks";
import { t, titleOf } from "../lib/i18n";
import { place } from "../ui/actions";
import { Empty, Icon, Row, Screen, Section } from "../ui/list";
import { lookOf } from "../ui/look";
import { SpaceGone } from "../ui/status";
import { C, GUTTER } from "../ui/theme";

const LIMIT = 60;

export default function Place() {
	const { space, id } = useLocalSearchParams<{ space: string; id: string }>();
	const repo = useRepo(space);
	if (!repo) return <SpaceGone />;
	return <Places id={id} repo={repo} />;
}

function Places({ id, repo }: { id: string; repo: Repo }) {
	const [q, setQ] = useState("");
	const ix = repo.index();
	const item = repo.get(id);
	// once: they would change under the finger while other entries sync
	const [suggestions] = useState(() =>
		item ? placeSuggestions(item, ix, (words, limit) => repo.search(words, limit)) : [],
	);
	if (!item) return <Empty symbol="questionmark.circle" title={t("item.missing")} />;
	const query = q.trim().toLowerCase();
	const suggested = query ? [] : suggestions;
	const pages = ix.live
		.filter(
			(x) =>
				x.kind === "note" &&
				x.id !== id &&
				canPlaceIn(item, x, ix) &&
				(!query || titleOf(x).toLowerCase().includes(query)),
		)
		.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated - a.updated);
	// where things already lie is where one sorts to; the search finds every other page
	const used = query ? [] : pages.filter((x) => x.pinned || ix.childrenOf(x.id).length);
	const candidates = (used.length ? used : pages).slice(0, LIMIT);
	const choose = (parent: Item) => {
		if (place(repo, item, parent)) router.back();
	};
	const row = (x: Item, reason?: PlaceReason) => {
		const look = lookOf(x, ix);
		return (
			<Row
				detail={reason && t(`picker.reason.${reason}`)}
				icon={<Icon color={look.color} name={look.symbol} />}
				key={x.id}
				onPress={() => choose(x)}
				subtitle={ix.pathText(ix.ancestors(x.id).slice(-2)) || look.kind}
				title={titleOf(x)}
				titleLines={2}
			/>
		);
	};
	return (
		<>
			<Stack.Screen options={{ title: t("triage.placeIn") }} />
			<Stack.Toolbar placement="left">
				<Stack.Toolbar.Button icon="xmark" onPress={() => router.back()}>
					{t("cancel")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<Screen keyboard>
				<View style={styles.search}>
					<Icon color={C.secondary} name="magnifyingglass" size={17} />
					<TextInput
						autoCorrect={false}
						clearButtonMode="while-editing"
						onChangeText={setQ}
						placeholder={t("nav.searchPlaceholder")}
						placeholderTextColor={C.placeholder}
						selectionColor={C.accent}
						style={styles.input}
						value={q}
					/>
				</View>
				<Section title={t("picker.suggested")}>
					{suggested.map((s) => row(ix.get(s.id)!, s.reason))}
				</Section>
				<Section title={suggested.length ? t("mobile.places") : undefined}>
					{candidates.map((x) => row(x))}
				</Section>
				{!candidates.length && !suggested.length && (
					<Empty symbol="magnifyingglass" title={t("mobile.noResults")} />
				)}
			</Screen>
		</>
	);
}

const styles = StyleSheet.create({
	search: {
		alignItems: "center",
		backgroundColor: C.fill,
		borderRadius: 12,
		flexDirection: "row",
		gap: 8,
		marginHorizontal: GUTTER,
		marginTop: 8,
		paddingHorizontal: 10,
	},
	input: { color: C.label, flex: 1, fontSize: 17, height: 40, padding: 0 },
});
