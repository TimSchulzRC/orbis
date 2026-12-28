// A sheet to write something down: a new entry (a note into the inbox, or with `parent` and `type`
// below a page or in a type's list), or with mode=update an update on an entry, optionally with a new
// status. What it becomes stands in chips right under the title, never behind the keyboard.

import { Button } from "@expo/ui/swift-ui";
import { todayISO } from "@orbis/core/date";
import { dueProp, statusOf, statusProp } from "@orbis/core/traits";
import type { Repo } from "@orbis/sync";
import * as Haptics from "expo-haptics";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
	Alert,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	type TextInputInstance,
	View,
} from "react-native";
import { hostOf } from "../lib/api";
import { dueOn } from "../lib/dates";
import { useRepo, useSpaces } from "../lib/hooks";
import { t, titleOf } from "../lib/i18n";
import { useSession, writeFailures } from "../lib/session";
import { quickDates } from "../ui/actions";
import { MenuChip, Options } from "../ui/facts";
import { StatusSymbol } from "../ui/item";
import { Icon, useKeyboardHeight } from "../ui/list";
import { typeSymbol } from "../ui/look";
import { DateButton } from "../ui/props";
import { SpaceGone, TooNew } from "../ui/status";
import { C, GUTTER, RADIUS } from "../ui/theme";

const INBOX = "";

export default function New() {
	const { mode, space, id, parent, type } = useLocalSearchParams<{
		mode?: string;
		space?: string;
		id?: string;
		parent?: string;
		type?: string;
	}>();
	return mode === "update" && space && id ? (
		<NewUpdate id={id} space={space} />
	) : (
		<NewEntry parent={parent} space={space} type={type} />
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

function NewEntry(from: { space?: string; parent?: string; type?: string }) {
	const session = useSession();
	const spaces = useSpaces();
	// the workspace the switcher shows, or with all of them the first
	const [spaceId, setSpaceId] = useState(from.space ?? session?.shown ?? spaces[0]?.info.id ?? "");
	const servers = session?.accounts.length ?? 0;
	const space = spaces.find((s) => s.info.id === spaceId) ?? spaces[0];
	const [title, setTitle] = useState("");
	const [body, setBody] = useState("");
	const [type, setType] = useState(from.type ?? INBOX);
	const [due, setDue] = useState<string | null>(null);
	const text = useRef<TextInputInstance>(null);
	const ix = space?.ix;
	const types = ix ? ix.typesByName().map((x) => x.id) : [];
	const schema = ix?.types.get(type)?.schema;
	const dueDef = dueProp(schema);
	const parent = from.parent ? ix?.get(from.parent) : undefined;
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
				...(schema ? { type } : {}),
				...(parent ? { parent: parent.id } : {}),
				...(dueDef && due ? { props: { [dueDef.id]: dueOn(undefined, due, dueDef.range) } } : {}),
			}),
		);
		await space.repo.saved();
		done(writeFailures(space.info.id) > failures);
	};
	return (
		<>
			<Stack.Screen
				options={{
					title: schema?.name ?? t("quick.title"),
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
				{space && <TooNew repos={[space.repo]} style={styles.notice} />}
				<View style={styles.card}>
					<TextInput
						autoFocus
						multiline
						onChangeText={(v) => setTitle(v.replace(/\n/g, " "))}
						onSubmitEditing={() => text.current?.focus()}
						placeholder={t("item.title")}
						placeholderTextColor={C.placeholder}
						returnKeyType="next"
						scrollEnabled={false}
						selectionColor={C.accent}
						style={styles.title}
						submitBehavior="submit"
						value={title}
					/>
					<View style={styles.chips}>
						{ix && (
							<MenuChip
								label={schema?.name ?? (parent ? t("kind.note") : t("nav.inbox"))}
								symbol={schema ? typeSymbol(schema) : parent ? "doc.text" : "tray"}
							>
								<Options
									onChange={setType}
									options={[
										{ id: INBOX, name: parent ? t("kind.note") : t("nav.inbox") },
										...types.map((x) => ({ id: x, name: ix.typeName(x) ?? "" })),
									]}
									value={type}
								/>
							</MenuChip>
						)}
						{dueDef &&
							(due ? (
								<DateButton onChange={setDue} value={due} />
							) : (
								<MenuChip label={dueDef.name} symbol="calendar">
									{quickDates().map((d) => (
										<Button key={d.label} label={d.label} onPress={() => setDue(d.day)} />
									))}
									<Button label={t("mobile.due.pick")} onPress={() => setDue(todayISO())} />
								</MenuChip>
							))}
						{parent ? (
							<View style={styles.parent}>
								<Icon name="folder" size={15} />
								<Text numberOfLines={1} style={styles.parentText}>
									{titleOf(parent)}
								</Text>
							</View>
						) : (
							spaces.length > 1 && (
								<MenuChip label={space?.info.name ?? ""} symbol="square.stack.3d.up">
									<Options
										onChange={(v) => {
											setSpaceId(v);
											setType(INBOX);
											setDue(null);
										}}
										options={spaces.map((s) => ({
											id: s.info.id,
											name: servers > 1 ? `${s.info.name} · ${hostOf(s.info.server)}` : s.info.name,
										}))}
										value={space?.info.id ?? ""}
									/>
								</MenuChip>
							)
						)}
					</View>
					<View style={styles.separator} />
					<TextInput
						multiline
						onChangeText={setBody}
						placeholder={t("mobile.writeHere")}
						placeholderTextColor={C.placeholder}
						ref={text}
						scrollEnabled={false}
						selectionColor={C.accent}
						style={styles.body}
						value={body}
					/>
				</View>
			</ScrollView>
		</>
	);
}

const KEEP = "";
const FOCUS_MS = 400;

function NewUpdate({ space, id }: { space: string; id: string }) {
	const repo = useRepo(space);
	if (!repo) return <SpaceGone />;
	return <Update id={id} repo={repo} space={space} />;
}

function Update({ id, repo, space }: { id: string; repo: Repo; space: string }) {
	const [text, setText] = useState("");
	const [status, setStatus] = useState(KEEP);
	const field = useRef<TextInputInstance>(null);
	// once the sheet stands: with the button above it, autoFocus came too early and was lost
	useEffect(() => {
		const timer = setTimeout(() => field.current?.focus(), FOCUS_MS);
		return () => clearTimeout(timer);
	}, []);
	const item = repo.get(id);
	const ix = repo.index();
	const schema = ix.schemaOf(item);
	const prop = statusProp(schema);
	const current = item ? statusOf(item, schema)?.option.id : undefined;
	const chosen = prop?.options?.find((o) => o.id === (status === KEEP ? current : status));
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
					{prop && (
						<View style={[styles.chips, styles.first]}>
							<MenuChip
								label={
									status === KEEP
										? t("updates.keepStatus")
										: t("updates.statusTo", {
												name: prop.options?.find((o) => o.id === status)?.name ?? "",
											})
								}
								symbol={StatusSymbol[chosen?.group ?? "todo"]}
							>
								<Options
									onChange={setStatus}
									options={[
										{ id: KEEP, name: t("updates.keepStatus") },
										...(prop.options ?? []).filter((o) => o.id !== current),
									]}
									value={status}
								/>
							</MenuChip>
						</View>
					)}
					<TextInput
						multiline
						onChangeText={setText}
						placeholder={t("updates.placeholder")}
						placeholderTextColor={C.placeholder}
						ref={field}
						scrollEnabled={false}
						selectionColor={C.accent}
						style={[styles.body, { minHeight: 140 }]}
						value={text}
					/>
				</View>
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
	chips: {
		alignItems: "center",
		flexDirection: "row",
		flexWrap: "wrap",
		gap: 8,
		paddingBottom: 12,
		paddingHorizontal: GUTTER,
	},
	first: { paddingTop: 14 },
	parent: { alignItems: "center", flexDirection: "row", flexShrink: 1, gap: 5, height: 34 },
	parentText: { color: C.secondary, flexShrink: 1, fontSize: 15 },
});
