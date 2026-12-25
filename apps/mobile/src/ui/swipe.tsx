// Swiping a row to the side, as in Mail: what one does with it most waits behind it. The row is a
// horizontal scroll view that snaps open, so iOS itself decides between scrolling the list, opening
// the row and going back.

import { type ReactNode, useRef } from "react";
import {
	type ColorValue,
	Pressable,
	ScrollView,
	type ScrollViewInstance,
	StyleSheet,
	Text,
	useWindowDimensions,
	View,
} from "react-native";
import type { SFSymbol } from "sf-symbols-typescript";
import { Icon } from "./list";
import { GUTTER } from "./theme";

export interface SwipeAction {
	title: string;
	icon: SFSymbol;
	/** Dark enough for white text in both modes. */
	color: ColorValue;
	run: () => void;
}

const WIDTH = 92;

/** Closes the row that is open: only one is at a time. */
let closeOpen: (() => void) | null = null;

export function Swipe({
	left = [],
	right = [],
	children,
}: {
	/** Behind the left edge, for a swipe to the right: only where that is not "back". */
	left?: SwipeAction[];
	/** Behind the right edge, the last one outermost. */
	right?: SwipeAction[];
	children: ReactNode;
}) {
	const width = useWindowDimensions().width - 2 * GUTTER;
	const row = useRef<ScrollViewInstance>(null);
	const closed = left.length * WIDTH;
	const close = () => row.current?.scrollTo({ x: closed, animated: true });
	const latest = useRef(close);
	latest.current = close;
	const mine = useRef(() => latest.current()).current;
	if (!left.length && !right.length) return children;
	const actions = (list: SwipeAction[]) =>
		list.map((a) => (
			<Pressable
				key={a.title}
				onPress={() => {
					close();
					a.run();
				}}
				style={[styles.action, { backgroundColor: a.color }]}
			>
				<Icon color="#fff" name={a.icon} size={21} />
				<Text numberOfLines={2} style={styles.text}>
					{a.title}
				</Text>
			</Pressable>
		));
	// VoiceOver finds the same actions in the row's menu
	return (
		<ScrollView
			bounces={false}
			contentInsetAdjustmentBehavior="never"
			contentOffset={{ x: closed, y: 0 }}
			decelerationRate="fast"
			directionalLockEnabled
			horizontal
			onScrollBeginDrag={() => {
				if (closeOpen !== mine) closeOpen?.();
				closeOpen = mine;
			}}
			ref={row}
			scrollsToTop={false}
			showsHorizontalScrollIndicator={false}
			snapToOffsets={[0, closed, closed + right.length * WIDTH]}
			style={styles.row}
		>
			<View accessibilityElementsHidden style={styles.actions}>
				{actions(left)}
			</View>
			<View style={{ width }}>{children}</View>
			<View accessibilityElementsHidden style={styles.actions}>
				{actions(right)}
			</View>
		</ScrollView>
	);
}

const styles = StyleSheet.create({
	row: { flexGrow: 0 },
	actions: { flexDirection: "row" },
	action: { alignItems: "center", gap: 4, justifyContent: "center", width: WIDTH },
	text: {
		color: "#fff",
		fontSize: 13,
		fontWeight: "500",
		paddingHorizontal: 6,
		textAlign: "center",
	},
});
