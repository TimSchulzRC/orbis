// Every update of an entry and of what lies below it, newest first, each in full.

import { updateFeed } from "@orbis/core/updates";
import type { Repo } from "@orbis/sync";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Alert, FlatList, Pressable, StyleSheet, View } from "react-native";
import { useRepo } from "../../../../../lib/hooks";
import { t, titleOf } from "../../../../../lib/i18n";
import { useTab } from "../../../../../ui/item";
import { Empty } from "../../../../../ui/list";
import { UpdateText } from "../../../../../ui/page";
import { SpaceGone } from "../../../../../ui/status";
import { C, GUTTER, RADIUS } from "../../../../../ui/theme";
import { toast } from "../../../../../ui/toast";

export default function UpdatesPage() {
	const { space, id } = useLocalSearchParams<{ space: string; id: string }>();
	const repo = useRepo(space);
	if (!repo) return <SpaceGone />;
	return <Feed id={id} repo={repo} space={space} />;
}

function Feed({ space, id, repo }: { space: string; id: string; repo: Repo }) {
	const tab = useTab();
	const ix = repo.index();
	const item = repo.get(id);
	if (!item) return <Empty symbol="questionmark.circle" title={t("item.missing")} />;
	return (
		<>
			<Stack.Screen options={{ title: titleOf(item) }} />
			<Stack.Toolbar placement="bottom">
				<Stack.Toolbar.Spacer />
				<Stack.Toolbar.Button
					onPress={() => router.push({ pathname: "/new", params: { mode: "update", space, id } })}
					variant="prominent"
				>
					{t("updates.newOne")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<FlatList
				contentContainerStyle={styles.content}
				contentInsetAdjustmentBehavior="automatic"
				data={updateFeed(ix, id)}
				keyExtractor={(e) => `${e.from.id}/${e.u.id}`}
				ListEmptyComponent={<Empty symbol="text.bubble" title={t("updates.empty")} />}
				renderItem={({ item: entry }) => (
					<Pressable
						accessible={false}
						onLongPress={() =>
							Alert.alert(t("updates.deleteAsk"), undefined, [
								{ text: t("cancel"), style: "cancel" },
								{
									text: t("updates.deleteYes"),
									style: "destructive",
									onPress: () => {
										let back: (() => void) | undefined;
										repo.ownStep(() => {
											back = repo.removeUpdate(entry.from.id, entry.u.id);
										});
										toast(t("updates.deleted"), back);
									},
								},
							])
						}
					>
						<View style={styles.card}>
							<UpdateText entry={entry} ix={ix} page={id} repo={repo} space={space} tab={tab} />
						</View>
					</Pressable>
				)}
				style={styles.list}
			/>
		</>
	);
}

const styles = StyleSheet.create({
	list: { backgroundColor: C.background, flex: 1 },
	content: { gap: 12, padding: GUTTER },
	card: {
		backgroundColor: C.card,
		borderCurve: "continuous",
		borderRadius: RADIUS,
		padding: GUTTER,
	},
});
