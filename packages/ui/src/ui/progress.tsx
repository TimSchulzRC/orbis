import { fmtPercent } from "@orbis/core/i18n";
import { Progress as ShadcnProgress } from "../components/ui/progress";
import { tr, useT } from "../i18n";
import { cn } from "../lib/utils";
import { EmptyDash } from "./item-look";

/** The hover text: "2 of 9 done, on every level below", or "120 of 300" for a progress from numbers. */
export function progressTitle(done: number, total: number, numbers?: boolean): string {
	return tr(numbers ? "progress.titleNumbers" : "progress.title", { done, total });
}

export function Progress({
	done,
	total,
	numbers,
	className,
}: {
	done: number;
	total: number;
	numbers?: boolean;
	className?: string;
}) {
	const pct = total ? Math.round((done / total) * 100) : 0;
	return (
		<ShadcnProgress
			aria-label={tr("progress.label")}
			aria-valuetext={`${done}/${total}`}
			className={cn(
				"h-1.5 bg-secondary [&_[data-slot=progress-indicator]]:bg-[var(--ok)]",
				className,
			)}
			title={progressTitle(done, total, numbers)}
			value={pct}
		/>
	);
}

/** "2/7"; a progress from numbers reads as its share ("40 %"), since "120/300" says pages, not how far. */
export function ProgressCount({
	done,
	total,
	numbers,
	className,
}: {
	done: number;
	total: number;
	numbers?: boolean;
	className?: string;
}) {
	const { lang } = useT();
	return (
		<span
			className={cn("tabular-nums", className)}
			title={total ? progressTitle(done, total, numbers) : undefined}
		>
			{!total ? "–" : numbers ? fmtPercent(lang, done / total) : `${done}/${total}`}
		</span>
	);
}

/** `inline` (rows, group heads) puts a short bar of `barClass` first, else the share leads and the bar fills the rest. */
export function PercentBar({
	done,
	total,
	numbers,
	inline,
	barClass,
}: {
	done: number;
	total: number;
	numbers?: boolean;
	inline?: boolean;
	barClass?: string;
}) {
	const { t, lang } = useT();
	if (!total) return inline ? null : <EmptyDash />;
	const share = done / total;
	const fill = (
		<span
			className="block h-full rounded-full"
			style={{ width: `${share * 100}%`, background: "var(--ok)" }}
		/>
	);
	if (inline)
		return (
			<span className="flex shrink-0 items-center gap-2">
				<span
					aria-hidden
					className={cn(
						"h-1.5 shrink-0 overflow-hidden rounded-full bg-surface-2 dark:bg-hover",
						barClass,
					)}
				>
					{fill}
				</span>
				<span className="shrink-0 text-xs tabular-nums text-muted-foreground">
					{fmtPercent(lang, share)}
				</span>
			</span>
		);
	return (
		<span className="flex w-full items-center gap-2" title={progressTitle(done, total, numbers)}>
			<span className="w-11 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
				{fmtPercent(lang, share)}
			</span>
			<span
				aria-label={t("progress.label")}
				aria-valuemax={100}
				aria-valuemin={0}
				aria-valuenow={Math.round(share * 100)}
				className="h-1 min-w-8 flex-1 overflow-hidden rounded-full bg-surface-2"
				role="progressbar"
			>
				{fill}
			</span>
		</span>
	);
}

/** Design rules § 2.3. `children`: shown instead of `desc`, which still names the bar. */
export function ProgressBand({
	done,
	total,
	desc,
	children,
}: {
	done: number;
	total: number;
	desc: string;
	children?: React.ReactNode;
}) {
	const { lang } = useT();
	if (!total) return null;
	const share = done / total;
	return (
		<div className="mt-[18px] flex flex-wrap items-center gap-x-3 gap-y-1">
			<div
				aria-label={desc}
				aria-valuemax={100}
				aria-valuemin={0}
				aria-valuenow={Math.round(share * 100)}
				className="h-2 w-[280px] overflow-hidden rounded-full bg-surface-2 max-md:w-auto max-md:flex-1 dark:bg-hover"
				role="progressbar"
			>
				<div
					className="h-full rounded-full"
					style={{ width: `${share * 100}%`, background: "var(--ok)" }}
				/>
			</div>
			<span className="text-[15px] font-semibold tabular-nums">{fmtPercent(lang, share)}</span>
			<span
				className={cn("min-w-0 text-[13px] text-muted-foreground", children && "max-md:basis-full")}
			>
				{children ?? desc}
			</span>
		</div>
	);
}
