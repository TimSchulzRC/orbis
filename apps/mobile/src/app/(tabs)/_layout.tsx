// The native tab bar (Liquid Glass on iOS 26): Home, the inbox with its count (of the workspaces the
// switcher shows), Browse, and "New note" as the main action. On iOS 27 that one gets its own round
// button; it opens the sheet for a new note instead of a tab. Search sits at the top of each tab.
// The bar stays full size while scrolling, so the tabs are always one tap away. On an entry's page it
// makes room for the page's own bar (ui/pagebar.tsx).

import { inbox } from "@orbis/core/placement";
import { router, useSegments } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useRef } from "react";
import { useShownSpaces } from "../../lib/hooks";
import { t } from "../../lib/i18n";
import { C } from "../../ui/theme";

/** The pages with a bar of their own. */
const OWN_BAR = ["item", "updates"];

function useOwnBar(): boolean {
	const segments: string[] = useSegments();
	const last = useRef(false);
	// a sheet over the page (a new entry, choosing a place) leaves the bars as they are
	if (segments[0] === "(tabs)") last.current = segments.some((s) => OWN_BAR.includes(s));
	return last.current;
}

export default function TabsLayout() {
	const spaces = useShownSpaces();
	const waiting = spaces.reduce((n, s) => n + (s.ix ? inbox(s.ix).length : 0), 0);
	const ownBar = useOwnBar();
	return (
		<NativeTabs hidden={ownBar} minimizeBehavior="never" tintColor={C.accent}>
			<NativeTabs.Trigger name="(home)">
				<NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} />
				<NativeTabs.Trigger.Label>{t("nav.home")}</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="(inbox)">
				<NativeTabs.Trigger.Icon sf={{ default: "tray", selected: "tray.fill" }} />
				<NativeTabs.Trigger.Label>{t("nav.inbox")}</NativeTabs.Trigger.Label>
				{/* only while something waits: with a value, expo-router ignores `hidden` and shows "0" */}
				{waiting > 0 && <NativeTabs.Trigger.Badge>{String(waiting)}</NativeTabs.Trigger.Badge>}
			</NativeTabs.Trigger>
			<NativeTabs.Trigger name="(browse)">
				<NativeTabs.Trigger.Icon
					sf={{ default: "square.grid.2x2", selected: "square.grid.2x2.fill" }}
				/>
				<NativeTabs.Trigger.Label>{t("mobile.browse")}</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
			{/* never selected (disabled): a tap still reports tabPress, and that opens the sheet */}
			<NativeTabs.Trigger
				disabled
				listeners={{ tabPress: () => router.push("/new") }}
				name="compose"
				prominent
			>
				<NativeTabs.Trigger.Icon sf="square.and.pencil" />
				<NativeTabs.Trigger.Label>{t("quick.title")}</NativeTabs.Trigger.Label>
			</NativeTabs.Trigger>
		</NativeTabs>
	);
}
