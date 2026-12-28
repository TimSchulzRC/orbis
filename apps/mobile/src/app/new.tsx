// A sheet to write something down: a new note (into the inbox, or straight as a type), or with
// mode=update an update on an entry, optionally with a new status.

import { Host, Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { pickerStyle, tag, tint } from "@expo/ui/swift-ui/modifiers";
import { statusOf, statusProp } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TextInput, useColorScheme, View } from "react-native";
import { hostOf } from "../lib/api";
import { useRepo, useSpaces } from "../lib/hooks";
import { t, titleOf } from "../lib/i18n";
import { useSession, writeFailures } from "../lib/session";
import { useKeyboardHeight } from "../ui/list";
import { SpaceGone, TooNew } from "../ui/status";
import { C, GUTTER, RADIUS } from "../ui/theme";

const ACCENT = { light: "#be780a", dark: "#f0b040" };
const INBOX = "";

export default function New() {
	const { mode, space, id } = useLocalSearchParams<{
		mode?: string;
		space?: string;
		id?: string;
	}>();
	return mode === "update" && space && id ? <NewUpdate id={id} space={space} /> : <NewNote />;
}

function Choice({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: string;
	options: { id: string; name: string }[];
	onChange: (id: string) => void;
}) {
	const dark = useColorScheme() === "dark";
	return (
		<View style={styles.choice}>
			<Text style={styles.choiceLabel}>{label}</Text>
			<Host matchContents>
				<Picker
					modifiers={[pickerStyle("menu"), tint(dark ? ACCENT.dark : ACCENT.light)]}
					onSelectionChange={(v: string) => onChange(v)}
					selection={value}
				>
					{options.map((o) => (
						<SwiftText key={o.id} modifiers={[tag(o.id)]}>
							{o.name}
						</SwiftText>
					))}
				</Picker>
			</Host>
		</View>
	);
}

function Toolbar({ canSave, onSave }: { canSave: boolean; onSave: () => void }) {
	return (
		<>
			<Stack.Toolbar placement="left">
				<Stack.Toolbar.Button icon="xmark" onPress={() => router.back()}>
					{t("cancel")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button
					disabled={!canSave}
					icon="checkmark"
					onPress={onSave}
					variant="prominent"
				>
					{t("mobile.save")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
		</>
	);
}

/**
 * After saving: closes the sheet unless it was closed meanwhile (back would leave the page below).
 * A change that did not reach the phone's database is still kept in memory and goes to the server
 * once it can: the notice says so, and the sheet closes anyway (saving again would add it twice).
 */
function useDone() {
	const shown = useRef(true);
	useEffect(
		() => () => {
			shown.current = false;
		},
		[],
	);
	return (failed: boolean) => {
		if (failed) {
			void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
			Alert.alert(t("mobile.notSaved"));
		} else void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
		if (shown.current) router.back();
	};
}

function NewNote() {
	const session = useSession();
	const spaces = useSpaces();
	// the workspace the switcher shows, or with all of them the first
	const [spaceId, setSpaceId] = useState(session?.shown ?? spaces[0]?.info.id ?? "");
	const servers = session?.accounts.length ?? 0;
	const space = spaces.find((s) => s.info.id === spaceId) ?? spaces[0];
	const [title, setTitle] = useState("");
	const [body, setBody] = useState("");
	const [type, setType] = useState(INBOX);
	const ix = space?.ix;
	const types = ix ? ix.typesByName().map((x) => x.id) : [];
	// the copy on this phone must be open first, and one this app may write to: else nothing is kept
	const canSave =
		!!space?.repo.status.loaded && !space.repo.readOnly && !!(title.trim() || body.trim());
	const keyboard = useKeyboardHeight();
	const saving = useRef(false);
	const done = useDone();
	const save = async () => {
		if (!space || !canSave || saving.current) return;
		saving.current = true;
		const failures = writeFailures(space.info.id);
		space.repo.ownStep(() =>
			space.repo.create({
				title: title.trim(),
				body: body.trim() ? body : undefined,
				...(type && ix?.types.has(type) ? { type } : {}),
			}),
		);
		await space.repo.saved();
		done(writeFailures(space.info.id) > failures);
	};
	return (
		<>
			<Stack.Screen options={{ title: t("quick.title") }} />
			<Toolbar canSave={canSave} onSave={() => void save()} />
			<ScrollView
				contentContainerStyle={styles.content}
				contentInset={{ bottom: keyboard }}
				contentInsetAdjustmentBehavior="automatic"
				keyboardShouldPersistTaps="handled"
				style={styles.sheet}
			>
				{space && <TooNew repos={[space.repo]} style={styles.notice} />}
				<View style={styles.card}>
					<TextInput
						autoFocus
						multiline
						onChangeText={(v) => setTitle(v.replace(/\n/g, " "))}
						placeholder={t("item.title")}
						placeholderTextColor={C.placeholder}
						scrollEnabled={false}
						selectionColor={C.accent}
						style={styles.title}
						submitBehavior="blurAndSubmit"
						value={title}
					/>
					<View style={styles.separator} />
					<TextInput
						multiline
						onChangeText={setBody}
						placeholder={t("mobile.writeHere")}
						placeholderTextColor={C.placeholder}
						scrollEnabled={false}
						selectionColor={C.accent}
						style={styles.body}
						value={body}
					/>
				</View>
				<View style={styles.card}>
					{spaces.length > 1 && (
						<Choice
							label={t("space.general")}
							onChange={(v) => {
								setSpaceId(v);
								setType(INBOX);
							}}
							options={spaces.map((s) => ({
								id: s.info.id,
								name: servers > 1 ? `${s.info.name} · ${hostOf(s.info.server)}` : s.info.name,
							}))}
							value={space?.info.id ?? ""}
						/>
					)}
					{ix && (
						<Choice
							label={t("triage.type")}
							onChange={setType}
							options={[
								{ id: INBOX, name: t("nav.inbox") },
								...types.map((x) => ({ id: x, name: ix.typeName(x) ?? "" })),
							]}
							value={type}
						/>
					)}
				</View>
			</ScrollView>
		</>
	);
}

const KEEP = "";

function NewUpdate({ space, id }: { space: string; id: string }) {
	const repo = useRepo(space);
	if (!repo) return <SpaceGone />;
	return <Update id={id} repo={repo} space={space} />;
}

function Update({ id, repo, space }: { id: string; repo: Repo; space: string }) {
	const [text, setText] = useState("");
	const [status, setStatus] = useState(KEEP);
	const item = repo.get(id);
	const ix = repo.index();
	const schema = ix.schemaOf(item);
	const prop = statusProp(schema);
	const current = item ? statusOf(item, schema)?.option.id : undefined;
	const keyboard = useKeyboardHeight();
	const canSave = !!text.trim() && !repo.readOnly;
	const saving = useRef(false);
	const done = useDone();
	const save = async () => {
		if (!item || !canSave || saving.current) return;
		saving.current = true;
		const failures = writeFailures(space);
		const option = status !== KEEP && status !== current ? status : undefined;
		repo.ownStep(() =>
			repo.addUpdate(item.id, text.trim(), prop && option ? { prop: prop.id, option } : undefined),
		);
		await repo.saved();
		done(writeFailures(space) > failures);
	};
	return (
		<>
			<Stack.Screen
				options={{
					title: item ? t("updates.titleOf", { title: titleOf(item) }) : t("updates.title"),
				}}
			/>
			<Toolbar canSave={canSave} onSave={() => void save()} />
			<ScrollView
				contentContainerStyle={styles.content}
				contentInset={{ bottom: keyboard }}
				contentInsetAdjustmentBehavior="automatic"
				keyboardShouldPersistTaps="handled"
				style={styles.sheet}
			>
				<TooNew repos={[repo]} style={styles.notice} />
				<View style={styles.card}>
					<TextInput
						autoFocus
						multiline
						onChangeText={setText}
						placeholder={t("updates.placeholder")}
						placeholderTextColor={C.placeholder}
						scrollEnabled={false}
						selectionColor={C.accent}
						style={[styles.body, { minHeight: 140 }]}
						value={text}
					/>
				</View>
				{prop && (
					<View style={styles.card}>
						<Choice
							label={t("updates.status")}
							onChange={setStatus}
							options={[
								{ id: KEEP, name: t("updates.keepStatus") },
								...(prop.options ?? [])
									.filter((o) => o.id !== current)
									.map((o) => ({ id: o.id, name: o.name })),
							]}
							value={status}
						/>
					</View>
				)}
			</ScrollView>
		</>
	);
}

const styles = StyleSheet.create({
	sheet: { backgroundColor: C.background },
	content: { gap: 16, padding: GUTTER },
	notice: { marginHorizontal: 0, marginTop: 0 },
	card: {
		backgroundColor: C.card,
		borderCurve: "continuous",
		borderRadius: RADIUS,
		overflow: "hidden",
	},
	title: {
		color: C.label,
		fontSize: 22,
		fontWeight: "600",
		paddingHorizontal: GUTTER,
		paddingVertical: 14,
	},
	separator: { backgroundColor: C.separator, height: StyleSheet.hairlineWidth, marginLeft: GUTTER },
	body: {
		color: C.label,
		fontSize: 17,
		lineHeight: 24,
		minHeight: 110,
		paddingHorizontal: GUTTER,
		paddingVertical: 12,
	},
	choice: {
		alignItems: "center",
		flexDirection: "row",
		justifyContent: "space-between",
		minHeight: 52,
		paddingHorizontal: GUTTER,
	},
	choiceLabel: { color: C.label, fontSize: 17 },
});
