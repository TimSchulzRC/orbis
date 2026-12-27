// Settings in one dialog over the page: the app's (this device, the accounts) or one workspace's.
// Each section is a file in ./settings.

import {
	ArrowLeft,
	BookA,
	Bot,
	HardDrive,
	History as HistoryIcon,
	Info,
	Layers,
	type LucideIcon,
	Mic,
	Palette,
	RefreshCw,
	SlidersHorizontal,
	UserRound,
	Users,
} from "lucide-react";
import { useEffect } from "react";
import { isLocal, type Space, spaceById, useAccounts } from "../accounts";
import { navigate } from "../hooks";
import { useT } from "../i18n";
import { desktop } from "../platform";
import { IconButton } from "../ui/primitives";
import { SectionsDialog, SectionTab } from "../ui/SectionsDialog";
import { SpaceScope } from "../ui/Spaces";
import {
	APP_GROUPS,
	APP_SECTIONS,
	type AppGroup,
	type AppSection,
	closeSettings,
	openSettingsAt,
	openSpaceSettings,
	type Section,
	SPACE_SECTIONS,
	type SpaceSection,
	showAccount,
	showSection,
	useSettingsOpen,
} from "../ui/settings-open";
import { About } from "./settings/About";
import { Accounts, shownAccount, useAccountServers } from "./settings/Accounts";
import { Agents, useMcpToken } from "./settings/Agents";
import { Appearance } from "./settings/Appearance";
import { DeviceFiles } from "./settings/DeviceFiles";
import { DictationHistory, DictationSettings } from "./settings/Dictation";
import { DictionarySettings } from "./settings/Dictionary";
import { General } from "./settings/General";
import { Members } from "./settings/Members";
import { Sync } from "./settings/Sync";
import { Workspaces } from "./settings/Workspaces";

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

const APP_ICONS: Record<AppSection, LucideIcon> = {
	appearance: Palette,
	files: HardDrive,
	account: UserRound,
	workspaces: Layers,
	about: Info,
	dictation: Mic,
	dictionary: BookA,
	history: HistoryIcon,
};
const SPACE_ICONS: Record<SpaceSection, LucideIcon> = {
	general: SlidersHorizontal,
	members: Users,
	agents: Bot,
	sync: RefreshCw,
};

/** Sections under the name of their group; without one when it is the only group. */
type Group = { name?: AppGroup; sections: readonly Section[] };

/** The app's groups this device has: dictation only in the desktop app on a Mac that can. */
const appGroups = (): Group[] =>
	desktop?.dictation
		? [
				{ name: "general", sections: APP_GROUPS.general },
				{ name: "dictation", sections: APP_GROUPS.dictation },
			]
		: [{ sections: APP_GROUPS.general }];

/** A workspace on this device alone has no members and no invites. */
const spaceGroups = (space: Space): Group[] => [
	{ sections: SPACE_SECTIONS.filter((section) => section !== "members" || !isLocal(space)) },
];

/**
 * Narrow, the row of sections scrolls sideways: the current one goes to the middle. By offsets, as
 * the dialog still zooms in while it opens.
 */
const centre = (tab: HTMLElement | null) => {
	const row = tab?.closest<HTMLElement>("[data-sections]");
	if (tab && row) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
};

function SettingsDialog({
	space: id,
	section: wanted,
	account: accountKey,
}: {
	space: string | null;
	section?: Section;
	account?: string;
}) {
	const { t } = useT();
	useAccounts(); // a workspace renamed or gone shows at once
	const space = id ? spaceById(id) : undefined;
	const groups = space ? spaceGroups(space) : appGroups();
	const sections = groups.flatMap((g) => g.sections);
	// a section this device or workspace lacks (dictation off the Mac, members alone): the first
	const section = wanted && sections.includes(wanted) ? wanted : sections[0]!;
	const group = groups.find((g) => g.sections.includes(section))?.name;
	// one account of several on its own page: in the path after "Account", which leads back to the list
	const accounts = useAccountServers();
	const account =
		!space && section === "account" && accounts.length > 1
			? shownAccount(accounts, accountKey)
			: undefined;
	const icons: Partial<Record<Section, LucideIcon>> = space ? SPACE_ICONS : APP_ICONS;
	const label = (s: Section) => t(space ? `space.section.${s}` : `settings.section.${s}`);
	const tab = (s: Section) => (
		<SectionTab
			className="max-md:shrink-0"
			current={s === section}
			icon={icons[s]!}
			key={s}
			label={label(s)}
			onClick={() => showSection(s)}
			ref={s === section ? centre : undefined}
		/>
	);
	return (
		<SectionsDialog
			className="h-[min(46rem,88vh)] sm:max-w-4xl"
			label={t("settings.sections")}
			lead={
				space && (
					<IconButton
						className="-ml-2"
						icon={ArrowLeft}
						label={t("nav.settings")}
						onClick={() => openSettingsAt("workspaces")}
					/>
				)
			}
			name={space ? space.name : t("nav.settings")}
			onClose={closeSettings}
			// the focus on the current section, not the first, without a ring until the keyboard moves it
			onOpenAutoFocus={(e) => {
				e.preventDefault();
				(e.target as HTMLElement)
					.querySelector<HTMLElement>("nav [aria-current=page]")
					?.focus({ focusVisible: false });
			}}
			page={`${space?.id ?? ""} ${section} ${account ? accountKey : ""}`}
			path={[
				...(group ? [{ label: t(`settings.group.${group}`) }] : []),
				...(account
					? [{ label: label(section), onClick: () => showAccount() }, { label: account.email }]
					: [{ label: label(section) }]),
			]}
			tabs={
				<div className="relative flex gap-0.5 overflow-x-auto px-2 pb-2 md:flex-col" data-sections>
					{groups.map((g) =>
						g.name ? (
							// a group: its name above its sections; narrow, before them in the row
							<div
								className="flex shrink-0 gap-0.5 max-md:flex-auto md:flex-col md:not-first:mt-4"
								key={g.name}
							>
								<h3 className="shrink-0 px-2.5 text-xs font-medium text-faint max-md:self-center max-md:pl-2 md:pt-1 md:pb-1">
									{t(`settings.group.${g.name}`)}
								</h3>
								{g.sections.map(tab)}
							</div>
						) : (
							g.sections.map(tab)
						),
					)}
				</div>
			}
		>
			{space ? (
				<SpaceScope id={space.id} key={space.id}>
					<SpaceSettings section={section as SpaceSection} space={space} />
				</SpaceScope>
			) : (
				<AppSettings account={accountKey} section={section as AppSection} />
			)}
		</SectionsDialog>
	);
}

function AppSettings({ section, account }: { section: AppSection; account?: string }) {
	const dictation = desktop?.dictation;
	switch (section) {
		case "appearance":
			return <Appearance />;
		case "files":
			return <DeviceFiles />;
		case "account":
			return <Accounts account={account} />;
		case "workspaces":
			return <Workspaces />;
		case "about":
			return <About />;
		case "dictation":
			return dictation && <DictationSettings bridge={dictation} />;
		case "dictionary":
			return dictation && <DictionarySettings bridge={dictation} />;
		case "history":
			return dictation && <DictationHistory bridge={dictation} />;
	}
}

function SpaceSettings({ space, section }: { space: Space; section: SpaceSection }) {
	const token = useMcpToken(space);
	switch (section) {
		case "general":
			return <General space={space} />;
		case "members":
			return <Members space={space} />;
		case "agents":
			return <Agents token={token} />;
		case "sync":
			return <Sync />;
	}
}
