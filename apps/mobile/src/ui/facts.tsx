// What one wants to know about an entry at first sight, under its title: status, due date and the
// chosen options as buttons that open their menu, what holds it up, and longer texts such as a
// summary. All properties wait behind "Details".

import { Button, Host, Menu, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import {
	buttonBorderShape,
	buttonStyle,
	controlSize,
	lineLimit,
	pickerStyle,
	tag,
	tint,
} from "@expo/ui/swift-ui/modifiers";
import type { Index } from "@orbis/core/graph";
import { fmtShortDate } from "@orbis/core/i18n";
import { type Item, type PropDef, todayISO, type Value } from "@orbis/core/model";
import {
	blockingProps,
	dueOf,
	dueProp,
	isDone,
	isSingle,
	isStatusProp,
	statusOf,
	statusProp,
	visibleProps,
} from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import type { SFSymbol } from "sf-symbols-typescript";
import { lang, t, titleOf } from "../lib/i18n";
import { quickDates, setDue } from "./actions";
import { itemHref, Ring, StatusSymbol } from "./item";
import { Icon } from "./list";
import { ACCENT, C, palPlain } from "./theme";

const GREY = { light: "#6b6760", dark: "#a8a29a" };
const RED = { light: "#d1453b", dark: "#f06b60" };
/** Longer texts are read, not looked up: they stand below the buttons as a paragraph. */
export const LONG_TEXT = 40;
const LINES = 4;

/** A button in the shape of a chip that opens a menu. */
export function MenuChip({
	label,
	symbol,
	color,
	children,
}: {
	label: string;
	symbol: SFSymbol;
	color?: string;
	children: ReactNode;
}) {
	const dark = useColorScheme() === "dark";
	return (
		<Host matchContents>
			<Menu
				label={label}
				modifiers={[
					buttonStyle("bordered"),
					buttonBorderShape("capsule"),
					controlSize("regular"),
					tint(color ?? (dark ? GREY.dark : GREY.light)),
					lineLimit(1),
				]}
				systemImage={symbol}
			>
				{children}
			</Menu>
		</Host>
	);
}

/** The options of a menu with a tick at the chosen one. */
export function Options({
	value,
	options,
	onChange,
}: {
	value: string;
	options: { id: string; name: string }[];
	onChange: (id: string) => void;
}) {
	return (
		<Picker
			modifiers={[pickerStyle("inline")]}
			onSelectionChange={(v: string) => onChange(v)}
			selection={value}
		>
			{options.map((o) => (
				<SwiftText key={o.id} modifiers={[tag(o.id)]}>
					{o.name}
				</SwiftText>
			))}
		</Picker>
	);
}

interface FactsProps {
	item: Item;
	ix: Index;
	repo: Repo;
	space: string;
	tab: string;
	/** Whether the card with all properties is open below. */
	open: boolean;
	onOpen: (open: boolean) => void;
}

export function Facts({ item, ix, repo, space, tab, open, onOpen }: FactsProps) {
	const dark = useColorScheme() === "dark";
	const schema = ix.schemaOf(item);
	if (!schema) return null;
	const set = (p: PropDef, value: Value | null) => {
		void Haptics.selectionAsync();
		repo.ownStep(() => repo.setProp(item.id, p.id, value));
	};
	const status = statusOf(item, schema);
	const statusDef = statusProp(schema);
	const due = dueProp(schema);
	const day = dueOf(item, schema);
	const done = isDone(item, schema);
	const overdue = !done && !!day && day.slice(0, 10) < todayISO();
	const today = day?.slice(0, 10) === todayISO();
	const picks = schema.properties.filter(
		(p) => p.kind === "select" && isSingle(p) && !isStatusProp(schema, p) && item.props[p.id],
	);
	const progress = ix.progressOf(item);
	const accent = dark ? ACCENT.dark : ACCENT.light;
	const statusColor =
		status?.group === "done"
			? palPlain("green", dark)
			: status?.group === "active"
				? accent
				: undefined;
	return (
		<>
			<View style={styles.chips}>
				{statusDef && status && (
					<MenuChip
						color={statusColor}
						label={status.option.name}
						symbol={StatusSymbol[status.group]}
					>
						<Options
							onChange={(id) => set(statusDef, id)}
							options={statusDef.options ?? []}
							value={status.option.id}
						/>
					</MenuChip>
				)}
				{due && (
					<MenuChip
						color={overdue ? (dark ? RED.dark : RED.light) : today && !done ? accent : undefined}
						label={day ? (today ? t("time.today") : fmtShortDate(lang, day)) : due.name}
						symbol="calendar"
					>
						{quickDates().map((d) => (
							<Button
								key={d.label}
								label={d.label}
								onPress={() => setDue(repo, item, due.id, d.day)}
							/>
						))}
						<Button
							label={t("mobile.due.pick")}
							onPress={() => {
								if (!day) setDue(repo, item, due.id, todayISO());
								onOpen(true);
							}}
							systemImage="calendar"
						/>
						{day ? (
							<Button
								label={t("mobile.due.none")}
								onPress={() => setDue(repo, item, due.id, null)}
								systemImage="xmark"
							/>
						) : null}
					</MenuChip>
				)}
				{picks.map((p) => {
					const option = p.options?.find((o) => o.id === item.props[p.id]);
					if (!option) return null;
					return (
						<MenuChip
							color={option.color ? palPlain(option.color, dark) : undefined}
							key={p.id}
							label={option.name}
							symbol="tag"
						>
							<Options
								onChange={(id) => set(p, id || null)}
								options={[
									...(p.options ?? []),
									...(p.default ? [] : [{ id: "", name: t("props.empty") }]),
								]}
								value={option.id}
							/>
						</MenuChip>
					);
				})}
				{progress && progress.total > 0 && (
					<View
						accessibilityLabel={`${progress.done}/${progress.total}`}
						accessible
						style={styles.progress}
					>
						<Ring color={accent} share={progress.done / progress.total} size={22} />
						<Text style={styles.progressText}>
							{progress.done}/{progress.total}
						</Text>
					</View>
				)}
				{visibleProps(item, schema, ix).length > 0 && (
					<Pressable
						accessibilityRole="button"
						accessibilityState={{ expanded: open }}
						hitSlop={6}
						onPress={() => onOpen(!open)}
						style={({ pressed }) => [styles.details, pressed && { opacity: 0.5 }]}
					>
						<Text style={styles.detailsText}>{t("mobile.details")}</Text>
						<Icon color={C.accent} name={open ? "chevron.up" : "chevron.down"} size={11} />
					</Pressable>
				)}
			</View>
			<Blockers item={item} ix={ix} space={space} tab={tab} />
			{!open &&
				schema.properties
					.filter((p) => p.kind === "text" && !p.blocks)
					.map((p) => {
						const v = item.props[p.id];
						return typeof v === "string" && v.length > LONG_TEXT ? (
							<Paragraph key={p.id} text={v} />
						) : null;
					})}
		</>
	);
}

/** "Blocked by …", "Waiting for …": only while it holds the entry up. */
function Blockers({ item, ix, space, tab }: Pick<FactsProps, "item" | "ix" | "space" | "tab">) {
	const schema = ix.schemaOf(item);
	if (isDone(item, schema)) return null;
	return blockingProps(schema).map((p) => {
		if (p.kind !== "relation") {
			const v = item.props[p.id];
			return typeof v === "string" && v.trim() ? (
				<View key={p.id} style={styles.blocker}>
					<Icon color={C.warn} name="hourglass" size={17} />
					<Text style={styles.blockerText}>
						{p.name} <Text style={styles.blockerWhat}>{v.trim()}</Text>
					</Text>
				</View>
			) : null;
		}
		const open = ix
			.items(ix.relValues(item, { ...p, symmetric: false }))
			.filter((x) => !isDone(x, ix.schemaOf(x)));
		return open.map((x) => (
			<Pressable
				accessibilityRole="link"
				key={`${p.id}/${x.id}`}
				onPress={() => router.push(itemHref(tab, space, x.id))}
				style={({ pressed }) => [styles.blocker, pressed && { opacity: 0.5 }]}
			>
				<Icon color={C.warn} name="exclamationmark.octagon" size={17} />
				<Text numberOfLines={2} style={styles.blockerText}>
					{p.name} <Text style={styles.blockerWhat}>{titleOf(x)}</Text>
				</Text>
			</Pressable>
		));
	});
}

/** A few lines; a tap shows the rest. */
function Paragraph({ text }: { text: string }) {
	const [all, setAll] = useState(false);
	return (
		<Text
			numberOfLines={all ? undefined : LINES}
			onPress={() => setAll(!all)}
			style={styles.paragraph}
		>
			{text}
		</Text>
	);
}

const styles = StyleSheet.create({
	chips: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
	progress: {
		alignItems: "center",
		flexDirection: "row",
		gap: 6,
		height: 34,
		paddingHorizontal: 4,
	},
	progressText: { color: C.secondary, fontSize: 15, fontVariant: ["tabular-nums"] },
	details: {
		alignItems: "center",
		flexDirection: "row",
		gap: 5,
		height: 34,
		paddingHorizontal: 6,
	},
	detailsText: { color: C.accent, fontSize: 15 },
	blocker: { alignItems: "center", flexDirection: "row", gap: 8, marginTop: 8, minHeight: 28 },
	blockerText: { color: C.secondary, flex: 1, fontSize: 15 },
	blockerWhat: { color: C.label, fontWeight: "500" },
	paragraph: { color: C.secondary, fontSize: 16, lineHeight: 22, marginTop: 10 },
});
