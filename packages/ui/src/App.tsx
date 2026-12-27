import { SETTINGS_ID } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { type ComponentType, useEffect, useRef, useState } from "react";
import { useAccounts } from "./accounts";
import { DrawingHost } from "./drawing/Drawing";
import {
	isTypingTarget,
	openItem,
	parseHash,
	useDesktop,
	useLocalStorage,
	useOnChange,
	useRepo,
	useRepoValue,
	useRoute,
	useWindowKeys,
} from "./hooks";
import { useT } from "./i18n";
import { modHeld, shortcut } from "./lib/platform";
import { cn } from "./lib/utils";
import { useKeptPlace } from "./page-place";
import { globalPage } from "./scope";
import { AgentNotice } from "./ui/AgentNotice";
import { SignedOut, TooNew } from "./ui/Banners";
import { PaletteHost } from "./ui/CommandPalette";
import { EntryMenuHost, onEntryContextMenu } from "./ui/EntryMenu";
import { PageBoundary } from "./ui/ErrorBoundary";
import { ConfirmHost } from "./ui/feedback";
import { HistoryButtons } from "./ui/HistoryButtons";
import { newNote, syncShelf } from "./ui/inbox";
import { LightboxHost } from "./ui/Lightbox";
import { later, loadAhead } from "./ui/later";
import { MobileBar, MobileNav } from "./ui/MobileNav";
import { PageTop } from "./ui/PageParts";
import { openPalette } from "./ui/palette-open";
import { Button, IconButton, PagePlaceholder } from "./ui/primitives";
import { Sidebar } from "./ui/Sidebar";
import { openSettings, openSettingsAt } from "./ui/settings-open";
import { KEYS } from "./ui/storage";
import { TitleTips } from "./ui/TitleTips";
import { Tray } from "./ui/Tray";
import { AppToaster, undoLast } from "./ui/toasts";
import { Gate } from "./views/Gate";
import { SettingsHost, SettingsRedirect, SpaceSettingsRedirect } from "./views/Settings";
import { Today } from "./views/Today";
import { TypeEditorHost } from "./views/TypeEditorHost";
import { NewTypeHost } from "./views/Types";

const page = <P extends object>(load: () => Promise<ComponentType<P>>) =>
	later(load, { Waiting: Opening, page: true });
const ItemPage = page(() => import("./views/ItemPage").then((m) => m.ItemPage));
const FilesPage = page(() => import("./views/Lists").then((m) => m.FilesPage));
const NotesPage = page(() => import("./views/Lists").then((m) => m.NotesPage));
const Activity = page(() => import("./views/Activity").then((m) => m.Activity));
const TrashView = page(() => import("./views/Trash").then((m) => m.TrashView));
const GraphView = page(() => import("./views/Graph").then((m) => m.GraphView));

// the app opens on an entry: its code comes at the same time as the data
if (parseHash().rest.startsWith("/i/")) void ItemPage.ahead();

export function App() {
	// ConfirmHost sits outside Gate: the sync may ask before the app has loaded
	return (
		<>
			<Gate>
				<Main />
			</Gate>
			<ConfirmHost />
			<AppToaster />
			<TitleTips />
		</>
	);
}

function Main() {
	const { active } = useAccounts();
	const { t, lang } = useT();
	const route = useRoute();
	const wide = useDesktop();
	const [sidebar, setSidebar] = useLocalStorage(KEYS.sidebarOpen, true);
	const [top, setTop] = useState<HTMLElement | null>(null); // where the page's path and tools go
	const main = useRef<HTMLElement>(null);
	// by workspace too, so a switch opens the page anew on the other replica
	const pageKey = `${globalPage(route.parts, route.space) ? "" : active?.id}${route.path === "/inbox" ? "/" : route.path}`;
	useKeptPlace(main, pageKey);
	// leaving the page closes the tray's panel, except for "#/inbox" and pages it was open at
	useOnChange(route.path, syncShelf);
	useWindowKeys((e) => {
		// a field may have used it already (⌘B in a text makes it bold)
		if (e.defaultPrevented || e.altKey || e.repeat) return;
		const target = e.target as Element;
		const typing = isTypingTarget(target);
		// a dialog may have been opened in the sidebar and would close with it; the inbox panel stays
		const inDialog = !!target.closest("[role=dialog]:not([data-shelf-panel])");
		const key = e.key.toLowerCase(); // Caps Lock may be on
		const does = (): boolean => {
			if (e.metaKey || e.ctrlKey) {
				if (e.shiftKey || !modHeld(e)) return false;
				// as in every Mac app
				if (key === ",") openSettings();
				else if (key === "b" && wide && !inDialog) setSidebar(!sidebar);
				else if (key === "z" && !typing) return undoLast();
				else return false;
			} else if (typing) return false;
			else if (key === "n" && setUp) newNote();
			else if (key === "?") openSettingsAt("shortcuts");
			else return false;
			return true;
		};
		if (does()) e.preventDefault();
	});

	const isGraph = route.parts[0] === "graph";
	const setUp = useRepoValue(isSetUp);
	// not before: the data come first
	useEffect(() => void (setUp && loadAhead()), [setUp]);
	// at the end of the sidebar's top row; with the sidebar closed at the start of the page's
	const toggleLabel = t(sidebar ? "nav.hideSidebar" : "nav.showSidebar");
	const toggle = (
		<IconButton
			aria-expanded={sidebar}
			data-sidebar-toggle
			icon={sidebar ? PanelLeftClose : PanelLeftOpen}
			label={toggleLabel}
			onClick={(e) => {
				setSidebar(!sidebar);
				// pressed by keyboard: the focus moves along to its other place
				if (e.detail === 0)
					requestAnimationFrame(() =>
						document.querySelector<HTMLElement>("[data-sidebar-toggle]")?.focus(),
					);
			}}
			title={`${toggleLabel} (${shortcut("B", lang)})`}
		/>
	);

	return (
		<div className="flex h-full">
			<Button
				className="sr-only z-50 rounded-lg border border-line bg-surface text-sm shadow-lg focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:px-3 focus:py-2"
				onClick={() => document.querySelector("main")?.focus()}
				variant="plain"
			>
				{t("nav.skip")}
			</Button>
			{wide && sidebar && <Sidebar onSearch={() => openPalette()} toggle={toggle} />}

			<div className="relative flex flex-1 flex-col" data-column>
				{!wide && <MobileBar />}
				<SignedOut />
				<TooNew />
				{/* a row of its own above the page: back and forward, then the page's path and tools
            (Crumbs); before them the button that opens the sidebar again once it is closed. In the
            desktop app it is the window's title bar, next to the sidebar's top row (styles.css:
            titlebar) */}
				{wide && (
					<div
						className={cn(
							"titlebar titlebar-end flex h-11 shrink-0 items-center px-2",
							!sidebar && "titlebar-lights",
						)}
					>
						{!sidebar && toggle}
						<HistoryButtons forward />
						<div className="min-w-0 flex-1" ref={setTop} />
					</div>
				)}
				<main
					className={cn(
						"@container min-h-0 flex-1 outline-none",
						isGraph ? "overflow-hidden" : "overflow-y-auto",
						// room for the inbox below the last line: instead of the page's own, not on top of it
						setUp && wide && !isGraph && "tray-room",
					)}
					onContextMenu={onEntryContextMenu}
					ref={main}
					tabIndex={-1}
				>
					<PageTop value={wide ? top : null}>
						<PageBoundary key={pageKey}>
							<Page />
						</PageBoundary>
					</PageTop>
				</main>
				{setUp && <Tray desktop={wide} />}
				{!wide && <MobileNav />}
			</div>

			<EntryMenuHost />
			<PaletteHost />
			<SettingsHost />
			<NewTypeHost />
			<TypeEditorHost />
			<AgentNotice />
			<LightboxHost />
			<DrawingHost />
		</div>
	);
}

function Opening() {
	const { t } = useT();
	return <PagePlaceholder fill>{t("app.opening")}</PagePlaceholder>;
}

const isSetUp = (repo: Repo) => !!repo.get(SETTINGS_ID);

/** The page of the address. */
function Page() {
	const loaded = useRepoValue((repo) => repo.status.loaded);
	const setUp = useRepoValue(isSetUp);
	const { spaces } = useAccounts();
	const { t } = useT();
	const { parts, query, space } = useRoute();
	// don't fall back to the open workspace when the address names one the account isn't in
	if (space && !spaces.some((s) => s.id === space))
		return <PagePlaceholder>{t("app.noSpace")}</PagePlaceholder>;
	// workspace pages wait until it is set up; global pages show whatever every workspace has
	const global = globalPage(parts, space);
	if (!global) {
		if (!loaded) return <Opening />;
		if (!setUp) return <PagePlaceholder fill>{t("app.syncing")}</PagePlaceholder>;
	}
	switch (parts[0]) {
		case undefined:
		case "inbox":
			// with the tray's panel open (syncShelf)
			return <Today />;
		case "create":
			return <CreateFromLink title={query.get("title") ?? ""} />;
		case "files":
			return <FilesPage />;
		case "notes":
			return <NotesPage />;
		case "graph":
			return <GraphView />;
		case "activity":
			return <Activity />;
		case "trash":
			return <TrashView />;
		case "settings":
			// "#/settings/<section>": at that section
			return global || !space ? (
				<SettingsRedirect section={parts[1]} />
			) : (
				<SpaceSettingsRedirect section={parts[1]} space={space} />
			);
		case "i":
			return <ItemPage id={parts[1]!} isNew={query.get("new") === "1"} />;
		default:
			return <div className="p-8 text-muted-foreground">{t("app.notFound")}</div>;
	}
}

/** "#/create?title=…": a link to an entry that doesn't exist yet makes it. */
function CreateFromLink({ title }: { title: string }) {
	const repo = useRepo();
	const done = useRef<string>(undefined);
	useOnChange(title, () => {
		// StrictMode runs this twice, and the replica reads the new entry only a moment later
		if (done.current === title) return;
		done.current = title;
		const existing = title ? repo.resolveTitle(title) : undefined;
		if (existing) openItem(existing, { replace: true });
		else openItem(repo.create({ title }), { replace: true, query: "?new=1" });
	});
	return null;
}
