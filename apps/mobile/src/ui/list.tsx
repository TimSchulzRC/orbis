// Inset grouped lists as in iOS's own apps: sections of rounded cards, rows with an icon, a title,
// details on the right and separators that start at the text.

import { SymbolView } from "expo-symbols";
import {
	Children,
	Fragment,
	isValidElement,
	type ReactNode,
	type Ref,
	useEffect,
	useState,
} from "react";
import {
	type ColorValue,
	Keyboard,
	PlatformColor,
	Pressable,
	RefreshControl,
	ScrollView,
	type ScrollViewInstance,
	type ScrollViewProps,
	StyleSheet,
	Text,
	View,
	type ViewStyle,
} from "react-native";
import type { SFSymbol } from "sf-symbols-typescript";
import { closeOpenRow } from "../lib/openrow";
import { C, GUTTER, RADIUS } from "./theme";

/**
 * How much of the screen the keyboard covers. For scroll views under a transparent header instead
 * of automaticallyAdjustKeyboardInsets: React Native then scrolls to an offset it clamps without the
 * header's inset, and the page jumps under the navigation bar as soon as a field gets focus.
 */
export function useKeyboardHeight(): number {
	const [height, setHeight] = useState(0);
	useEffect(() => {
		const change = Keyboard.addListener("keyboardWillChangeFrame", (e) =>
			setHeight(Math.max(0, e.endCoordinates.height)),
		);
		const hide = Keyboard.addListener("keyboardWillHide", () => setHeight(0));
		return () => {
			change.remove();
			hide.remove();
		};
	}, []);
	return height;
}

/** A scrolling page under a native header: large titles collapse with it. */
export function Screen({
	children,
	onRefresh,
	refreshing = false,
	keyboard = false,
	ref,
	...rest
}: ScrollViewProps & {
	ref?: Ref<ScrollViewInstance>;
	onRefresh?: () => void;
	refreshing?: boolean;
	/** Room below the content for the keyboard, for pages with text fields. */
	keyboard?: boolean;
}) {
	const covered = useKeyboardHeight();
	const bottom = keyboard ? covered : 0;
	return (
		<ScrollView
			contentContainerStyle={styles.content}
			contentInset={{ bottom }}
			contentInsetAdjustmentBehavior="automatic"
			keyboardDismissMode="interactive"
			keyboardShouldPersistTaps="handled"
			onScrollBeginDrag={closeOpenRow}
			ref={ref}
			refreshControl={
				onRefresh ? <RefreshControl onRefresh={onRefresh} refreshing={refreshing} /> : undefined
			}
			scrollIndicatorInsets={{ bottom }}
			style={styles.screen}
			{...rest}
		>
			{children}
		</ScrollView>
	);
}

export function Section({
	title,
	footer,
	prominent,
	action,
	children,
	style,
}: {
	title?: ReactNode;
	/** A button at the right of the title, such as "+". */
	action?: { icon: SFSymbol; label: string; onPress: () => void };
	footer?: ReactNode;
	/** A content section ("Due", "Running") with a big title, not a settings group. */
	prominent?: boolean;
	children: ReactNode;
	style?: ViewStyle;
}) {
	const rows = Children.toArray(children).filter(Boolean);
	if (!rows.length) return null;
	return (
		<View style={[styles.section, style]}>
			{title !== undefined && (
				<View style={[styles.head, prominent && styles.prominentHead]}>
					<Text accessibilityRole="header" style={prominent ? styles.prominent : styles.header}>
						{title}
					</Text>
					{action && (
						<Pressable
							accessibilityLabel={action.label}
							accessibilityRole="button"
							hitSlop={12}
							onPress={action.onPress}
							style={({ pressed }) => pressed && { opacity: 0.5 }}
						>
							<Icon color={C.accent} name={action.icon} size={20} />
						</Pressable>
					)}
				</View>
			)}
			<View style={styles.card}>
				{rows.map((row, i) => (
					<Fragment key={isValidElement(row) && row.key != null ? row.key : i}>
						{i > 0 && (
							<View style={[styles.separator, !hasIcon(rows[i - 1]) && styles.plainSeparator]} />
						)}
						{row}
					</Fragment>
				))}
			</View>
			{footer !== undefined && <Text style={styles.footer}>{footer}</Text>}
		</View>
	);
}

/** As in iOS, a row's separator starts at its text: after the icon, or at the edge without one. */
function hasIcon(row: ReactNode): boolean {
	return !(
		isValidElement<{ icon?: ReactNode }>(row) &&
		row.type === Row &&
		row.props.icon === undefined
	);
}

export function Icon({
	name,
	color = C.secondary,
	size = 22,
}: {
	name: SFSymbol;
	color?: ColorValue;
	size?: number;
}) {
	return (
		<SymbolView
			// a sign for the eye: VoiceOver would read the symbol's name
			accessibilityElementsHidden
			name={name}
			resizeMode="scaleAspectFit"
			size={size}
			style={{ width: size, height: size }}
			tintColor={color}
			type="hierarchical"
		/>
	);
}

export function Row({
	icon,
	title,
	subtitle,
	detail,
	right,
	chevron,
	onPress,
	onLongPress,
	destructive,
	titleLines = 1,
	subtitleLines = 2,
	indent = 0,
	accessibilityLabel,
}: {
	icon?: ReactNode;
	title: ReactNode;
	subtitle?: ReactNode;
	detail?: ReactNode;
	right?: ReactNode;
	chevron?: boolean;
	onPress?: () => void;
	onLongPress?: () => void;
	destructive?: boolean;
	titleLines?: number;
	subtitleLines?: number;
	/** Moves the content in, for a row inside another one. */
	indent?: number;
	accessibilityLabel?: string;
}) {
	const body = (
		<View style={[styles.row, indent > 0 && { paddingLeft: GUTTER + indent }]}>
			{icon !== undefined && <View style={styles.icon}>{icon}</View>}
			<View style={styles.texts}>
				<Text
					numberOfLines={titleLines}
					style={[
						styles.title,
						destructive && { color: C.red },
						!!onPress && destructive && styles.center,
					]}
				>
					{title}
				</Text>
				{subtitle !== undefined && subtitle !== "" && (
					<Text numberOfLines={subtitleLines} style={styles.subtitle}>
						{subtitle}
					</Text>
				)}
			</View>
			{detail !== undefined && detail !== "" && (
				<Text numberOfLines={1} style={styles.detail}>
					{detail}
				</Text>
			)}
			{right}
			{chevron && <Icon color={C.tertiary} name="chevron.right" size={13} />}
		</View>
	);
	if (!onPress && !onLongPress) return body;
	return (
		<Pressable
			accessibilityLabel={accessibilityLabel}
			accessibilityRole="button"
			onLongPress={onLongPress}
			onPress={onPress}
			style={({ pressed }) => pressed && styles.pressed}
		>
			{body}
		</Pressable>
	);
}

/** Centred in an empty page: a symbol, a line and an explanation. */
export function Empty({ symbol, title, text }: { symbol: SFSymbol; title: string; text?: string }) {
	return (
		<View style={styles.empty}>
			<Icon color={C.tertiary} name={symbol} size={44} />
			<Text style={styles.emptyTitle}>{title}</Text>
			{text ? <Text style={styles.emptyText}>{text}</Text> : null}
		</View>
	);
}

const styles = StyleSheet.create({
	screen: { flex: 1, backgroundColor: C.background },
	content: { paddingBottom: 48 },
	section: { marginTop: 22, marginHorizontal: GUTTER },
	head: {
		alignItems: "center",
		flexDirection: "row",
		gap: 12,
		justifyContent: "space-between",
		marginBottom: 7,
		marginHorizontal: GUTTER,
	},
	prominentHead: { marginBottom: 10, marginLeft: 4 },
	header: { color: C.secondary, flexShrink: 1, fontSize: 15, fontWeight: "600" },
	prominent: { color: C.label, flexShrink: 1, fontSize: 22, fontWeight: "700" },
	footer: { color: C.secondary, fontSize: 13, marginHorizontal: GUTTER, marginTop: 7 },
	card: {
		backgroundColor: C.card,
		borderCurve: "continuous",
		borderRadius: RADIUS,
		overflow: "hidden",
	},
	separator: {
		backgroundColor: C.separator,
		height: StyleSheet.hairlineWidth,
		marginLeft: 58,
	},
	plainSeparator: { marginLeft: GUTTER },
	row: {
		alignItems: "center",
		flexDirection: "row",
		gap: 12,
		minHeight: 52,
		paddingHorizontal: GUTTER,
		paddingVertical: 10,
	},
	pressed: { backgroundColor: PlatformColor("systemGray5") },
	icon: { alignItems: "center", justifyContent: "center", width: 30 },
	texts: { flex: 1, gap: 2 },
	title: { color: C.label, fontSize: 17 },
	center: { textAlign: "center" },
	subtitle: { color: C.secondary, fontSize: 14 },
	detail: { color: C.secondary, fontSize: 15, maxWidth: "45%" },
	empty: { alignItems: "center", gap: 10, paddingHorizontal: 40, paddingTop: 90 },
	emptyTitle: { color: C.label, fontSize: 20, fontWeight: "600", textAlign: "center" },
	emptyText: { color: C.secondary, fontSize: 15, textAlign: "center" },
});
