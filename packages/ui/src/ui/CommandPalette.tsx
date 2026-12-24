import type { Item } from "@orbis/core/model";
import { snippet } from "@orbis/core/search";
import { statusOf } from "@orbis/core/traits";
import {
	ChevronRight,
	FileText,
	History,
	House,
	Inbox,
	type LucideIcon,
	Paperclip,
	Plus,
	Search,
	SlidersHorizontal,
	Trash2,
	Waypoints,
} from "lucide-react";
import {
	Fragment,
	type ReactNode,
	type RefObject,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useAccounts } from "../accounts";
import { createAndOpen } from "../actions";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { itemPath, openItem, spaceHref, useOnChange, useWindowKeys } from "../hooks";
import { getLang, setLang, titleOf, useT } from "../i18n";
import { modName } from "../lib/platform";
import { cn } from "../lib/utils";
import { setTheme } from "../theme";
import { captureSpace, openShelf } from "./inbox";
import { InTray, ItemIcon, RelTime, StatusPill, TypeGlyph } from "./item-look";
import { Button, Kbd } from "./primitives";
import { shortPath } from "./Row";
import { useReplicas } from "./Spaces";
import { openSettings } from "./settings-open";
import { openNewType } from "./type-edit";

/** Search hits shown for a query. The palette is the only search, so it lists more than fit at once. */
const MAX_HITS = 30;
/** Recently changed items shown before anything is typed. */
const RECENT_COUNT = 8;

type Entry =
	| { kind: "item"; id: string; space: string; excerpt: string }
	| { kind: "create"; type: string | null; title: string }
	| { kind: "nav"; label: string; path: string; icon: ReactNode }
	| { kind: "cmd"; label: string; run: () => void };

const icon = (Icon: LucideIcon) => <Icon className="text-muted-foreground" size={16} />;

const keyOf = (it: Entry) => {
	if (it.kind === "item") return `item:${it.space}:${it.id}`;
	if (it.kind === "create") return `create:${it.type ?? ""}`;
	if (it.kind === "nav") return `nav:${it.path}`;
	return `cmd:${it.label}`;
};

/** Opens it on ⌘K and `openPalette`. The state is here, not in App: opening must not render the page again. */
export function PaletteHost() {
	const [query, setQuery] = useState<string | null>(null);
	useWindowKeys((e) => {
		// a field may have used it already (⌘K on selected text makes a link)
		if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
		e.preventDefault();
		setQuery((q) => (q === null ? "" : null));
	});
	useEffect(() => {
		const show = (e: Event) => setQuery((e as CustomEvent<string | undefined>).detail ?? "");
		window.addEventListener("orbis:palette", show);
		return () => window.removeEventListener("orbis:palette", show);
	}, []);
	return <CommandPalette onClose={() => setQuery(null)} query={query} />;
}

/** Always rendered, so it can fade out: `query` is the text it opens with, null closes it. */
export function CommandPalette({ query, onClose }: { query: string | null; onClose: () => void }) {
	const { t } = useT();
	const open = query !== null;
	const input = useRef<HTMLInputElement>(null);
	const previous = useRef<Element | null>(null);
	return (
		<Dialog
			onOpenChange={(o) => {
				if (!o) onClose();
			}}
			open={open}
		>
			<DialogContent
				aria-describedby={undefined}
				// at a fixed height from the top: centred, it would move as the list of hits grows and shrinks
				// the page shows faintly through it: the backdrop has blurred it already, a second blur here
				// would only cost
				className="top-[max(1rem,4vh)] flex max-h-[min(26.25rem,80vh)] translate-y-0 flex-col gap-0 overflow-hidden rounded-2xl border-fg/10 bg-bg/90 p-0 shadow-2xl sm:top-[max(min(25vh,calc(90vh-26.25rem)),10vh)] sm:max-w-xl"
				onCloseAutoFocus={(e) => {
					e.preventDefault();
					// comes after the fade: what the chosen entry opened may have the focus by now
					if (document.activeElement !== document.body) return;
					const el = previous.current;
					if (el instanceof HTMLElement && el.isConnected) el.focus({ preventScroll: true });
				}}
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					previous.current = document.activeElement;
					input.current?.focus();
				}}
				overlayClassName="bg-bg/60 backdrop-blur-xs"
			>
				<DialogTitle className="sr-only">{t("palette.label")}</DialogTitle>
				<PaletteBody initial={query ?? ""} input={input} onClose={onClose} open={open} />
			</DialogContent>
		</Dialog>
	);
}

function PaletteBody({
	initial,
	input,
	open,
	onClose,
}: {
	initial: string;
	input: RefObject<HTMLInputElement | null>;
	open: boolean;
	onClose: () => void;
}) {
	const { t, lang } = useT();
	const [q, setQ] = useState(initial);
	const [sel, setSel] = useState(0);
	const listRef = useRef<HTMLDivElement>(null);
	// opened again while it still fades out: the same body, so it starts over here
	const closing = useRef(false);
	useOnChange(open, () => {
		if (open && closing.current) {
			setQ(initial);
			setSel(0);
			input.current?.focus();
		}
		closing.current = !open;
	});
	const { shown } = useAccounts();
	const repos = useReplicas(shown.map((s) => s.id));
	const repoOf = (space: string) => repos[shown.findIndex((s) => s.id === space)] ?? repos[0]!;
	const several = shown.length > 1;
	const nameOf = (space: string) => shown.find((s) => s.id === space)?.name ?? "";
	const navs: [label: string, path: string, icon: ReactNode][] = [
		[t("nav.home"), "#/", icon(House)],
		[t("nav.inbox"), "#/inbox", icon(Inbox)],
		...shown.flatMap((s, n) => {
			const ix = repos[n]!.index();
			const of = (label: string) => (several ? `${label} · ${s.name}` : label);
			return [
				[of(t("below.untyped")), spaceHref(s.id, "/notes"), icon(FileText)],
				...ix
					.typesInOrder()
					.map((x): (typeof navs)[number] => [
						of(ix.typePlural(x.id)),
						spaceHref(s.id, itemPath(x.id)),
						<TypeGlyph key={x.id} schema={x.schema} />,
					]),
				[of(t("nav.files")), spaceHref(s.id, "/files"), icon(Paperclip)],
				[of(t("nav.graph")), spaceHref(s.id, "/graph"), icon(Waypoints)],
				[of(t("space.settings")), spaceHref(s.id, "/settings"), icon(SlidersHorizontal)],
			] satisfies typeof navs;
		}),
		[t("nav.activity"), "#/activity", icon(History)],
		[t("nav.trash"), "#/trash", icon(Trash2)],
	];
	const captureIn = captureSpace() ?? shown[0]!.id;
	const repo = repoOf(captureIn);
	const ix = repo.index();
	const cmds: [string, () => void][] = [
		[t("palette.cmd.sortInbox"), () => openShelf()],
		[t("nav.settings"), openSettings],
		[t("palette.cmd.newType"), () => openNewType(captureIn)],
		[t("palette.cmd.language"), () => setLang(getLang() === "de" ? "en" : "de")],
		...(["system", "light", "dark"] as const).map((v): [string, () => void] => [
			t("palette.cmd.theme", { name: t(`theme.${v}`) }),
			() => setTheme(v),
		]),
	];

	const query = q.trim();
	// not again for every arrow key and every row the mouse passes
	const found = `${shown.map((s) => s.id).join()} ${repos.map((r) => r.getVersion()).join()}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `found` stands for the workspaces and their data
	const hits = useMemo(() => {
		// interleave the workspaces' hits, since each list is ranked by its own search
		const perSpace = repos.map((spaceRepo, n) =>
			(query ? spaceRepo.search(query, MAX_HITS) : spaceRepo.live()).map((h) => ({
				h,
				space: shown[n]!.id,
			})),
		);
		const best: { h: Item; space: string }[] = query
			? Array.from({ length: MAX_HITS }, (_, i) => perSpace.map((list) => list[i]))
					.flat()
					.filter((x) => !!x)
					.slice(0, MAX_HITS)
			: perSpace
					.flat()
					.sort((a, b) => b.h.updated - a.h.updated)
					.slice(0, RECENT_COUNT);
		return best.map(({ h, space }) => ({
			kind: "item" as const,
			id: h.id,
			space,
			// shown only for a hit that lies nowhere: the others show their place
			excerpt:
				query && h.body && !repoOf(space).index().parentOf(h.id) ? snippet(h.body, query, 90) : "",
		}));
	}, [query, found]);

	const items: Entry[] = (() => {
		const out: Entry[] = [];
		const lq = query.toLowerCase();
		const matches = (label: string) =>
			label
				.toLowerCase()
				.split(/\s+/)
				.some((w) => w.startsWith(lq)) || label.toLowerCase().startsWith(lq);
		const toNav = ([label, path, icon]: (typeof navs)[number]) => ({
			kind: "nav" as const,
			label,
			path,
			icon,
		});
		out.push(...navs.filter(([label]) => query && matches(label)).map(toNav));
		if (query)
			out.push(
				...cmds
					.filter(([label]) => matches(label))
					.map(([label, run]) => ({ kind: "cmd" as const, label, run })),
			);
		out.push(...hits);
		if (query)
			out.push(
				...[null, ...ix.typesByName().map((x) => x.id)].map((type) => ({
					kind: "create" as const,
					type,
					title: query,
				})),
			);
		else out.push(...navs.map(toNav));
		return out;
	})();

	const groupOf = (it: Entry) =>
		it.kind === "item"
			? t(query ? "palette.group.hits" : "today.recentTitle")
			: t(
					it.kind === "nav"
						? "palette.group.goTo"
						: it.kind === "cmd"
							? "palette.group.commands"
							: "palette.group.create",
				);
	const keys = [
		[t("palette.keys.choose"), "↑", "↓"],
		[t("palette.keys.open"), "↵"],
		[t("palette.keys.new"), modName(lang), "↵"],
		[t("palette.keys.close"), "Esc"],
	];

	useEffect(() => {
		listRef.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
	}, [sel]);

	const run = (it: Entry) => {
		if (!open) return; // a second Enter or click while it fades out
		onClose();
		if (it.kind === "item") openItem(it.id, { space: it.space });
		else if (it.kind === "create")
			createAndOpen({ type: it.type, title: it.title }, repo, captureIn);
		else if (it.kind === "nav") location.hash = it.path;
		else if (it.kind === "cmd") it.run();
	};

	const row = (it: Entry, i: number) => {
		const active = i === sel;
		const common = {
			"data-i": i,
			onMouseEnter: () => setSel(i),
			onClick: () => run(it),
			className: cn(
				"flex min-h-8 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm",
				active && "bg-fg/8",
			),
		};
		if (it.kind === "item") {
			const ix = repoOf(it.space).index();
			const item = ix.get(it.id)!;
			const status = statusOf(item, ix.schemaOf(item));
			const path = ix.ancestors(item.id);
			return (
				<Button variant="plain" {...common}>
					<ItemIcon item={item} />
					<span className="min-w-0 flex-1">
						<span className="block truncate">{titleOf(item, t)}</span>
						{path.length > 0 ? (
							<span className="block truncate text-xs text-muted-foreground">
								{shortPath(path)}
							</span>
						) : (
							it.excerpt && (
								<span className="block truncate text-xs text-muted-foreground">{it.excerpt}</span>
							)
						)}
					</span>
					<InTray item={item} ix={ix} />
					{status && <StatusPill group={status.group} option={status.option} small />}
					{several && (
						<span className="max-w-28 shrink-0 truncate text-xs text-muted-foreground">
							{nameOf(it.space)}
						</span>
					)}
					<span className="min-w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground max-sm:hidden">
						<RelTime ts={item.updated} />
					</span>
				</Button>
			);
		}
		if (it.kind === "create")
			return (
				<Button variant="plain" {...common}>
					<Plus className="text-muted-foreground" size={16} />
					<span className="flex-1 truncate">
						{it.type ? t("palette.newTyped", { name: ix.typeName(it.type) }) : t("palette.new")}{" "}
						<span className="font-medium">{t("palette.quoted", { text: it.title })}</span>
					</span>
					{it.type && <TypeGlyph schema={ix.types.get(it.type)?.schema} size={14} />}
					{several && (
						<span className="max-w-28 shrink-0 truncate text-xs text-muted-foreground">
							{nameOf(captureIn)}
						</span>
					)}
				</Button>
			);
		if (it.kind === "cmd")
			return (
				<Button variant="plain" {...common}>
					<ChevronRight className="text-muted-foreground" size={16} />
					<span className="flex-1">{it.label}</span>
				</Button>
			);
		return (
			<Button variant="plain" {...common}>
				{it.icon}
				<span className="min-w-0 flex-1 truncate">{it.label}</span>
			</Button>
		);
	};

	return (
		<>
			<div className="relative">
				<Search
					aria-hidden
					className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground"
					size={16}
				/>
				<Input
					className="bg-transparent py-3.5 pl-10 pr-4 text-base placeholder:text-muted-foreground"
					onChange={(e) => {
						setQ(e.target.value);
						setSel(0);
					}}
					onKeyDown={(e) => {
						if (e.key === "ArrowDown") {
							e.preventDefault();
							setSel((s) => Math.min(items.length - 1, s + 1));
						} else if (e.key === "ArrowUp") {
							e.preventDefault();
							setSel((s) => Math.max(0, s - 1));
						} else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && q.trim()) {
							e.preventDefault();
							run({ kind: "create", type: null, title: q.trim() });
						} else if (e.key === "Enter" && items[sel]) {
							e.preventDefault();
							run(items[sel]!);
						}
					}}
					placeholder={t("palette.placeholder")}
					ref={input}
					value={q}
					variant="bare"
				/>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto p-2 pt-0" ref={listRef}>
				{items.map((it, i) => (
					<Fragment key={keyOf(it)}>
						{(i === 0 || items[i - 1]!.kind !== it.kind) && (
							<div
								className={cn(
									"px-2 py-1.5 text-xs font-medium text-muted-foreground",
									i > 0 && "mt-1.5",
								)}
							>
								{groupOf(it)}
							</div>
						)}
						{row(it, i)}
					</Fragment>
				))}
			</div>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-fg/7 bg-fg/[0.025] px-4 py-2.5 text-xs font-medium text-muted-foreground">
				{keys.map(([label, ...caps]) => (
					<span className="inline-flex items-center gap-1" key={label}>
						{caps.map((cap) => (
							<Kbd key={cap}>{cap}</Kbd>
						))}
						{label}
					</span>
				))}
			</div>
		</>
	);
}
