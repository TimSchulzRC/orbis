import { SETTINGS_ID } from "@orbis/core/model";
import { sidebarRoots } from "@orbis/core/placement";
import { keyBetween } from "@orbis/core/sortkey";
import {
	ArrowDown,
	ArrowUp,
	ChevronRight,
	EyeOff,
	type LucideIcon,
	Plus,
	Settings,
	Waypoints,
} from "lucide-react";
import { memo, useState } from "react";
import { moveSpace, placeOf, type Space, setShown, useAccounts } from "../accounts";
import { createAndOpen } from "../actions";
import { Tip } from "../components/ui/tooltip";
import { navigate, useIndexValue, useLocalStorage, useRepoValue, useScopedRepo } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { moveTo } from "../move";
import { spaceIcon } from "./icons";
import { PinnedTree } from "./PinnedTree";
import { Button, IconButton, MenuItem, MoreMenu, useContextMenu } from "./primitives";
import { openSpaceSettings } from "./settings-open";
import { carryText, dragged, movable, useLinkDrags } from "./sidebar-drag";
import { KEYS } from "./storage";
import { TypeNav, TypeTiles } from "./TypeNav";
import { notify } from "./toasts";

/**
 * A workspace's block in the sidebar. `touch` (phone menu): taller rows, no drag and drop, no hover
 * buttons.
 */
export const SpaceTree = memo(function SpaceTree({
	space,
	touch,
}: {
	space: Space;
	touch?: boolean;
}) {
	const { t } = useT();
	const repo = useScopedRepo();
	const { active, shown } = useAccounts();
	const here = active?.id === space.id;
	const [open, setOpen] = useLocalStorage<boolean>(KEYS.sidebarSpace(space.id), true);
	const [over, setOver] = useState(false);
	const menu = useContextMenu();
	useLinkDrags(space.id, here, !touch);
	const pins = useIndexValue((ix) => sidebarRoots(ix).length > 0);
	const ready = useRepoValue((repo) => !!repo.get(SETTINGS_ID));
	const Icon = spaceIcon(useRepoValue((repo) => repo.get(SETTINGS_ID)?.settings?.icon));
	const chevron = (
		<ChevronRight
			className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")}
			size={13}
		/>
	);
	const row = cn(
		"flex items-center gap-2 rounded-lg pr-2",
		touch ? "py-2 text-[15px]" : "py-1 text-sm",
	);
	return (
		<section aria-label={space.name} className="mt-4" data-space-block={space.id}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: pointer shortcuts (drag, right-click); the row's buttons and "…" menu serve the keyboard */}
			<div
				className={cn(
					"group/space flex h-7 items-center gap-0.5 rounded-lg",
					touch ? "px-3" : "mx-2 px-2",
					over && "bg-hover ring-1 ring-marker",
				)}
				draggable={!touch && shown.length > 1}
				onContextMenu={touch ? undefined : menu.onContextMenu}
				onDragLeave={() => setOver(false)}
				onDragOver={(e) => {
					if (!movable(dragged.entry) || dragged.entry.space === space.id) return;
					e.preventDefault();
					setOver(true);
				}}
				onDragStart={(e) => {
					dragged.entry = null;
					dragged.block = space.id;
					carryText(e.dataTransfer, space.name);
					e.dataTransfer.effectAllowed = "move";
				}}
				onDrop={(e) => {
					e.preventDefault();
					setOver(false);
					const d = dragged.entry;
					dragged.entry = null;
					if (movable(d) && d.space !== space.id) void moveTo(d.id, d.space, space.id);
				}}
			>
				{/* late: it is not to pop up whenever the mouse crosses the sidebar, nor to stay over the row above */}
				<Tip delay={700} hoverable={false} label={placeOf(space, t)}>
					<Button
						aria-expanded={open}
						className="group/fold -ml-2 flex min-w-0 flex-1 items-center self-stretch pl-1 gap-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground hover:text-fg"
						onClick={() => setOpen(!open)}
						variant="plain"
					>
						{/* with the mouse where a click folds, or by keys, the chevron takes its place; a phone has it at the end */}
						<span className="grid shrink-0 place-items-center" data-space-icon>
							<Icon
								className={cn(
									"[grid-area:1/1]",
									!touch && "group-hover/fold:invisible group-focus-visible/fold:invisible",
								)}
								size={14}
							/>
							{!touch && (
								<span className="invisible [grid-area:1/1] group-hover/fold:visible group-focus-visible/fold:visible">
									{chevron}
								</span>
							)}
						</span>
						<span className="min-w-0 truncate">{space.name}</span>
						{/* the divider between the workspaces runs on from the name */}
						<span className="ml-1 h-px min-w-4 flex-1 bg-line" data-space-divider />
						{touch && chevron}
					</Button>
				</Tip>
				{/* on hover, by keys (not after a click) or with the menu open the divider makes room for them;
				    on a phone always there */}
				<div
					className={
						touch
							? "contents"
							: "flex w-0 items-center gap-0.5 overflow-hidden group-has-[:focus-visible]/space:w-auto group-hover/space:w-auto has-[[aria-expanded=true]]:w-auto"
					}
				>
					{ready && (
						<IconButton
							className={touch ? "p-1.5" : undefined}
							icon={Plus}
							iconSize={14}
							label={t("nav.newPinned")}
							onClick={() => {
								const last = sidebarRoots(repo.index()).at(-1);
								createAndOpen({ pinned: keyBetween(last?.pinned ?? null, null) }, repo, space.id);
							}}
							size="xs"
						/>
					)}
					<MoreMenu
						// into the page, not back over the sidebar
						align="left"
						className={touch ? "p-1.5" : undefined}
						iconSize={14}
						label={t("space.menu", { name: space.name })}
						menu={touch ? undefined : menu}
						size="xs"
					>
						{(close) => <SpaceMenu close={close} space={space} />}
					</MoreMenu>
				</div>
			</div>
			{/* set up as soon as it is in step with the server */}
			{open && !ready && (
				<p className={cn(row, "pl-[30px] text-muted-foreground", !touch && "mx-2")}>
					{t("app.syncing")}
				</p>
			)}
			{open && ready && (
				<div className={cn("flex flex-col gap-2.5", !touch && "px-2")}>
					<TypeTiles divided={pins} here={here} touch={touch} />
					<PinnedTree here={here} touch={touch} />
					<TypeNav here={here} touch={touch} />
				</div>
			)}
		</section>
	);
});

function SpaceMenu({ space, close }: { space: Space; close: () => void }) {
	const { t } = useT();
	const { shown } = useAccounts();
	const entry = (Icon: LucideIcon, label: string, action: () => void) => (
		<MenuItem
			icon={<Icon size={14} />}
			onClick={() => {
				close();
				action();
			}}
		>
			{label}
		</MenuItem>
	);
	// up and down among the blocks seen (the hidden ones keep their place in the order)
	const at = shown.findIndex((s) => s.id === space.id);
	const move = (to: Space, before: boolean) =>
		moveSpace(space.id, to.id, before).catch(() => notify(t("account.offline")));
	return (
		<>
			{entry(Settings, t("space.settings"), () => openSpaceSettings(space.id))}
			{entry(Waypoints, t("nav.graph"), () => navigate("/graph", { space: space.id }))}
			{/* as unticking it in the selector above; the last one shown stays */}
			{shown.length > 1 && (
				<>
					{entry(EyeOff, t("space.hide"), () =>
						setShown(shown.filter((s) => s.id !== space.id).map((s) => s.id)),
					)}
					<div className="my-1 border-t border-line" />
					{at > 0 && entry(ArrowUp, t("space.moveUp"), () => move(shown[at - 1]!, true))}
					{at < shown.length - 1 &&
						entry(ArrowDown, t("space.moveDown"), () => move(shown[at + 1]!, false))}
				</>
			)}
		</>
	);
}
