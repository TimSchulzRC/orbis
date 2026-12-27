// Several workspaces side by side. The selector choice is per device; each part of a page that
// belongs to one workspace sits in its SpaceScope, where useRepo and useFiles read that replica.

import { ChevronsUpDown, Plus } from "lucide-react";
import { Fragment, useId, useMemo, useSyncExternalStore } from "react";
import { replica, serverName, setShown, spaceById, useAccounts } from "../accounts";
import { Checkbox } from "../components/ui/checkbox";
import { navigate, parseHash, useSpaceId } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { desktop } from "../platform";
import type { Replica } from "../replicas";
import { globalPage, ScopeContext } from "../scope";
import { BrandLogo } from "./BrandLogo";
import { Button, MenuItem, Popover } from "./primitives";

/** A part of the page that belongs to workspace `id`. A link clicked inside opens there. */
export function SpaceScope({ id, children }: { id: string; children: React.ReactNode }) {
	const { active } = useAccounts();
	const value = useMemo(() => ({ id, ...replica(id) }), [id]);
	const onClickCapture = (e: React.MouseEvent) => {
		const modifiedClick = e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
		if (active?.id === id || e.defaultPrevented || modifiedClick) return;
		const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
		if (!href?.startsWith("#/") || href.startsWith("#/w/")) return;
		// a page of no workspace ("#/settings", "#/trash") stays one
		if (globalPage(href.slice(1).split("?")[0]!.split("/").filter(Boolean))) return;
		e.preventDefault();
		navigate(parseHash(href).rest, { space: id });
	};
	return (
		<ScopeContext.Provider value={value}>
			<div className="contents" data-space={id} onClickCapture={onClickCapture}>
				{children}
			</div>
		</ScopeContext.Provider>
	);
}

/** Shown only once there are several workspaces. */
export function SpaceEyebrow() {
	const { spaces } = useAccounts();
	const id = useSpaceId();
	if (spaces.length < 2) return null;
	return <p className="mb-0.5 text-[13px] text-muted-foreground">{spaceById(id ?? "")?.name}</p>;
}

/** The accounts on this device, each with what to call it: the app's own server's first, then the further ones. */
export function useServers() {
	const { t } = useT();
	const { account, remotes } = useAccounts();
	return [
		{
			server: undefined as string | undefined,
			email: account?.user.email ?? "",
			label: desktop
				? t("server.local")
				: remotes.length
					? t("server.accountOn", { email: account?.user.email ?? "", server: serverName() })
					: (account?.user.email ?? ""),
			lost: !!account?.lost,
		},
		...remotes.map((r) => ({
			server: r.url as string | undefined,
			email: r.account.user.email,
			label: t("server.accountOn", { email: r.account.user.email, server: serverName(r.url) }),
			lost: !!r.account.lost,
		})),
	];
}

/** Which workspaces are seen: the label says it ("All workspaces", one name, or the names); the menu ticks them. */
export function SpaceSelector({ className, onNew }: { className?: string; onNew: () => void }) {
	const { t } = useT();
	const boxId = useId();
	const { spaces, shown } = useAccounts();
	const servers = useServers();
	const ids = shown.map((s) => s.id);
	const label =
		shown.length === spaces.length && spaces.length > 1
			? t("space.all")
			: shown.map((s) => s.name).join(", ");
	const toggle = (id: string) => {
		const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
		if (next.length) setShown(next);
	};
	return (
		<Popover
			trigger={(p) => (
				// as wide and tall as a row of the navigation below; the logo centred over its icons
				<Button
					variant="plain"
					{...p}
					aria-label={t("space.choose")}
					className="flex h-8 w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-hover"
				>
					<BrandLogo className="-mx-0.5 size-5 shrink-0" />
					<span className="min-w-0 flex-1 truncate text-sm font-semibold">{label}</span>
					<ChevronsUpDown className="shrink-0 text-faint" size={14} />
				</Button>
			)}
			triggerClass={cn("min-w-0", className)}
		>
			{(close) => (
				<div className="w-72 p-1">
					{/* per account; several at once: boxes, not a choice of one */}
					{servers.map((g) => (
						<Fragment key={g.server ?? ""}>
							<p className="truncate px-2.5 pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
								{g.label}
								{g.lost && ` · ${t("account.signedOut")}`}
							</p>
							{spaces
								.filter((s) => s.server === g.server)
								.map((s) => (
									<label
										className="tap-row flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm hover:bg-hover has-[:focus-visible]:bg-hover"
										htmlFor={`${boxId}-${s.id}`}
										key={s.id}
									>
										<Checkbox
											checked={ids.includes(s.id)}
											className="size-4"
											data-menu-item
											disabled={ids.length === 1 && ids.includes(s.id)}
											id={`${boxId}-${s.id}`}
											onCheckedChange={() => toggle(s.id)}
										/>
										<span className="min-w-0 flex-1 truncate">{s.name}</span>
									</label>
								))}
						</Fragment>
					))}
					<div className="my-1 border-t border-line" />
					<MenuItem
						icon={<Plus size={14} />}
						onClick={() => {
							close();
							onNew();
						}}
					>
						{t("space.new")}
					</MenuItem>
				</div>
			)}
		</Popover>
	);
}

/**
 * A page's own choice (`value`, null for all) among the workspaces the sidebar's selector shows,
 * which it leaves as they are; with one shown there is nothing to choose. From "All", a chip shows
 * that workspace only; then chips toggle one by one, and none left is "All" again.
 */
export function SpaceFilter({
	className,
	value,
	onChange,
}: {
	className?: string;
	value: string[] | null;
	onChange: (ids: string[] | null) => void;
}) {
	const { t } = useT();
	const { shown } = useAccounts();
	if (shown.length < 2) return null;
	const pick = (id: string) => {
		if (!value) return onChange([id]);
		const next = value.includes(id) ? value.filter((x) => x !== id) : [...value, id];
		onChange(next.length ? next : null);
	};
	const on = (id: string) => !!value?.includes(id);
	const chip = (pressed: boolean) =>
		cn(
			"shrink-0 whitespace-nowrap rounded-full border px-3 py-1",
			pressed
				? "border-focus bg-surface text-fg"
				: "border-line text-muted-foreground hover:bg-hover hover:text-fg",
		);
	return (
		<fieldset
			aria-label={t("space.choose")}
			className={cn(
				"-mx-4 mb-4 flex min-w-0 gap-1 overflow-x-auto px-4 text-sm [scrollbar-width:none] md:mx-0 md:px-0",
				className,
			)}
		>
			<Button
				aria-pressed={!value}
				className={chip(!value)}
				onClick={() => onChange(null)}
				variant="plain"
			>
				{t("inbox.all")}
			</Button>
			{shown.map((s) => (
				<Button
					aria-pressed={on(s.id)}
					className={chip(on(s.id))}
					key={s.id}
					onClick={() => pick(s.id)}
					variant="plain"
				>
					{s.name}
				</Button>
			))}
		</fieldset>
	);
}

/** The replicas of these workspaces, re-rendering when any of them changes (with `status` also its sync status). */
export const useReplicas = (ids: string[], { status = false } = {}) =>
	useReplicaPart(ids, "repo", (r) => `${r.getVersion()}.${status ? r.getStatusVersion() : ""}`);

/** The file stores of these workspaces, re-rendering when any of them changes. */
export const useFileStores = (ids: string[]) => useReplicaPart(ids, "files", (f) => f.getVersion());

function useReplicaPart<P extends keyof Replica>(
	ids: string[],
	part: P,
	version: (x: Replica[P]) => string | number,
): Replica[P][] {
	const parts = ids.map((id) => replica(id)[part]);
	// a new subscription only when the list of workspaces changes, not with every new array
	const key = ids.join("\n");
	const subscribe = useMemo(() => {
		const subscribed = key ? key.split("\n").map((id) => replica(id)[part]) : [];
		return (l: () => void) => {
			const offs = subscribed.map((p) => p.subscribe(l));
			return () => {
				for (const off of offs) off();
			};
		};
	}, [key, part]);
	useSyncExternalStore(subscribe, () => parts.map(version).join());
	return parts;
}
