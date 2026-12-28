// An entry's properties as a settings-style card: the name on the left, a native control on the
// right (SwiftUI menu pickers, the compact date picker, a switch, text fields). The page opens it
// with "Details"; what counts at first sight stands above it (facts.tsx).

import { DatePicker, Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { datePickerStyle, labelsHidden, pickerStyle, tag, tint } from "@expo/ui/swift-ui/modifiers";
import { dateOf, dayOf, timeOf, todayISO } from "@orbis/core/date";
import type { Index } from "@orbis/core/graph";
import { fmtDate, fmtPercent, fmtShortDate } from "@orbis/core/i18n";
import { numberText, parseNumber } from "@orbis/core/input";
import { type Item, optionNames, type PropDef, type Value } from "@orbis/core/model";
import { optionIds, visibleProps } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
	ActionSheetIOS,
	Linking,
	Pressable,
	StyleSheet,
	Switch,
	Text,
	TextInput,
	useColorScheme,
	View,
} from "react-native";
import { lang, t, titleOf } from "../lib/i18n";
import { LONG_TEXT } from "./facts";
import { itemHref, Ring } from "./item";
import { Icon, Row, Section } from "./list";
import { ACCENT, C, GUTTER, palHex } from "./theme";

interface Props {
	item: Item;
	ix: Index;
	repo: Repo;
	space: string;
	tab: string;
}

/** Every property of the entry, and at the foot when it was made and changed. */
export function Properties({ item, ix, repo, space, tab }: Props) {
	const schema = ix.schemaOf(item);
	if (!schema) return null;
	const set = (p: PropDef, value: Value | null) => {
		void Haptics.selectionAsync();
		repo.ownStep(() => repo.setProp(item.id, p.id, value));
	};
	return (
		<Section footer={madeAndChanged(item)}>
			{visibleProps(item, schema, ix).map((p) => {
				const value = item.props[p.id];
				if (p.kind === "text" && typeof value === "string" && value.length > LONG_TEXT)
					return (
						<View key={p.id} style={styles.long}>
							<Text style={styles.longName}>{p.name}</Text>
							<Field long onSave={(text) => set(p, text.trim() || null)} value={value} />
						</View>
					);
				return (
					<Row
						key={p.id}
						right={
							<Control
								item={item}
								ix={ix}
								onChange={(v) => set(p, v)}
								prop={p}
								space={space}
								tab={tab}
							/>
						}
						title={<Text style={styles.name}>{p.name}</Text>}
					/>
				);
			})}
		</Section>
	);
}

const LONG_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

function madeAndChanged(item: Item): string {
	const long = (ts: number) => fmtDate(lang, dateOf(ts), LONG_DATE);
	return `${t("page.editedOn", { date: long(item.updated) })} · ${t("page.createdOn", { date: long(item.created) })}`;
}

function Control({
	prop,
	item,
	ix,
	onChange,
	space,
	tab,
}: {
	prop: PropDef;
	item: Item;
	ix: Index;
	onChange: (v: Value | null) => void;
	space: string;
	tab: string;
}) {
	const value = item.props[prop.id];
	switch (prop.kind) {
		case "status":
			return <Choice onChange={onChange} prop={prop} value={value} />;
		case "select":
			return prop.multiple ? (
				<Multi onChange={onChange} prop={prop} value={value} />
			) : (
				<Choice onChange={onChange} prop={prop} value={value} />
			);
		case "date":
			return <DateField onChange={onChange} prop={prop} value={value} />;
		case "checkbox":
			return <Switch onValueChange={(on) => onChange(on || null)} value={value === true} />;
		case "number":
			return (
				<Field
					keyboardType="decimal-pad"
					onSave={(text) => onChange(text.trim() ? (parseNumber(lang, text) ?? null) : null)}
					value={typeof value === "number" ? numberText(lang, value) : ""}
				/>
			);
		case "url":
			return (
				<View style={styles.inline}>
					<Field
						keyboardType="url"
						onSave={(text) => onChange(text.trim() || null)}
						value={typeof value === "string" ? value : ""}
					/>
					{typeof value === "string" && value && (
						<Pressable hitSlop={8} onPress={() => void Linking.openURL(value)}>
							<Icon color={C.accent} name="arrow.up.right.square" size={20} />
						</Pressable>
					)}
				</View>
			);
		case "text":
			return (
				<Field
					onSave={(text) => onChange(text.trim() || null)}
					value={typeof value === "string" ? value : ""}
				/>
			);
		case "relation": {
			const targets = ix.items(ix.relValues(item, prop));
			if (!targets.length) return <Text style={styles.value}>{t("props.empty")}</Text>;
			return (
				<Pressable
					onPress={() => {
						if (targets.length === 1) return router.push(itemHref(tab, space, targets[0]!.id));
						ActionSheetIOS.showActionSheetWithOptions(
							{
								options: [...targets.map((x) => titleOf(x)), t("cancel")],
								cancelButtonIndex: targets.length,
							},
							(i) => {
								const x = targets[i];
								if (x) router.push(itemHref(tab, space, x.id));
							},
						);
					}}
					style={styles.relation}
				>
					<Text numberOfLines={2} style={[styles.value, { color: C.accent }]}>
						{targets.map((x) => titleOf(x)).join(", ")}
					</Text>
				</Pressable>
			);
		}
		case "computed": {
			if (prop.computed?.fn === "count")
				return (
					<Text style={styles.value}>{String(ix.countDescendants(item.id, prop.computed.of))}</Text>
				);
			const p = ix.progress(item.id, prop.computed?.of);
			if (!p.total) return <Text style={styles.value}>{t("props.empty")}</Text>;
			return (
				<View style={styles.inline}>
					<Text style={styles.value}>
						{p.done}/{p.total} · {fmtPercent(lang, p.done / p.total)}
					</Text>
					<Ring color={palHex(ix.schemaOf(item)?.color)} share={p.done / p.total} size={24} />
				</View>
			);
		}
		default:
			return <Text style={styles.value}>{String(value ?? t("props.empty"))}</Text>;
	}
}

/** One option: SwiftUI's menu picker. A status or a select with a default is never empty. */
function Choice({
	prop,
	value,
	onChange,
}: {
	prop: PropDef;
	value: Value | undefined;
	onChange: (v: Value | null) => void;
}) {
	const dark = useColorScheme() === "dark";
	const options = prop.options ?? [];
	const current =
		typeof value === "string" && options.some((o) => o.id === value) ? value : (prop.default ?? "");
	const clearable = prop.kind !== "status" && !prop.default;
	return (
		<Host matchContents>
			<Picker
				modifiers={[pickerStyle("menu"), tint(dark ? ACCENT.dark : ACCENT.light)]}
				onSelectionChange={(v: string) => onChange(v === "" ? null : v)}
				selection={current}
			>
				{clearable && <SwiftText modifiers={[tag("")]}>{t("props.empty")}</SwiftText>}
				{options.map((o) => (
					<SwiftText key={o.id} modifiers={[tag(o.id)]}>
						{o.name}
					</SwiftText>
				))}
			</Picker>
		</Host>
	);
}

/** Several options: an action sheet adds or removes one at a time. */
function Multi({
	prop,
	value,
	onChange,
}: {
	prop: PropDef;
	value: Value | undefined;
	onChange: (v: Value | null) => void;
}) {
	const options = prop.options ?? [];
	const ids = optionIds(value);
	const names = value === undefined ? [] : optionNames(prop, value);
	return (
		<Pressable
			onPress={() =>
				ActionSheetIOS.showActionSheetWithOptions(
					{
						title: prop.name,
						options: [
							...options.map((o) => (ids.includes(o.id) ? `✓ ${o.name}` : o.name)),
							t("cancel"),
						],
						cancelButtonIndex: options.length,
					},
					(i) => {
						const o = options[i];
						if (!o) return;
						const next = ids.includes(o.id) ? ids.filter((x) => x !== o.id) : [...ids, o.id];
						onChange(next.length ? next : null);
					},
				)
			}
			style={styles.relation}
		>
			<Text numberOfLines={2} style={[styles.value, names.length > 0 && { color: C.accent }]}>
				{names.length ? names.join(", ") : t("props.empty")}
			</Text>
		</Pressable>
	);
}

const pad = (n: number) => String(n).padStart(2, "0");

export function toDate(v: string): Date {
	const [y, m, d] = dayOf(v).split("-").map(Number);
	const [hh, mm] = (timeOf(v) ?? "00:00").split(":").map(Number);
	return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0);
}

export function fromDate(d: Date, withTime: boolean): string {
	const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	return withTime ? `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
}

/** The compact date picker with a button that empties it; a time only when the value has one. */
export function DateButton({
	value,
	onChange,
}: {
	value: string;
	onChange: (v: string | null) => void;
}) {
	const withTime = !!timeOf(value);
	return (
		<View style={styles.inline}>
			<Host matchContents>
				<DatePicker
					displayedComponents={withTime ? ["date", "hourAndMinute"] : ["date"]}
					modifiers={[datePickerStyle("compact"), labelsHidden()]}
					onDateChange={(d) => onChange(fromDate(d, withTime))}
					selection={toDate(value)}
				/>
			</Host>
			<Pressable
				accessibilityLabel={t("props.removeValue")}
				hitSlop={10}
				onPress={() => onChange(null)}
			>
				<Icon color={C.tertiary} name="xmark.circle.fill" size={18} />
			</Pressable>
		</View>
	);
}

/** A date property. Ranges are shown, not edited. */
function DateField({
	prop,
	value,
	onChange,
}: {
	prop: PropDef;
	value: Value | undefined;
	onChange: (v: Value | null) => void;
}) {
	const v = typeof value === "string" ? value : "";
	// a range (start and end) is edited in the web app for now; here it is shown
	if (prop.range || v.includes("/"))
		return !v ? (
			<Text style={styles.value}>{t("props.empty")}</Text>
		) : (
			<Text style={styles.value}>
				{v
					.split("/")
					.map((x) => (x ? fmtShortDate(lang, dayOf(x)) : "…"))
					.join(" – ")}
			</Text>
		);
	if (!v)
		return (
			<Pressable hitSlop={8} onPress={() => onChange(todayISO())}>
				<Text style={[styles.value, { color: C.accent }]}>
					{t("props.set", { name: prop.name })}
				</Text>
			</Pressable>
		);
	return <DateButton onChange={onChange} value={v} />;
}

/** Text that saves when editing ends, also when the page closes over it. */
function Field({
	value,
	onSave,
	keyboardType,
	long = false,
}: {
	value: string;
	onSave: (text: string) => void;
	/** Over the whole width, as many lines as it takes. */
	long?: boolean;
	keyboardType?: "url" | "decimal-pad";
}) {
	const [text, setText] = useState(value);
	const [focused, setFocused] = useState(false);
	useEffect(() => {
		if (!focused) setText(value);
	}, [value, focused]);
	/** Typed and not saved yet. */
	const typed = useRef<string | null>(null);
	const save = () => {
		const next = typed.current;
		typed.current = null;
		if (next !== null && next !== value) onSave(next);
	};
	const latest = useRef(save);
	latest.current = save;
	useEffect(() => () => latest.current(), []);
	return (
		<TextInput
			autoCapitalize={keyboardType === "url" ? "none" : "sentences"}
			autoCorrect={keyboardType !== "url"}
			keyboardType={keyboardType}
			multiline={long}
			onBlur={() => setFocused(false)}
			onChangeText={(next) => {
				typed.current = next;
				setText(next);
			}}
			onEndEditing={save}
			onFocus={() => setFocused(true)}
			placeholder={t("props.empty")}
			placeholderTextColor={C.placeholder}
			returnKeyType="done"
			scrollEnabled={!long}
			selectionColor={C.accent}
			style={long ? styles.longField : styles.field}
			submitBehavior="blurAndSubmit"
			value={text}
		/>
	);
}

const styles = StyleSheet.create({
	name: { color: C.label, fontSize: 17 },
	long: { gap: 4, paddingHorizontal: GUTTER, paddingVertical: 12 },
	longName: { color: C.secondary, fontSize: 14 },
	longField: { color: C.label, fontSize: 17, lineHeight: 23, padding: 0 },
	value: { color: C.secondary, fontSize: 17, textAlign: "right" },
	inline: { alignItems: "center", flexDirection: "row", gap: 8 },
	relation: { flexShrink: 1, maxWidth: "62%" },
	field: {
		color: C.secondary,
		fontSize: 17,
		// half the row: the property's name stays whole ("Zusammenfassung"), the value scrolls
		maxWidth: "50%",
		minWidth: 90,
		padding: 0,
		textAlign: "right",
	},
});
