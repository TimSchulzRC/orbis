// An entry's page. At the top what one needs at first sight: where it lies, its title, status, date
// and what holds it up. Something one works on then shows its newest update and what is to do, before
// its text; a note starts with the text. What one does next waits in the bar at the bottom
// (pagebar.tsx), the rest in the menu at the top. A tap into the text edits it there.

import { dateOf } from "@orbis/core/date";
import { fmtBytes, fmtRecent, fmtShortDate } from "@orbis/core/i18n";
import { type Item, META_TYPE } from "@orbis/core/model";
import { isInInbox } from "@orbis/core/placement";
import type { Repo } from "@orbis/sync";
import { router, Stack, useIsPreview, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	Pressable,
	type ScrollViewInstance,
	Share,
	StyleSheet,
	Text,
	TextInput,
	View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRepo } from "../../../../../lib/hooks";
import { lang, t, titleOf } from "../../../../../lib/i18n";
import { moveInbox, trash, write } from "../../../../../ui/actions";
import { BodyEditor } from "../../../../../ui/editor";
import { Facts } from "../../../../../ui/facts";
import { FileImage, openFile } from "../../../../../ui/image";
import { canDelete, inboxAction, typeHref, useTab } from "../../../../../ui/item";
import { Empty, Icon, Row, Screen, Section } from "../../../../../ui/list";
import { lookOf, typeSymbol } from "../../../../../ui/look";
import { type HeadingAt, headingsOf, Markdown } from "../../../../../ui/markdown";
import { Below, isWork, LatestUpdate, Mentions, Path } from "../../../../../ui/page";
import { hasBar, PageBar } from "../../../../../ui/pagebar";
import { Properties } from "../../../../../ui/props";
import { SpaceGone, TooNew } from "../../../../../ui/status";
import { C, GUTTER } from "../../../../../ui/theme";

/** The parts after the text, in the table of contents next to its headings. */
const BELOW = -1;
const LINKS = -2;
/** A text longer than this hides what stands below it: the table of contents then leads there. */
const LONG = 1500;
/** A longer title is set smaller: it says what to do, and the rest should stay in sight. */
const LONG_TITLE = 45;
/** The page's bar above the home indicator. */
const BAR = 52;
/** Of a file's text only this much: the file itself is one tap away. */
const FILE_TEXT = 6000;

export default function ItemPage() {
	const { space, id, edit } = useLocalSearchParams<{ space: string; id: string; edit?: string }>();
	const repo = useRepo(space);
	if (!repo) return <SpaceGone />;
	return <Page edit={edit} id={id} repo={repo} space={space} />;
}

function Page({ space, id, edit, repo }: { space: string; id: string; edit?: string; repo: Repo }) {
	const tab = useTab();
	// the page as a long press preview: no title or toolbar to set (it would change the list's)
	const preview = useIsPreview();
	const [editing, setEditing] = useState<{ at?: number } | null>(edit === "1" ? {} : null);
	const [details, setDetails] = useState(false);
	const [scrolled, setScrolled] = useState(false);
	const scroll = useRef<ScrollViewInstance>(null);
	const top = useHeaderHeight();
	const { bottom } = useSafeAreaInsets();
	/** Where the page is scrolled to, also to come back there from the editor. */
	const at = useRef({ y: -top, back: false, height: 0, content: 0 });
	const [from, setFrom] = useState<{ x: number; y: number }>();
	const startEditing = (caret?: number) => {
		at.current.back = true;
		setEditing({ at: caret });
		setFrom({ x: 0, y: at.current.y });
	};
	/** Where the text and the parts after it stand; the headings count from the text. */
	const places = useRef({ text: 0, headings: new Map<number, number>() });
	const ix = repo.index();
	const item = repo.get(id);
	const body = item?.kind === "note" ? item.body : "";
	const headings = useMemo(() => headingsOf(body), [body]);
	if (!item)
		return (
			<>
				<Stack.Screen options={{ title: "" }} />
				<Empty
					symbol={repo.status.synced ? "questionmark.circle" : "icloud.and.arrow.down"}
					title={repo.status.synced ? t("item.missing") : t("item.loading")}
				/>
			</>
		);
	if (editing)
		return <BodyEditor at={editing.at} id={id} onDone={() => setEditing(null)} repo={repo} />;

	const props = { item, ix, repo, space, tab };
	const isType = item.type === META_TYPE;
	const canWrite = !repo.readOnly;
	const work = isWork(item, ix);
	const editable = item.kind === "note" && !isType && !item.deleted && canWrite;
	const shallow = Math.min(6, ...headings.map((h) => h.level));
	const after: HeadingAt[] =
		headings.length > 2 || body.length > LONG
			? [
					...(ix.childrenOf(id).length
						? [{ level: shallow, text: t("below.title"), block: BELOW }]
						: []),
					...(ix.backlinks(id).length
						? [{ level: shallow, text: t("item.linkedFrom"), block: LINKS }]
						: []),
				]
			: [];
	const goTo = ({ block }: HeadingAt) => {
		const { text, headings } = places.current;
		const y = headings.get(block);
		if (y === undefined) return;
		const { content, height } = at.current;
		// React Native itself would stop above the bar: it does not count its room at the end
		const end = Math.max(-top, content - height + bottom + BAR);
		scroll.current?.scrollTo({
			y: Math.min((block < 0 ? 0 : text) + y - top - 8, end),
			animated: true,
		});
	};
	const mark = (block: number) => (e: { nativeEvent: { layout: { y: number } } }) =>
		void places.current.headings.set(block, e.nativeEvent.layout.y);
	return (
		<>
			{!preview && (
				<>
					<Stack.Screen options={{ title: scrolled ? titleOf(item) : "" }} />
					<PageMenu {...props} />
					{hasBar(item) && (
						<PageBar
							{...props}
							headings={[...headings, ...after]}
							onEdit={() => startEditing()}
							onHeading={goTo}
							onOpen={item.file ? () => openFile(space, id) : undefined}
						/>
					)}
				</>
			)}
			<Screen
				contentOffset={from}
				keyboard
				onContentSizeChange={(_, h) => {
					at.current.content = h;
					if (!at.current.back) return;
					at.current.back = false;
					scroll.current?.scrollTo({ y: at.current.y, animated: false });
				}}
				onLayout={(e) => {
					at.current.height = e.nativeEvent.layout.height;
				}}
				onScroll={(e) => {
					const { y } = e.nativeEvent.contentOffset;
					if (!at.current.back) at.current.y = y;
					setScrolled(y + top > 70);
				}}
				ref={scroll}
				scrollEventThrottle={64}
				scrollToOverflowEnabled
			>
				<TooNew repos={[repo]} />
				<View style={[styles.head, preview && styles.preview]}>
					<Path {...props} />
					<TitleField id={id} repo={repo} title={item.title} />
					<Meta {...props} />
					<Facts {...props} onOpen={setDetails} open={details} />
				</View>
				{item.deleted && (
					<Section>
						<Row
							icon={<Icon color={C.red} name="trash" />}
							onPress={() => write(repo, () => repo.restore(item.id))}
							subtitle={t("item.inTrash")}
							title={<Text style={{ color: C.accent }}>{t("item.restore")}</Text>}
						/>
					</Section>
				)}
				{details && (
					<View pointerEvents={canWrite ? "auto" : "none"}>
						<Properties {...props} />
					</View>
				)}
				{work && (
					<>
						<LatestUpdate {...props} />
						<Below {...props} work />
					</>
				)}
				{item.file && <FileParts item={item} space={space} />}
				{item.kind === "note" && (
					<View
						onLayout={(e) => {
							places.current.text = e.nativeEvent.layout.y;
						}}
						style={styles.body}
					>
						{body.trim() ? (
							<Markdown
								body={body}
								item={item}
								ix={ix}
								onEdit={editable && !preview ? startEditing : undefined}
								onPlace={(block, y) => places.current.headings.set(block, y)}
								repo={repo}
								space={space}
								tab={tab}
							/>
						) : (
							editable &&
							!preview && (
								<Pressable onPress={() => startEditing()} style={styles.empty}>
									<Text style={styles.placeholder}>{t("mobile.writeHere")}</Text>
								</Pressable>
							)
						)}
					</View>
				)}
				<View onLayout={mark(BELOW)}>
					{!work && <Below {...props} work />}
					<Below {...props} work={false} />
				</View>
				<View onLayout={mark(LINKS)}>
					<Mentions {...props} />
				</View>
			</Screen>
		</>
	);
}

interface PartProps {
	item: Item;
	ix: ReturnType<Repo["index"]>;
	repo: Repo;
	space: string;
	tab: string;
}

/** Everything done with an entry now and then. */
function PageMenu({ item, ix, repo, space, tab }: PartProps) {
	const isType = item.type === META_TYPE;
	const inbox = inboxAction(item, ix);
	return (
		<Stack.Toolbar placement="right">
			<Stack.Toolbar.Menu accessibilityLabel={t("more")} icon="ellipsis">
				{/* in the inbox both stand in the bar at the bottom */}
				{item.kind === "note" && !isType && !isInInbox(item, ix) && (
					<Stack.Toolbar.Menu icon="tag" title={t("triage.type")}>
						<Stack.Toolbar.MenuAction
							icon="doc.text"
							isOn={!item.type}
							onPress={() => write(repo, () => repo.setType(item.id, null))}
						>
							{t("kind.note")}
						</Stack.Toolbar.MenuAction>
						{ix.typesByName().map((type) => (
							<Stack.Toolbar.MenuAction
								icon={typeSymbol(type.schema)}
								isOn={item.type === type.id}
								key={type.id}
								onPress={() => write(repo, () => repo.setType(item.id, type.id))}
							>
								{type.schema.name}
							</Stack.Toolbar.MenuAction>
						))}
					</Stack.Toolbar.Menu>
				)}
				<Stack.Toolbar.MenuAction
					icon="folder"
					onPress={() => router.push({ pathname: "/place", params: { space, id: item.id } })}
				>
					{t("triage.place")}
				</Stack.Toolbar.MenuAction>
				<Stack.Toolbar.MenuAction
					icon={item.pinned ? "pin.slash" : "pin"}
					onPress={() => write(repo, () => repo.pin(item.id, !item.pinned))}
				>
					{item.pinned ? t("item.unpin") : t("item.pin")}
				</Stack.Toolbar.MenuAction>
				{inbox && (
					<Stack.Toolbar.MenuAction
						icon={inbox.icon}
						onPress={() => moveInbox(repo, item, inbox.on)}
					>
						{inbox.title}
					</Stack.Toolbar.MenuAction>
				)}
				{isType && (
					<Stack.Toolbar.MenuAction
						icon="list.bullet"
						onPress={() => router.push(typeHref(tab, space, item.id))}
					>
						{ix.typePlural(item.id)}
					</Stack.Toolbar.MenuAction>
				)}
				<Stack.Toolbar.MenuAction
					icon="square.and.arrow.up"
					onPress={() =>
						void Share.share({
							message: [titleOf(item), item.body.trim()].filter(Boolean).join("\n\n"),
						})
					}
				>
					{t("mobile.share")}
				</Stack.Toolbar.MenuAction>
				{canDelete(repo, item) && (
					<Stack.Toolbar.MenuAction
						destructive
						icon="trash"
						onPress={() => trash(repo, item, () => router.back())}
					>
						{t("item.delete")}
					</Stack.Toolbar.MenuAction>
				)}
			</Stack.Toolbar.Menu>
		</Stack.Toolbar>
	);
}

/** "Task · edited 2 hours ago · #tax": what it is and how fresh, in one line. */
function Meta({ item, ix }: PartProps) {
	const look = lookOf(item, ix);
	const recent = fmtRecent(lang, item.updated);
	const edited = `${t("item.edited")} ${recent ?? fmtShortDate(lang, dateOf(item.updated))}`;
	return (
		<View style={styles.meta}>
			<Icon color={look.color} name={look.symbol} size={15} />
			<Text numberOfLines={2} style={styles.metaText}>
				<Text style={{ color: look.color, fontWeight: "600" }}>{look.kind}</Text>
				{` · ${edited}`}
				{item.tags.map((tag) => ` · #${tag}`)}
			</Text>
		</View>
	);
}

/** A file: the image or a row that opens it, then the text the server found in it. */
function FileParts({ item, space }: { item: Item; space: string }) {
	const file = item.file!;
	const text = file.text?.trim();
	return (
		<>
			{file.filetype === "image" ? (
				<View style={styles.body}>
					<FileImage item={item} space={space} />
				</View>
			) : (
				<Section>
					<Row
						chevron
						icon={<Icon color={C.accent} name="doc.text.magnifyingglass" />}
						onPress={() => openFile(space, item.id)}
						subtitle={[
							file.pages ? t("file.pages", { count: file.pages }) : "",
							fmtBytes(lang, file.size),
						]
							.filter(Boolean)
							.join(" · ")}
						title={file.name}
						titleLines={2}
					/>
				</Section>
			)}
			{text && (
				<View style={styles.body}>
					<Text style={styles.fileHead}>{t("file.extracted")}</Text>
					<Text selectable style={styles.fileText}>
						{text.length > FILE_TEXT ? `${text.slice(0, FILE_TEXT).trimEnd()} …` : text}
					</Text>
				</View>
			)}
		</>
	);
}

/** The title in place: saved when editing ends (links to it follow the new title). */
function TitleField({ id, title, repo }: { id: string; title: string; repo: Repo }) {
	const [text, setText] = useState(title);
	const focused = useRef(false);
	// typed and not saved yet: only that is ever written (a title is never trimmed just by looking)
	const dirty = useRef(false);
	const latest = useRef(text);
	latest.current = text;
	useEffect(() => {
		if (!focused.current && !dirty.current) setText(title);
	}, [title]);
	const save = () => {
		if (!dirty.current) return;
		dirty.current = false;
		const next = latest.current.trim();
		if (next !== repo.get(id)?.title) repo.ownStep(() => repo.setTitle(id, next));
	};
	// leaving the page while still typing keeps the title too
	// biome-ignore lint/correctness/useExhaustiveDependencies: saves once, when the page goes
	useEffect(() => () => save(), []);
	return (
		<TextInput
			autoFocus={!title}
			blurOnSubmit
			editable={!repo.readOnly}
			multiline
			onBlur={() => {
				focused.current = false;
				save();
			}}
			onChangeText={(v) => {
				dirty.current = true;
				setText(v.replace(/\n/g, " "));
			}}
			onFocus={() => {
				focused.current = true;
			}}
			placeholder={t("untitled")}
			placeholderTextColor={C.placeholder}
			returnKeyType="done"
			scrollEnabled={false}
			selectionColor={C.accent}
			style={[styles.title, text.length > LONG_TITLE && styles.longTitle]}
			submitBehavior="blurAndSubmit"
			value={text}
		/>
	);
}

const styles = StyleSheet.create({
	head: { gap: 6, marginHorizontal: GUTTER + 4, marginTop: 4 },
	/** The preview of a long press has no navigation bar above. */
	preview: { marginTop: 24 },
	title: { color: C.label, fontSize: 27, fontWeight: "700", lineHeight: 33, padding: 0 },
	longTitle: { fontSize: 21, lineHeight: 27 },
	meta: { alignItems: "center", flexDirection: "row", gap: 6 },
	metaText: { color: C.secondary, flex: 1, fontSize: 15 },
	body: { marginHorizontal: GUTTER + 4, marginTop: 24 },
	empty: { minHeight: 120 },
	placeholder: { color: C.placeholder, fontSize: 17 },
	fileHead: { color: C.secondary, fontSize: 15, fontWeight: "600", marginBottom: 8 },
	fileText: { color: C.label, fontSize: 16, lineHeight: 23 },
});
