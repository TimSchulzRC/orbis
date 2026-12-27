// Where the settings open: over the page, by a button or by an address.

import { useEffect } from "react";
import { navigate } from "../hooks";
import { later } from "../ui/later";
import {
	APP_SECTIONS,
	closeSettings,
	openSettingsAt,
	openSpaceSettings,
	type Section,
	SPACE_SECTIONS,
	useSettingsOpen,
} from "../ui/settings-open";

const SettingsDialog = later(() => import("./SettingsDialog").then((m) => m.SettingsDialog), {
	failed: closeSettings,
});

/** Mounted once in the app. */
export function SettingsHost() {
	const open = useSettingsOpen();
	return open && <SettingsDialog {...open} />;
}

/** A section named in the address, if it is one of `sections`. */
const sectionOf = <S extends Section>(sections: readonly S[], name?: string) =>
	sections.find((section) => section === name);

/** "#/settings" (or "#/settings/<section>"): Home with the settings open over it. */
export function SettingsRedirect({ section }: { section?: string }) {
	useEffect(() => {
		navigate("/", { replace: true });
		openSettingsAt(sectionOf(APP_SECTIONS, section));
	}, [section]);
	return null;
}

/** "#/w/<id>/settings" (or ".../settings/<section>"): that workspace with its settings open over it. */
export function SpaceSettingsRedirect({ space, section }: { space: string; section?: string }) {
	useEffect(() => {
		navigate("/", { space, replace: true });
		openSpaceSettings(space, sectionOf(SPACE_SECTIONS, section));
	}, [space, section]);
	return null;
}
