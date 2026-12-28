// A line at the bottom that says what just happened, with "Undo": on the phone an action works at
// once instead of asking first, and one tap takes it back.

import * as Haptics from "expo-haptics";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../lib/i18n";
import { C, GUTTER } from "./theme";

const SHOWN_MS = 6000;
/** Above the tab bar or the page's toolbar. */
const ABOVE_BAR = 60;

interface Toast {
	id: number;
	text: string;
	undo?: () => void;
}

let current: Toast | null = null;
let nextId = 1;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
	listeners.add(l);
	return () => void listeners.delete(l);
};
function show(toast: Toast | null) {
	current = toast;
	for (const l of listeners) l();
}

export function toast(text: string, undo?: () => void) {
	show({ id: nextId++, text, undo });
	AccessibilityInfo.announceForAccessibility(text);
}

export function ToastHost() {
	const shown = useSyncExternalStore(subscribe, () => current);
	const { bottom } = useSafeAreaInsets();
	const visible = useRef(new Animated.Value(0)).current;
	useEffect(() => {
		if (!shown) return;
		visible.setValue(0);
		Animated.timing(visible, { toValue: 1, duration: 180, useNativeDriver: true }).start();
		const timer = setTimeout(() => current === shown && show(null), SHOWN_MS);
		return () => clearTimeout(timer);
	}, [shown, visible]);
	if (!shown) return null;
	return (
		<Animated.View
			key={shown.id}
			style={[
				styles.toast,
				{
					bottom: bottom + ABOVE_BAR,
					opacity: visible,
					transform: [
						{ translateY: visible.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
					],
				},
			]}
		>
			<Text numberOfLines={shown.undo && 2} style={styles.text}>
				{shown.text}
			</Text>
			{shown.undo && (
				<Pressable
					accessibilityRole="button"
					hitSlop={14}
					onPress={() => {
						void Haptics.selectionAsync();
						show(null);
						shown.undo?.();
					}}
				>
					<Text style={styles.undo}>{t("triage.undo")}</Text>
				</Pressable>
			)}
		</Animated.View>
	);
}

const styles = StyleSheet.create({
	toast: {
		alignItems: "center",
		backgroundColor: C.toast,
		borderCurve: "continuous",
		borderRadius: 18,
		flexDirection: "row",
		gap: 14,
		left: GUTTER,
		minHeight: 50,
		paddingHorizontal: 18,
		paddingVertical: 12,
		position: "absolute",
		right: GUTTER,
	},
	text: { color: "#fff", flex: 1, fontSize: 15 },
	undo: { color: "#f0b040", fontSize: 15, fontWeight: "600" },
});
