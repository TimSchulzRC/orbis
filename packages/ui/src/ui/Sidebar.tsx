import { ArrowLeft, History, House, Search, Settings, Trash2 } from "lucide-react";
import { useState } from "react";
import { moveSpace, type Space, useAccounts } from "../accounts";
import { Tip } from "../components/ui/tooltip";
import { leavePage, useLocalStorage, useRouteIs } from "../hooks";
import { useT } from "../i18n";
import { left } from "../lib/drag";
import { shortcut } from "../lib/platform";
import { cn } from "../lib/utils";
import { useLiveOrder } from "./live-order";
import { NewSpaceDialog } from "./NewSpace";
import { Button, Kbd } from "./primitives";
import { ResizeHandle } from "./ResizeHandle";
import { SpaceScope, SpaceSelector } from "./Spaces";
import { SpaceTree } from "./SpaceTree";
import { StatusButton } from "./StatusButton";
import { openSettings } from "./settings-open";
import { dragged, useDragEnd } from "./sidebar-drag";
import { KEYS } from "./storage";
import { notify } from "./toasts";

/** Width of the sidebar in px: by default, and how narrow dragging its edge can make it. */
export const SIDEBAR_WIDTH = { initial: 256, min: 200 };

/** `toggle`: the button that closes it, at the end of its top row. */
export function Sidebar({ onSearch, toggle }: { onSearch: () => void; toggle: React.ReactNode }) {
	const { t, lang } = useT();
	const home = useRouteIs((route) => route.path === "/");
	const listing = useRouteIs(({ parts }) => parts[0] === "activity" || parts[0] === "trash");
	const { shown } = useAccounts();
	const [creating, setCreating] = useState(false);
	const [storedWidth, setStoredWidth] = useLocalStorage<number>(
		KEYS.sidebarWidth,
		SIDEBAR_WIDTH.initial,
	);
	// while dragging: only on screen, stored when let go
	const [liveWidth, setLiveWidth] = useState<number | null>(null);
	const width = liveWidth ?? Math.max(SIDEBAR_WIDTH.min, storedWidth);
	// held by its name, in the middle of its height
	const blocks = useLiveOrder<HTMLDivElement>("data-space-block", 14);
	// a drag let go outside the sidebar (or broken off) leaves the blocks where they were
	useDragEnd(blocks.reset);
	const ids = shown.map((s) => s.id);
	// a workspace's block dragged by its name: anywhere in the list. On "enter" too, here and in the
	// lists below: another row can slide under the pointer right before the drop, and the browser
	// drops only on what has taken the drag
	const overBlocks = (e: React.DragEvent) => {
		if (!dragged.block) return;
		e.preventDefault();
		blocks.over(e.clientY, dragged.block, ids);
	};
	const place = (s: Space) => blocks.order?.indexOf(s.id) ?? 0;
	const inOrder = [...shown].sort((a, b) => place(a) - place(b));
	const iconCls = (active: boolean) =>
		cn(
			"tap inline-flex size-8 shrink-0 items-center justify-center rounded-md",
			active ? "bg-hover text-fg" : "text-muted-foreground hover:bg-hover hover:text-fg",
		);
	const navCls = (active: boolean) =>
		cn(
			"flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm",
			active
				? "bg-hover font-medium text-fg"
				: "text-muted-foreground hover:bg-hover hover:text-fg",
		);

	return (
		<aside
			// gives way where the window has no room for its width (styles.css: data-column)
			className="relative flex flex-col border-r border-line bg-sidebar pt-safe"
			data-sidebar
			style={{ width, minWidth: SIDEBAR_WIDTH.min }}
		>
			<div className="titlebar titlebar-lights flex h-11 shrink-0 items-center gap-1 px-2">
				<SpaceSelector className="flex-1" onNew={() => setCreating(true)} />
				{toggle}
			</div>
			{/* search and home stay at the top; only the workspaces below scroll */}
			<nav aria-label={t("nav.main")} className="flex flex-col gap-px px-2 pb-1">
				<Button className={cn(navCls(false), "group/search")} onClick={onSearch} variant="plain">
					<Search size={16} /> <span className="flex-1 text-left">{t("nav.search")}</span>
					<span className="opacity-0 transition-opacity group-hover/search:opacity-100">
						<Kbd>{shortcut("K", lang)}</Kbd>
					</span>
				</Button>
				<a className={navCls(home)} href="#/">
					<House size={16} /> {t("nav.home")}
				</a>
			</nav>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: dropping a dragged workspace between the others; the workspace menu moves them by keyboard */}
			<div
				className="scroll-fade relative min-h-0 flex-1 overflow-y-auto pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
				onDragEnter={overBlocks}
				onDragLeave={(e) => left(e) && blocks.reset()}
				onDragOver={overBlocks}
				onDrop={(e) => {
					const id = dragged.block;
					if (!id) return;
					e.preventDefault();
					dragged.block = null;
					const order = blocks.over(e.clientY, id, ids);
					blocks.reset();
					const at = order.indexOf(id);
					if (at === ids.indexOf(id)) return;
					const next = order[at + 1];
					void moveSpace(id, next ?? order[at - 1]!, !!next).catch(() =>
						notify(t("account.offline")),
					);
				}}
				ref={blocks.area}
			>
				{inOrder.map((s) => (
					<SpaceScope id={s.id} key={s.id}>
						<SpaceTree space={s} />
					</SpaceScope>
				))}
				{creating && <NewSpaceDialog onClose={() => setCreating(false)} />}
			</div>
			{/* the line below the list, always there: strongest in the middle, running out to the sides.
          Outside the list, so that its fade leaves the line alone */}
			<div className="mx-2 h-px bg-faint opacity-55 [mask-image:linear-gradient(90deg,transparent,#000,transparent)]" />
			{/* below, as icons: the settings and the pages about all workspaces seen (activity, trash) –
          on those pages the way back instead; at the right how sync and version stand */}
			<div className="flex items-center gap-1 p-2">
				{listing ? (
					<Button
						className={cn(navCls(false), "min-w-0 flex-1")}
						onClick={leavePage}
						variant="plain"
					>
						<ArrowLeft size={16} /> {t("nav.back")}
					</Button>
				) : (
					<>
						<Tip label={t("nav.settings")}>
							<Button
								aria-label={t("nav.settings")}
								className={iconCls(false)}
								onClick={openSettings}
								variant="plain"
							>
								<Settings size={17} />
							</Button>
						</Tip>
						<Tip label={t("nav.activity")}>
							<a aria-label={t("nav.activity")} className={iconCls(false)} href="#/activity">
								<History size={17} />
							</a>
						</Tip>
						<Tip label={t("nav.trash")}>
							<a aria-label={t("nav.trash")} className={iconCls(false)} href="#/trash">
								<Trash2 size={17} />
							</a>
						</Tip>
					</>
				)}
				<StatusButton className="ml-auto" />
			</div>
			<ResizeHandle
				label={t("nav.resize")}
				min={SIDEBAR_WIDTH.min}
				onDone={(w) => {
					setStoredWidth(w);
					setLiveWidth(null);
				}}
				onReset={() => setStoredWidth(SIDEBAR_WIDTH.initial)}
				onWidth={setLiveWidth}
				side="left"
				width={width}
			/>
		</aside>
	);
}
