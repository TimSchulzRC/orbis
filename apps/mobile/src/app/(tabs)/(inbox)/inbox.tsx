// The inbox of the workspaces the switcher shows, newest first: what was made there or put there
// last. A long press works on an entry: give it a type, put it somewhere, bring it back tomorrow,
// check it off once it is sorted, pin it or delete it. Sorting keeps it here, as in the web app.

import { fmtRelative } from "@orbis/core/i18n";
import { inboxSince, tomorrow } from "@orbis/core/inbox";
import { type Item, setMeta } from "@orbis/core/model";
import { inbox } from "@orbis/core/placement";
import { plainText } from "@orbis/core/search";
import * as Haptics from "expo-haptics";
import { Link, router, Stack } from "expo-router";
import { useShownSpaces } from "../../../lib/hooks";
import { lang, t } from "../../../lib/i18n";
import { ItemRow, searchHref, useTab } from "../../../ui/item";
import { Empty, Screen, Section } from "../../../ui/list";
import { typeSymbol } from "../../../ui/look";
import { SpaceSwitcher } from "../../../ui/spaces";
import { SessionNotice } from "../../../ui/status";

const EXCERPT = 120;

export default function Inbox() {
	const spaces = useShownSpaces();
	const tab = useTab();
	const several = spaces.length > 1;
	const entries = spaces
		.flatMap((space) => (space.ix ? inbox(space.ix).map((item) => ({ space, item })) : []))
		.sort((a, b) => inboxSince(b.item) - inboxSince(a.item));
	const loading = spaces.some((s) => !s.ix);
	return (
		<>
			<Stack.Screen options={{ title: t("nav.inbox") }} />
			<SpaceSwitcher />
			<Stack.Toolbar placement="right">
				<Stack.Toolbar.Button icon="magnifyingglass" onPress={() => router.push(searchHref(tab))}>
					{t("nav.search")}
				</Stack.Toolbar.Button>
			</Stack.Toolbar>
			<Screen>
				<SessionNotice spaces={spaces} />
				{!entries.length && !loading && <Empty symbol="tray" title={t("inbox.empty")} />}
				<Section>
					{entries.map(({ space, item }) => {
						const ix = space.ix!;
						const repo = space.repo;
						const text = plainText(item.body).replace(/\s+/g, " ").trim().slice(0, EXCERPT);
						const types = [
							...ix.captureTypes(),
							...ix.typesInOrder().map((type) => type.id),
						].filter((id, i, all) => all.indexOf(id) === i);
						const give = (type: string) => {
							void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
							repo.ownStep(() => repo.setType(item.id, type));
						};
						const later = (it: Item) => {
							void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
							repo.ownStep(() => repo.change(it.id, (doc) => setMeta(doc, { later: tomorrow() })));
						};
						return (
							<ItemRow
								item={item}
								ix={ix}
								key={`${space.info.id}/${item.id}`}
								menu={
									<>
										{item.kind === "note" && (
											<Link.Menu icon="tag" title={t("triage.chooseType")}>
												{types.map((type) => (
													<Link.MenuAction
														icon={typeSymbol(ix.types.get(type)?.schema)}
														key={type}
														onPress={() => give(type)}
														title={ix.typeName(type) ?? ""}
													/>
												))}
											</Link.Menu>
										)}
										<Link.MenuAction
											icon="folder"
											onPress={() =>
												router.push({
													pathname: "/place",
													params: { space: space.info.id, id: item.id },
												})
											}
											title={t("triage.place")}
										/>
										<Link.MenuAction
											icon="moon.zzz"
											onPress={() => later(item)}
											title={t("review.later")}
										/>
									</>
								}
								repo={repo}
								space={space.info.id}
								subtitle={[
									fmtRelative(lang, inboxSince(item)),
									several ? space.info.name : "",
									text,
								]
									.filter(Boolean)
									.join(" · ")}
							/>
						);
					})}
				</Section>
			</Screen>
		</>
	);
}
