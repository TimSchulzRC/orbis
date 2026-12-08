import { CircleFadingArrowUp, Cloud, CloudOff, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { refresh, useAccounts } from "../accounts";
import { Tip } from "../components/ui/tooltip";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { desktop } from "../platform";
import {
	applyUpdate,
	checkForUpdate,
	type UpdateNotes,
	useUpdate,
	useUpdateNotes,
} from "../update";
import { Button } from "./primitives";
import { useReplicas } from "./Spaces";
import { notify } from "./toasts";

/** One turn of the arrows (Tailwind's animate-spin): they always make whole ones before they go. */
const TURN = 1000;
/** How long the arrows turn after a click on "offline" if no connection comes back. */
const RECONNECT_WAIT = 5000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sync of all workspaces on this device (offline as soon as one is) and a new version. A click
 * reconnects, updates, or checks for a new version. Hovering a new version shows what it brings,
 * like T3 Code.
 */
export function StatusButton({ className }: { className?: string }) {
	const { t } = useT();
	const { spaces } = useAccounts();
	const update = useUpdate();
	const notes = useUpdateNotes();
	const replicas = useReplicas(spaces.map((s) => s.id));
	const statuses = replicas.map((r) => r.status);
	const online = statuses.every((s) => s.online);
	const pending = statuses.reduce((n, s) => n + s.pending, 0);
	const synced = statuses.every((s) => s.synced);
	const [busy, setBusy] = useState<"checking" | "connecting" | null>(null);
	useEffect(() => {
		if (online) setBusy((b) => (b === "connecting" ? null : b));
	}, [online]);

	const reconnect = async () => {
		setBusy("connecting");
		for (const r of replicas) if (!r.status.online) r.connect();
		void refresh();
		await pause(RECONNECT_WAIT);
		setBusy((b) => (b === "connecting" ? null : b));
	};
	const lookForUpdate = async () => {
		setBusy("checking");
		// a failed check (offline, GitHub refuses) is no "up to date"
		const found = await checkForUpdate().catch(() => null);
		setBusy(null);
		if (found === null) notify.error(t("app.checkFailed"));
		else if (!found) notify(t("app.upToDate"));
	};

	type Look = {
		key: string;
		icon: typeof Cloud;
		label: string;
		hint?: string;
		tone?: string;
		turn?: boolean;
		run?: () => void;
	};
	const turning = (label: string): Look => ({ key: "turn", icon: RefreshCw, label, turn: true });
	const look: Look =
		update === "applying"
			? turning(t("app.updating"))
			: !online
				? busy === "connecting"
					? turning(t("sync.reconnecting"))
					: {
							key: "offline",
							icon: CloudOff,
							label: pending ? t("sync.offline", { count: pending }) : t("sync.offlineNone"),
							hint: t("sync.clickReconnect"),
							tone: "text-warn",
							run: () => void reconnect(),
						}
				: update === "ready"
					? {
							key: "update",
							icon: CircleFadingArrowUp,
							label: t("app.newVersion"),
							// a desktop app that cannot replace itself: its installer, in the browser
							// (apps/web/src/update.ts)
							hint: t(desktop && !desktop.canInstall ? "app.clickDownload" : "app.clickUpdate"),
							tone: "text-link",
							run: applyUpdate,
						}
					: update === "loading"
						? turning(t("app.updateLoading"))
						: busy === "checking"
							? turning(t("app.checking"))
							: pending
								? turning(t("sync.pending", { count: pending }))
								: !synced
									? turning(t("sync.catchingUp"))
									: {
											key: "ok",
											icon: Cloud,
											label: t("sync.ok"),
											hint: t("app.clickCheck"),
											run: () => void lookForUpdate(),
										};
	const changes = look.key === "update" && notes?.changes.length ? notes : null;
	return (
		<Tip
			card={changes && <Changes hint={look.hint} label={look.label} notes={changes} />}
			className={changes ? undefined : "max-w-64"}
			label={
				look.hint ? (
					<>
						<span className="block">{look.label}</span>
						<span className="block opacity-70">{look.hint}</span>
					</>
				) : (
					look.label
				)
			}
			side="top"
		>
			<Button
				aria-disabled={!look.run}
				aria-label={look.label}
				className={cn(
					"tap inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-hover",
					look.tone ?? "text-muted-foreground hover:text-fg",
					!look.run && "cursor-default",
					className,
				)}
				data-status={look.key}
				onClick={look.run}
				variant="plain"
			>
				<SwapIcon look={{ key: look.key, icon: look.icon, turn: look.turn }} />
			</Button>
		</Tip>
	);
}

/** What the update changes, one list per release, newest first; long lists scroll. */
function Changes({ label, hint, notes }: { label: string; hint?: string; notes: UpdateNotes }) {
	const { t } = useT();
	return (
		<div className="w-80 max-w-[calc(100vw-32px)]">
			<p className="font-semibold">{label}</p>
			{hint && <p className="text-muted-foreground">{hint}</p>}
			<div className="mt-2 max-h-[min(420px,60vh)] space-y-2.5 overflow-y-auto">
				{notes.changes.map((c) => (
					<div key={c.version}>
						<p className="text-xs text-muted-foreground">
							{t("app.newIn", { version: c.version })}
						</p>
						<ul className="mt-1 list-disc space-y-0.5 pl-4.5 leading-snug">
							{c.items.map((item) => (
								<li key={item}>{item}</li>
							))}
						</ul>
					</div>
				))}
			</div>
			{notes.page && (
				<a
					className="mt-2.5 inline-block text-xs text-link hover:underline"
					href={notes.page}
					rel="noreferrer"
					target="_blank"
				>
					{t("app.releaseNotes")}
				</a>
			)}
		</div>
	);
}

type IconLook = { key: string; icon: typeof Cloud; turn?: boolean };
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A new icon waits until the old one has shrunk away (.icon-shrink), then grows in (.icon-grow). */
function SwapIcon({ look }: { look: IconLook }) {
	const [shown, setShown] = useState(look);
	const [leaving, setLeaving] = useState(false);
	const [changed, setChanged] = useState(false); // the first icon is just there, without growing in
	const latest = useRef(look);
	latest.current = look;
	// something asked to turn while the old icon went: it turns (once at least) even if done already
	const asked = useRef<IconLook | null>(null);
	if (look.turn && look.key !== shown.key) asked.current = look;
	// since when the shown icon turns: it goes only after whole turns, upright
	const turning = useRef(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new icon that turns starts its turn now, so its key is the trigger
	useEffect(() => {
		turning.current = shown.turn ? performance.now() : 0;
	}, [shown.key, shown.turn]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `look` is a new object on every render; only its key and turning matter
	useEffect(() => {
		if (look.key === shown.key) return setShown(look); // same icon (it may turn or not)
		if (still()) return setShown(look);
		const go = () => {
			setLeaving(true);
			setChanged(true);
		};
		if (!turning.current) return go();
		const turned = performance.now() - turning.current;
		const timer = setTimeout(go, Math.max(1, Math.ceil(turned / TURN)) * TURN - turned);
		return () => clearTimeout(timer);
	}, [look.key, look.turn, shown.key]);
	const Icon = shown.icon;
	return (
		<span
			className={leaving ? "icon-shrink" : changed ? "icon-grow" : "inline-flex"}
			key={shown.key + (leaving ? ":out" : "")}
			onAnimationEnd={(e) => {
				if (!leaving || e.target !== e.currentTarget) return; // the turning icon inside has its own animation
				setLeaving(false);
				setShown(latest.current.turn ? latest.current : (asked.current ?? latest.current));
				asked.current = null;
			}}
		>
			<Icon className={cn(shown.turn && "animate-spin")} size={17} />
		</span>
	);
}
