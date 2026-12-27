// An image file of the workspace, in a text and on its own page. A tap shows it in full.

import type { Item } from "@orbis/core/model";
import { router } from "expo-router";
import { Image, Pressable, StyleSheet } from "react-native";
import { titleOf } from "../lib/i18n";
import { fileAccess } from "../lib/session";
import { C } from "./theme";

/** Taller images are cut, so the text goes on in sight. */
const TALLEST = 0.75;

export const openFile = (space: string, id: string) =>
	router.push({ pathname: "/file", params: { space, id } });

export function FileImage({ item, space }: { item: Item; space: string }) {
	const access = fileAccess(space);
	const { file } = item;
	if (!file || !access) return null;
	const ratio = file.width && file.height ? file.width / file.height : 4 / 3;
	return (
		<Pressable
			accessibilityLabel={titleOf(item)}
			accessibilityRole="imagebutton"
			onPress={() => openFile(space, item.id)}
		>
			<Image
				resizeMode="cover"
				source={{
					uri: `${access.base}/blobs/${file.display ?? file.hash}`,
					headers: access.headers,
				}}
				style={[styles.image, { aspectRatio: Math.max(TALLEST, ratio) }]}
			/>
		</Pressable>
	);
}

const styles = StyleSheet.create({
	image: { backgroundColor: C.fill, borderRadius: 14, width: "100%" },
});
