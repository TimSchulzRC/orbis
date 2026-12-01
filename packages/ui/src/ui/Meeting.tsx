// Recording a meeting (../meeting.ts): the sidebar's row starts it and, while it runs, shows how
// long, what is being said, and the button to end it. Without the sidebar a small pill in the top
// row does the same. Only in the desktop app on a Mac that can (platform.ts: meeting).

import { clock } from "@orbis/core/meeting";
import { Mic, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { openItem } from "../hooks";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import {
	canRecordMeetings,
	type MeetingState,
	startMeeting,
	stopMeeting,
	useMeeting,
} from "../meeting";
import { Button, IconButton } from "./primitives";

/** Seconds since `since`, counting on. */
function useElapsed(since?: number) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!since) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [since]);
	return since ? (now - since) / 1000 : 0;
}

function useStatus(m: MeetingState): string {
	const { t } = useT();
	const elapsed = useElapsed(m.phase === "recording" ? m.since : undefined);
	switch (m.phase) {
		case "starting":
			return t("meeting.starting");
		case "preparing":
			return t("meeting.preparing");
		case "recording":
			return t("meeting.recording", { time: clock(elapsed) });
		case "stopping":
			return t("meeting.stopping");
		case "summarizing":
			return m.progress && m.progress.total > 1
				? t("meeting.summarizingPart", {
						part: m.progress.done + 1,
						total: m.progress.total,
					})
				: t("meeting.summarizing");
		default:
			return "";
	}
}

const Dot = ({ on }: { on: boolean }) => (
	<span
		aria-hidden
		className={cn(
			"inline-block size-2 shrink-0 rounded-full",
			on ? "animate-pulse bg-danger" : "bg-muted-foreground",
		)}
	/>
);

const openNote = (m: MeetingState) => m.id && openItem(m.id, { space: m.space });

/** The sidebar's row: "Record meeting", or the recording. `rowClass`: the look of its neighbours. */
export function MeetingRow({ rowClass }: { rowClass: string }) {
	const { t } = useT();
	const m = useMeeting();
	const status = useStatus(m);
	if (!canRecordMeetings()) return null;
	if (m.phase === "idle")
		return (
			<Button className={rowClass} onClick={() => void startMeeting()} variant="plain">
				<Mic size={16} /> {t("meeting.start")}
			</Button>
		);
	return (
		<div className="flex flex-col rounded-md bg-hover" data-meeting={m.phase}>
			<div className="flex items-center">
				<Button
					className={cn(rowClass, "min-w-0 flex-1 bg-transparent text-fg hover:bg-transparent")}
					onClick={() => openNote(m)}
					variant="plain"
				>
					<span className="flex size-4 shrink-0 items-center justify-center">
						<Dot on={m.phase === "recording"} />
					</span>
					<span className="truncate tabular-nums">{status}</span>
				</Button>
				{m.phase === "recording" && (
					<IconButton
						className="mr-1"
						icon={Square}
						iconSize={14}
						label={t("meeting.stop")}
						onClick={() => void stopMeeting()}
						size="sm"
					/>
				)}
			</div>
			{m.live && (
				// the newest words: the text grows at its end, so it is cut off at its start
				<p className="flex justify-end overflow-hidden whitespace-nowrap pb-1.5 pl-9 pr-2.5 text-xs text-muted-foreground">
					<span>{m.live.slice(-200)}</span>
				</p>
			)}
		</div>
	);
}

/** Without the sidebar: the recording as a pill, only while there is one. */
export function MeetingPill({ className }: { className?: string }) {
	const { t } = useT();
	const m = useMeeting();
	const status = useStatus(m);
	if (m.phase === "idle") return null;
	return (
		<div
			className={cn(
				"flex h-8 items-center gap-1 rounded-full border border-line bg-surface pl-3 pr-1 text-xs",
				className,
			)}
			data-meeting={m.phase}
		>
			<Button
				className="flex items-center gap-2 tabular-nums"
				onClick={() => openNote(m)}
				variant="plain"
			>
				<Dot on={m.phase === "recording"} /> {status}
			</Button>
			{m.phase === "recording" ? (
				<IconButton
					icon={Square}
					iconSize={12}
					label={t("meeting.stop")}
					onClick={() => void stopMeeting()}
					size="sm"
				/>
			) : (
				<span className="w-2" />
			)}
		</div>
	);
}
