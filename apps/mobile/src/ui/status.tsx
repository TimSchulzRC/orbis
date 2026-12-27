// Above the lists: a server no longer takes this phone's sign-in (sign in again), a workspace's data
// are newer than the app (reading only), or the first sync still runs.

import type { Repo } from "@orbis/sync";
import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { hostOf } from "../lib/api";
import type { Space } from "../lib/hooks";
import { t } from "../lib/i18n";
import { useSession } from "../lib/session";
import { Empty, Icon } from "./list";
import { C, GUTTER, RADIUS } from "./theme";

/** A page of a workspace the account no longer has. */
export function SpaceGone() {
	return <Empty symbol="folder.badge.questionmark" title={t("app.noSpace")} />;
}

/** What an empty page waits for: this phone's own copy, else the server. */
function waitingFor(spaces: Space[]) {
	if (spaces.some((s) => !s.repo.status.loaded)) return "app.opening";
	return spaces.some((s) => s.repo.status.online) ? "sync.catchingUp" : "sync.reconnecting";
}

/**
 * A newer app wrote data in one of these workspaces, or its server speaks a newer format: this app
 * reads them and writes nothing (Repo.change) until it is updated.
 */
export function TooNew({ repos, style }: { repos: Repo[]; style?: ViewStyle }) {
	if (!repos.some((r) => r.readOnly)) return null;
	return (
		<View style={[styles.card, style]}>
			<Icon color={C.warn} name="lock.fill" size={20} />
			<Text style={[styles.text, styles.texts]}>{t("format.tooNewDesktop")}</Text>
		</View>
	);
}

export function SessionNotice({ spaces }: { spaces: Space[] }) {
	return (
		<>
			<TooNew repos={spaces.map((s) => s.repo)} />
			<SyncNotice spaces={spaces} />
		</>
	);
}

function SyncNotice({ spaces }: { spaces: Space[] }) {
	const session = useSession();
	const lost = session?.accounts.filter((a) => a.lost) ?? [];
	if (lost.length)
		return lost.map((a) => (
			<Pressable
				key={a.server}
				onPress={() => router.push({ pathname: "/reauth", params: { server: a.server } })}
				style={styles.card}
			>
				<Icon color={C.red} name="exclamationmark.triangle.fill" size={20} />
				<View style={styles.texts}>
					<Text style={styles.title}>{t("account.lostTitle")}</Text>
					<Text style={styles.text}>{t("account.lost", { server: hostOf(a.server) })}</Text>
				</View>
				<Icon color={C.tertiary} name="chevron.right" size={13} />
			</Pressable>
		));
	const loading = spaces.some((s) => !s.ix && !s.repo.status.synced);
	if (!loading) return null;
	return (
		<View style={styles.loading}>
			<ActivityIndicator />
			<Text style={styles.text}>{t(waitingFor(spaces))}</Text>
		</View>
	);
}

const styles = StyleSheet.create({
	card: {
		alignItems: "center",
		backgroundColor: C.card,
		borderCurve: "continuous",
		borderRadius: RADIUS,
		flexDirection: "row",
		gap: 12,
		marginHorizontal: GUTTER,
		marginTop: 16,
		padding: GUTTER,
	},
	texts: { flex: 1, gap: 2 },
	title: { color: C.label, fontSize: 17, fontWeight: "600" },
	text: { color: C.secondary, fontSize: 15 },
	loading: {
		alignItems: "center",
		flexDirection: "row",
		gap: 10,
		justifyContent: "center",
		marginTop: 24,
	},
});
