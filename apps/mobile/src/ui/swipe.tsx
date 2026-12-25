// Swiping a row to the side, as in Mail: what one does with it most waits behind it.

import { type ReactNode, useRef } from "react";
import { type ColorValue, Pressable, StyleSheet, Text } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import type { SFSymbol } from "sf-symbols-typescript";
import { Icon } from "./list";
import { C } from "./theme";

export interface SwipeAction {
	title: string;
	icon: SFSymbol;
	/** Dark enough for white text in both modes. */
	color: ColorValue;
	run: () => void;
}

const WIDTH = 92;
/** Past this the actions stay open. */
const THRESHOLD = 44;

export function Swipe({
	left,
	right,
	children,
}: {
	/** Behind the left edge, for a swipe to the right: only where that is not "back". */
	left?: SwipeAction[];
	right?: SwipeAction[];
	children: ReactNode;
}) {
	const row = useRef<SwipeableMethods>(null);
	const side = (actions?: SwipeAction[]) =>
		actions?.length
			? () =>
					actions.map((a) => (
						<Pressable
							accessibilityLabel={a.title}
							accessibilityRole="button"
							key={a.title}
							onPress={() => {
								row.current?.close();
								a.run();
							}}
							style={[styles.action, { backgroundColor: a.color }]}
						>
							<Icon color="#fff" name={a.icon} size={21} />
							<Text numberOfLines={2} style={styles.text}>
								{a.title}
							</Text>
						</Pressable>
					))
			: undefined;
	if (!left?.length && !right?.length) return children;
	return (
		<Swipeable
			childrenContainerStyle={styles.row}
			friction={1.4}
			leftThreshold={THRESHOLD}
			overshootLeft={false}
			overshootRight={false}
			ref={row}
			renderLeftActions={side(left)}
			renderRightActions={side(right)}
			rightThreshold={THRESHOLD}
		>
			{children}
		</Swipeable>
	);
}

const styles = StyleSheet.create({
	row: { backgroundColor: C.card },
	action: { alignItems: "center", gap: 4, justifyContent: "center", width: WIDTH },
	text: {
		color: "#fff",
		fontSize: 13,
		fontWeight: "500",
		paddingHorizontal: 6,
		textAlign: "center",
	},
});
