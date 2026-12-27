// The text as Markdown source over the whole page, saved while typing. A bar above the keyboard
// writes what its keys hide (checkbox, list, heading, bold, a link to a page), Return goes on with
// a list, and after "[[" the bar offers pages to link.

import { mergeText } from "@orbis/core/diff";
import type { Item } from "@orbis/core/model";
import { recentlyChanged } from "@orbis/core/today";
import type { Repo } from "@orbis/sync";
import * as Haptics from "expo-haptics";
import { Stack } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useRef, useState } from "react";
import {
	Alert,
	Keyboard,
	KeyboardAvoidingView,
	Pressable,
	ScrollView,
	StyleSheet,
	Text,
	TextInput,
	type TextInputInstance,
	View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SFSymbol } from "sf-symbols-typescript";
import { t, titleOf } from "../lib/i18n";
import {
	closeLink,
	continueList,
	type Edit,
	openLink,
	type Sel,
	toggleLines,
	wrap,
	writeBody,
} from "../lib/text";
import { Icon, useKeyboardHeight } from "./list";
import { lookOf } from "./look";
import { TooNew } from "./status";
import { C, GUTTER } from "./theme";

const SAVE_MS = 600;
const PAGES = 12;
const SETTLE_MS = 30;
const KEYBOARD_MS = 350;

export function BodyEditor({
	id,
	repo,
	at,
	onDone,
}: {
	id: string;
	repo: Repo;
	/** Where the caret starts: the end of what was tapped, else the end of the text. */
	at?: number;
	onDone: () => void;
}) {
	const item = repo.get(id);
	const body = item?.body ?? "";
	const [text, setText] = useState(body);
	const saved = useRef(body);
	const latest = useRef(text);
	latest.current = text;
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const open = useRef(true);
	/**
	 * `saved` is the text the draft started from. Changed elsewhere meanwhile (another device, an
	 * agent), the draft's own edits go onto that text instead of replacing it.
	 */
	const asking = useRef(false);
	/** Too far apart to merge: the user keeps one of the two (the other stays in the history). */
	const choose = (next: string, current: string) => {
		if (asking.current) return;
		asking.current = true;
		const settle = (text: string) => {
			asking.current = false;
			saved.current = text;
			latest.current = text;
			if (text !== repo.get(id)?.body) writeBody(repo, id, text);
			if (open.current) setText(text);
		};
		Alert.alert(t("mobile.clash.title"), t("mobile.clash.body"), [
			{ text: t("mobile.clash.mine"), onPress: () => settle(next) },
			{ text: t("mobile.clash.theirs"), onPress: () => settle(current) },
		]);
	};
	const save = (next: string) => {
		if (timer.current) clearTimeout(timer.current);
		timer.current = null;
		if (next === saved.current || asking.current || repo.readOnly) return;
		const current = repo.get(id)?.body ?? "";
		const merged = mergeText(saved.current, next, current);
		if (merged === undefined) return choose(next, current);
		saved.current = merged;
		latest.current = merged; // closing right after (Done) must not save the draft over it
		if (merged !== current) writeBody(repo, id, merged);
		if (merged !== next && open.current) setText(merged);
	};
	// a change from elsewhere arrives while nothing is unsaved here: take it
	useEffect(() => {
		if (body !== saved.current && latest.current === saved.current) {
			saved.current = body;
			setText(body);
		}
	}, [body]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: saves once, when the editor goes
	useEffect(
		() => () => {
			open.current = false;
			save(latest.current);
		},
		[],
	);

	const start = Math.min(at ?? body.length, body.length);
	const sel = useRef<Sel>({ start, end: start });
	// set only to move the caret (at the start, after a button): left to the text view otherwise
	const [put, setPut] = useState<Sel | undefined>({ start, end: start });
	const [link, setLink] = useState<{ start: number; query: string } | null>(null);
	const change = (next: string) => {
		latest.current = next;
		setText(next);
		if (timer.current) clearTimeout(timer.current);
		timer.current = setTimeout(() => save(next), SAVE_MS);
	};
	const apply = (edit: Edit) => {
		change(edit.text);
		sel.current = edit.sel;
		setPut(edit.sel);
		setLink(edit.sel.start === edit.sel.end ? openLink(edit.text, edit.sel.start) : null);
	};
	const press = (edit: (text: string, sel: Sel) => Edit) => {
		void Haptics.selectionAsync();
		apply(edit(latest.current, sel.current));
	};
	const finish = () => {
		save(latest.current);
		onDone();
	};
	const top = useHeaderHeight();
	const { bottom } = useSafeAreaInsets();
	const keyboard = useKeyboardHeight();
	const field = useRef<TextInputInstance>(null);
	const shown = keyboard > 0;
	// the keyboard has taken its room: a caret at the lower end would now lie behind it
	useEffect(() => {
		if (!shown) return;
		const timer = setTimeout(() => {
			const { start, end } = sel.current;
			field.current?.setSelection(start, end);
		}, KEYBOARD_MS);
		return () => clearTimeout(timer);
	}, [shown]);
	return (
		<>
			<Stack.Screen options={{ title: item ? titleOf(item) : "" }} />
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button onPress={finish} variant="done">
					{t("mobile.done")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			{/* The text view scrolls itself and keeps the caret in view, as in Notes. In a ScrollView
			    with keyboard insets the focus pushed the text up under the navigation bar. */}
			<KeyboardAvoidingView behavior="padding" style={styles.editor}>
				{/* the server was updated while writing: the text can still be copied */}
				{repo.readOnly && (
					<View style={{ marginTop: top }}>
						<TooNew repos={[repo]} />
					</View>
				)}
				<TextInput
					autoFocus
					editable={!repo.readOnly}
					multiline
					onChangeText={(next) => {
						const listed = continueList(latest.current, next, sel.current);
						change(next);
						// after the text view has settled: set at once, it keeps its own text and only takes
						// the caret. Typed on meanwhile, the line stays as it is.
						if (listed)
							setTimeout(() => open.current && latest.current === next && apply(listed), SETTLE_MS);
					}}
					onSelectionChange={(e) => {
						const now = e.nativeEvent.selection;
						sel.current = now;
						if (put) setPut(undefined);
						setLink(now.start === now.end ? openLink(latest.current, now.start) : null);
					}}
					placeholder={t("mobile.writeHere")}
					placeholderTextColor={C.placeholder}
					ref={field}
					selection={put}
					selectionColor={C.accent}
					style={[
						styles.input,
						{ paddingTop: repo.readOnly ? 8 : top + 8, paddingBottom: keyboard ? 16 : bottom + 24 },
					]}
					value={text}
				/>
				{keyboard > 0 && !repo.readOnly && (
					<View style={styles.bar}>
						{link ? (
							<Pages
								id={id}
								onPick={(x) =>
									press((text, now) =>
										closeLink(text, now.start, link.start, repo.index().linkTarget(x)),
									)
								}
								query={link.query}
								repo={repo}
							/>
						) : (
							<>
								<Key
									icon="checklist"
									label={t("mobile.format.task")}
									onPress={() => press((x, s) => toggleLines(x, s, "task"))}
								/>
								<Key
									icon="list.bullet"
									label={t("mobile.format.list")}
									onPress={() => press((x, s) => toggleLines(x, s, "bullet"))}
								/>
								<Key
									icon="number"
									label={t("mobile.format.heading")}
									onPress={() => press((x, s) => toggleLines(x, s, "heading"))}
								/>
								<Key
									icon="bold"
									label={t("mobile.format.bold")}
									onPress={() => press((x, s) => wrap(x, s, "**"))}
								/>
								<Key
									icon="link"
									label={t("mobile.format.link")}
									onPress={() =>
										press((x, s) => ({
											text: `${x.slice(0, s.end)}[[${x.slice(s.end)}`,
											sel: { start: s.end + 2, end: s.end + 2 },
										}))
									}
								/>
								<View style={styles.space} />
							</>
						)}
						<Key
							icon="keyboard.chevron.compact.down"
							label={t("mobile.format.hide")}
							onPress={() => Keyboard.dismiss()}
						/>
					</View>
				)}
			</KeyboardAvoidingView>
		</>
	);
}

function Key({ icon, label, onPress }: { icon: SFSymbol; label: string; onPress: () => void }) {
	return (
		<Pressable
			accessibilityLabel={label}
			accessibilityRole="button"
			onPress={onPress}
			style={({ pressed }) => [styles.key, pressed && { opacity: 0.4 }]}
		>
			<Icon color={C.label} name={icon} size={22} />
		</Pressable>
	);
}

/** Pages to link: what the search finds for the typed title, before that the last edited. */
function Pages({
	id,
	query,
	repo,
	onPick,
}: {
	id: string;
	query: string;
	repo: Repo;
	onPick: (item: Item) => void;
}) {
	const ix = repo.index();
	const q = query.trim();
	const found = (q ? repo.search(q, PAGES) : recentlyChanged(ix, PAGES)).filter((x) => x.id !== id);
	return (
		<ScrollView
			contentContainerStyle={styles.pages}
			horizontal
			keyboardShouldPersistTaps="always"
			showsHorizontalScrollIndicator={false}
			style={styles.space}
		>
			{found.length === 0 && <Text style={styles.none}>{t("mobile.noResults")}</Text>}
			{found.map((x) => {
				const look = lookOf(x, ix);
				return (
					<Pressable
						accessibilityRole="button"
						key={x.id}
						onPress={() => onPick(x)}
						style={({ pressed }) => [styles.page, pressed && { opacity: 0.5 }]}
					>
						<Icon color={look.color} name={look.symbol} size={15} />
						<Text numberOfLines={1} style={styles.pageText}>
							{titleOf(x)}
						</Text>
					</Pressable>
				);
			})}
		</ScrollView>
	);
}

const styles = StyleSheet.create({
	editor: { backgroundColor: C.plain, flex: 1 },
	input: {
		color: C.label,
		flex: 1,
		fontSize: 17,
		lineHeight: 25,
		paddingHorizontal: GUTTER + 4,
	},
	bar: {
		alignItems: "center",
		backgroundColor: C.background,
		borderTopColor: C.separator,
		borderTopWidth: StyleSheet.hairlineWidth,
		flexDirection: "row",
		height: 48,
		paddingHorizontal: 6,
	},
	key: { alignItems: "center", height: 48, justifyContent: "center", width: 50 },
	space: { flex: 1 },
	pages: { alignItems: "center", gap: 8, paddingHorizontal: 8 },
	page: {
		alignItems: "center",
		backgroundColor: C.card,
		borderRadius: 17,
		flexDirection: "row",
		gap: 6,
		height: 34,
		maxWidth: 240,
		paddingHorizontal: 12,
	},
	pageText: { color: C.label, flexShrink: 1, fontSize: 15 },
	none: { color: C.secondary, fontSize: 15 },
});
