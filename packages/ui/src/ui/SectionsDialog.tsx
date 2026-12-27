// The frame the app's settings and "Edit type" share: a dialog with its sections on the left (when
// narrow in a row above) and the page of the current one on the right, under the path to it.
import { ArrowLeft, X } from "lucide-react";
import {
	type ComponentProps,
	type ComponentType,
	type ReactNode,
	useLayoutEffect,
	useRef,
} from "react";
import { DialogContent, Dialog as DialogRoot, DialogTitle } from "../components/ui/dialog";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { Button, IconButton } from "./primitives";

export function SectionsDialog({
	className,
	name,
	lead,
	label,
	tabs,
	path,
	page,
	onBack,
	onClose,
	onOpenAutoFocus,
	children,
}: {
	/** The dialog's size. */
	className: string;
	/** What is set here: over the sections, and first in the path. */
	name: string;
	/** Before the name over the sections. */
	lead?: ReactNode;
	/** Names the navigation. */
	label: string;
	tabs: ReactNode;
	/** The way to the page after `name`: the last one is the page, the ones before lead back to theirs. */
	path: { label: string; onClick?: () => void }[];
	/** Tells one page from another: each starts scrolled to the top. */
	page: string;
	onBack?: () => void;
	onClose: () => void;
	onOpenAutoFocus?: (e: Event) => void;
	children: ReactNode;
}) {
	const { t } = useT();
	const previous = useRef(document.activeElement as HTMLElement | null);
	const scroller = useRef<HTMLDivElement>(null);
	// before the effects of the new page, which may scroll to an entry
	// biome-ignore lint/correctness/useExhaustiveDependencies: another page is what it reacts to
	useLayoutEffect(() => {
		if (scroller.current) scroller.current.scrollTop = 0;
	}, [page]);
	return (
		<DialogRoot
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			open
		>
			<DialogContent
				aria-describedby={undefined}
				className={cn(
					"flex flex-col gap-0 overflow-hidden rounded-2xl bg-bg p-0 md:flex-row",
					className,
				)}
				onCloseAutoFocus={(e) => {
					e.preventDefault();
					if (previous.current?.isConnected) previous.current.focus({ preventScroll: true });
				}}
				onOpenAutoFocus={onOpenAutoFocus}
			>
				<nav
					aria-label={label}
					className="flex shrink-0 flex-col border-b border-line bg-surface-2/50 md:w-56 md:border-b-0 md:border-r"
				>
					<div className="flex h-12 shrink-0 items-center gap-2 px-4">
						{lead}
						<span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
					</div>
					{tabs}
				</nav>
				<div className="flex min-h-0 min-w-0 flex-1 flex-col">
					<div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-5">
						{onBack && (
							<IconButton
								className="-ml-2"
								icon={ArrowLeft}
								label={t("nav.back")}
								onClick={onBack}
							/>
						)}
						<DialogTitle className="flex min-w-0 flex-1 items-center gap-2 text-sm font-normal">
							<PathStep label={name} />
							{path.slice(0, -1).map((step) => (
								<PathStep key={step.label} {...step} />
							))}
							<span className="truncate font-medium text-fg">{path.at(-1)!.label}</span>
						</DialogTitle>
						<IconButton icon={X} label={t("close")} onClick={onClose} />
					</div>
					<div className="min-h-0 flex-1 overflow-y-auto" ref={scroller}>
						<div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">{children}</div>
					</div>
				</div>
			</DialogContent>
		</DialogRoot>
	);
}

function PathStep({ label, onClick }: { label: string; onClick?: () => void }) {
	return (
		<>
			{onClick ? (
				<Button
					className="truncate text-muted-foreground hover:text-fg"
					onClick={onClick}
					variant="plain"
				>
					{label}
				</Button>
			) : (
				<span className="truncate text-muted-foreground">{label}</span>
			)}
			<span className="text-faint">/</span>
		</>
	);
}

export function SectionTab({
	icon: Icon,
	label,
	current,
	count,
	className,
	...rest
}: {
	icon: ComponentType<{ size?: number; className?: string }>;
	label: string;
	current: boolean;
	count?: number;
} & Pick<ComponentProps<typeof Button>, "className" | "onClick" | "ref">) {
	return (
		<Button
			{...rest}
			aria-current={current ? "page" : undefined}
			className={cn(
				"tap-y flex min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-hover hover:text-fg focus-visible:-outline-offset-2 max-md:flex-auto max-md:justify-center max-md:px-2 md:w-full",
				current ? "bg-hover font-medium text-fg" : "text-muted-foreground",
				className,
			)}
			variant="plain"
		>
			<Icon className="shrink-0 max-sm:hidden" size={15} />
			<span className="min-w-0 truncate md:flex-1">{label}</span>
			{count !== undefined && (
				<span className="text-xs tabular-nums text-muted-foreground max-sm:hidden">{count}</span>
			)}
		</Button>
	);
}
