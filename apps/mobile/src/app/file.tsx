// A file of a workspace in full: PDF, image, Office and text documents as iOS shows them, with the
// share sheet to save it or hand it to another app.

import { router, Stack, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Share, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import { localFile } from "../lib/files";
import { useRepo } from "../lib/hooks";
import { t, titleOf } from "../lib/i18n";
import { fileAccess } from "../lib/session";
import { Empty } from "../ui/list";
import { C } from "../ui/theme";

export default function FileView() {
	const { space, id } = useLocalSearchParams<{ space: string; id: string }>();
	const item = useRepo(space)?.get(id);
	const file = item?.file;
	const hash = file?.hash;
	const top = useHeaderHeight();
	const [uri, setUri] = useState<string | null>(null);
	const [failed, setFailed] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the content is its hash
	useEffect(() => {
		if (!file) return;
		let shown = true;
		localFile(space, file, fileAccess(space)).then(
			(got) => shown && setUri(got),
			() => shown && setFailed(true),
		);
		return () => {
			shown = false;
		};
	}, [space, hash]);
	return (
		<>
			<Stack.Screen options={{ title: item ? titleOf(item) : "" }} />
			<Stack.Toolbar placement="left">
				<Stack.Toolbar.Button icon="xmark" onPress={() => router.back()}>
					{t("review.close")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button
					disabled={!uri}
					icon="square.and.arrow.up"
					onPress={() => uri && void Share.share({ url: uri })}
				>
					{t("mobile.share")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<View style={styles.page}>
				{failed || !file ? (
					<Empty
						symbol="icloud.slash"
						text={failed ? t("mobile.fileOffline") : undefined}
						title={failed ? t("mobile.fileFailed") : t("item.missing")}
					/>
				) : uri ? (
					<WebView
						allowFileAccess
						allowingReadAccessToURL={uri}
						// a document is read, never run
						javaScriptEnabled={false}
						onShouldStartLoadWithRequest={(req) => {
							if (req.url.startsWith("file:") || req.url === "about:blank") return true;
							if (req.navigationType === "click") void Linking.openURL(req.url);
							return false;
						}}
						originWhitelist={["*"]}
						source={{ uri }}
						startInLoadingState
						style={[styles.page, { marginTop: top }]}
					/>
				) : (
					<ActivityIndicator style={styles.wait} />
				)}
			</View>
		</>
	);
}

const styles = StyleSheet.create({
	page: { backgroundColor: C.plain, flex: 1 },
	wait: { marginTop: 160 },
});
