import { History, House, Inbox, Menu, Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useAccounts } from "../accounts";
import { Backdrop, ModalSurface } from "../components/ui/dialog";
import { itemPath, spaceHref, useOnChange, useRoute } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { BrandLogo } from "./BrandLogo";
import { HistoryButtons } from "./HistoryButtons";
import { ICON } from "./icons";
import { useInboxItems, useShelf } from "./inbox";
import { NewSpaceDialog } from "./NewSpace";
import { openPalette } from "./palette-open";
import { Button, IconButton } from "./primitives";
import { SpaceScope, SpaceSelector, useReplicas } from "./Spaces";
import { SpaceTree } from "./SpaceTree";
import { StatusButton } from "./StatusButton";
import { openSettings } from "./settings-open";

/** The bar above the page on a phone, with the menu it opens. */
export function MobileBar() {
	const { t } = useT();
	const route = useRoute();
	const [menu, setMenu] = useState(false);
	useOnChange(route.path, () => setMenu(false));
	return (
		<>
			{/* iOS 26 blurs the top edge of an installed app unless a sticky, opaque, full-width box covers it */}
			<header className="titlebar titlebar-lights titlebar-end sticky top-0 flex items-center gap-2 border-b border-line bg-bg px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
				{/* only back: the bar has no room for both, and a phone has no toolbar for it */}
				<HistoryButtons />
				<a
					aria-label={t("nav.home")}
					className="tap flex items-center justify-center gap-2"
					href="#/"
				>
					<BrandLogo alt="" className="size-6" />
				</a>
				<StatusButton />
				<Button
					className="tap-row ml-1 flex flex-1 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-muted-foreground"
					onClick={() => openPalette()}
					variant="plain"
				>
					<Search size={15} /> {t("nav.searchPlaceholder")}
				</Button>
				<Button
					aria-label={t("nav.menu")}
					className="tap p-1.5 text-muted-foreground"
					onClick={() => setMenu(true)}
					variant="plain"
				>
					<Menu size={20} />
				</Button>
			</header>
			{menu && (
				<Backdrop
					onClick={(e) => {
						// only a click beside the menu closes it
						if (e.target === e.currentTarget) setMenu(false);
					}}
				>
					<MenuSheet onClose={() => setMenu(false)}>
						<div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" />
						<MobileMenu
							onSettings={() => {
								setMenu(false);
								openSettings();
							}}
						/>
					</MenuSheet>
				</Backdrop>
			)}
		</>
	);
}

function MenuSheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
	const { t } = useT();
	return (
		<ModalSurface onClose={onClose} title={t("nav.menu")}>
			<nav
				aria-label={t("nav.menu")}
				aria-modal="true"
				className="fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl border-t border-line bg-surface p-3 pb-safe shadow-2xl"
				role="dialog"
			>
				<IconButton
					className="float-right -mr-1 -mt-1"
					icon={X}
					label={t("close")}
					onClick={onClose}
				/>
				{children}
			</nav>
		</ModalSurface>
	);
}

function MobileMenu({ onSettings }: { onSettings: () => void }) {
	const { t } = useT();
	const { shown } = useAccounts();
	const [creating, setCreating] = useState(false);
	const row = "flex min-h-11 items-center gap-3 rounded-lg px-3 text-[15px] hover:bg-hover";
	const inbox = useInboxItems().length;
	return (
		<>
			<div className="mb-2 flex px-0.5">
				<SpaceSelector className="flex-1" onNew={() => setCreating(true)} />
			</div>
			{creating && <NewSpaceDialog onClose={() => setCreating(false)} />}
			<a className={row} href="#/">
				<House className="text-muted-foreground" size={18} /> {t("nav.home")}
			</a>
			<a className={row} href="#/inbox">
				<Inbox className="text-muted-foreground" size={18} />{" "}
				<span className="flex-1">{t("nav.inbox")}</span>
				{inbox > 0 && <span className="text-xs tabular-nums text-muted-foreground">{inbox}</span>}
			</a>
			{shown.map((s) => (
				<SpaceScope id={s.id} key={s.id}>
					<SpaceTree space={s} touch />
				</SpaceScope>
			))}
			<div className="my-2 border-t border-line" />
			<a className={row} href="#/activity">
				<History className="text-muted-foreground" size={18} /> {t("nav.activity")}
			</a>
			<a className={row} href="#/trash">
				<Trash2 className="text-muted-foreground" size={18} /> {t("nav.trash")}
			</a>
			<Button className={cn(row, "w-full text-left")} onClick={onSettings} variant="plain">
				<SlidersHorizontal className="text-muted-foreground" size={18} /> {t("nav.settings")}
			</Button>
		</>
	);
}

/** With exactly one workspace shown, its first two types join the bar; with several they stay in the menu. */
export function MobileNav() {
	const { t } = useT();
	const { shown, active } = useAccounts();
	const one = shown.length === 1 ? shown[0]! : undefined;
	const [oneRepo] = useReplicas(one ? [one.id] : []);
	const route = useRoute();
	const ix = oneRepo?.index();
	const inbox = useInboxItems().length;
	const shelf = useShelf().open;
	const entries: {
		key: string;
		label: string;
		icon: React.ReactNode;
		href: string;
		active?: boolean;
		dot?: boolean;
	}[] = [
		{
			key: "today",
			label: t("nav.home"),
			icon: <House size={20} />,
			href: "#/",
			active: route.path === "/" && !shelf,
		},
		{
			key: "inbox",
			label: t("nav.inbox"),
			icon: <Inbox size={20} />,
			href: "#/inbox",
			active: shelf,
			dot: inbox > 0,
		},
		...(ix
			? ix
					.typesInOrder()
					.slice(0, 2)
					.map((type) => {
						const Icon = ICON[type.schema.icon] ?? ICON.circle!;
						return {
							key: type.id,
							label: ix.typePlural(type.id),
							icon: <Icon size={20} />,
							href: spaceHref(one!.id, itemPath(type.id)),
							active:
								active?.id === one!.id && route.parts[0] === "i" && route.parts[1] === type.id,
						};
					})
			: []),
	];
	return (
		<nav
			aria-label={t("nav.main")}
			className="grid border-t border-line bg-surface pb-safe"
			style={{ gridTemplateColumns: `repeat(${entries.length}, minmax(0, 1fr))` }}
		>
			{entries.map((e) => (
				<a
					className={cn(
						"relative flex flex-col items-center gap-0.5 py-2 text-[11px]",
						e.active ? "text-fg" : "text-muted-foreground",
					)}
					href={e.href}
					key={e.key}
				>
					{e.icon}
					<span className="max-w-full truncate px-1">{e.label}</span>
					{e.dot && (
						<span
							className="absolute right-[22%] top-1 size-1.5 rounded-full"
							style={{ background: "var(--t-inbox)" }}
						/>
					)}
				</a>
			))}
		</nav>
	);
}
