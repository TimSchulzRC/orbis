import { Check, MoreHorizontal, Plus, X } from "lucide-react";
import {
	type ComponentProps,
	type ComponentType,
	type CSSProperties,
	createContext,
	type MouseEvent,
	type ReactNode,
	useRef,
	useState,
} from "react";
import { Button as ShadcnButton } from "../components/ui/button";
import {
	DialogContent,
	DialogHeader,
	Dialog as DialogRoot,
	DialogTitle,
	useFocusReturn,
} from "../components/ui/dialog";
import { PopoverAnchor, PopoverContent, Popover as PopoverRoot } from "../components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { onMenuKey } from "./arrow-keys";

const VARIANTS = {
	ghost: "ghost",
	primary: "default",
	outline: "outline",
	danger: "destructive",
	"danger-outline": "outline",
	plain: "plain",
} as const;

/** The app's only button. `plain` has no look of its own, the caller styles it. */
export function Button({
	variant = "ghost",
	small,
	className,
	type,
	...rest
}: Omit<ComponentProps<typeof ShadcnButton>, "variant" | "size"> & {
	variant?: keyof typeof VARIANTS;
	small?: boolean;
}) {
	if (variant === "plain")
		return <ShadcnButton className={className} size="none" type={type} variant="plain" {...rest} />;
	return (
		<ShadcnButton
			aria-label={rest["aria-label"] ?? rest.title}
			size="sm"
			type={type ?? "button"}
			variant={VARIANTS[variant]}
			{...rest}
			className={cn(
				"tap h-auto rounded-lg px-2.5 py-1.5",
				small && "px-1.5 py-0.5",
				variant === "danger-outline" && "text-danger",
				className,
			)}
		/>
	);
}

const ICON_SIZES = { md: "rounded-lg p-1.5", sm: "rounded-md p-1", xs: "rounded p-0.5" };

/** `md` for bars and heads, `sm`/`xs` in rows. Forwards button props, so it works as a popover trigger. */
export function IconButton({
	label,
	icon: Icon,
	size = "md",
	iconSize = 16,
	className,
	...rest
}: {
	label: string;
	icon: ComponentType<{ size?: number }>;
	size?: keyof typeof ICON_SIZES;
	iconSize?: number;
} & Omit<ComponentProps<"button">, "children">) {
	return (
		<ShadcnButton
			aria-label={label}
			size="none"
			title={label}
			type="button"
			variant="plain"
			{...rest}
			className={cn(
				"tap inline-flex items-center justify-center text-muted-foreground transition-colors hover:bg-hover hover:text-fg disabled:opacity-40",
				ICON_SIZES[size],
				className,
			)}
		>
			<Icon size={iconSize} />
		</ShadcnButton>
	);
}

export const REVEAL = {
	any: "opacity-0 group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100",
	row: "opacity-0 group-hover/row:opacity-100 focus:opacity-100 pointer-coarse:opacity-100",
	head: "opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
};

/** `menu` from useContextMenu also opens it at the mouse on a right click. */
export function MoreMenu({
	children,
	label,
	align = "right",
	size = "md",
	iconSize,
	className,
	menu,
	...rest
}: {
	children: (close: () => void) => ReactNode;
	label?: string;
	align?: "left" | "right";
	size?: keyof typeof ICON_SIZES;
	iconSize?: number;
	className?: string;
	menu?: ContextMenu;
} & Omit<ComponentProps<"button">, "children" | "onClick">) {
	const { t } = useT();
	return (
		<Popover
			align={menu?.point ? "left" : align}
			onOpenChange={menu?.onOpenChange}
			open={menu?.open}
			point={menu?.point}
			trigger={(p) => (
				<IconButton
					{...rest}
					{...p}
					className={className}
					icon={MoreHorizontal}
					iconSize={iconSize}
					label={label ?? t("more")}
					size={size}
				/>
			)}
		>
			{children}
		</Popover>
	);
}

type ContextMenu = {
	open: boolean;
	point: { x: number; y: number } | null;
	onOpenChange: (o: boolean) => void;
	onContextMenu: (e: MouseEvent) => void;
};

/** Put `onContextMenu` on the row and pass the whole object as MoreMenu's `menu`. */
export function useContextMenu(): ContextMenu {
	const [open, setOpen] = useState(false);
	const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
	return {
		open,
		point,
		// keep the point while the menu fades out, else it jumps to the "…" button over the next rows
		// and catches a right click meant for them
		onOpenChange: (o) => {
			setOpen(o);
			if (o) setPoint(null);
		},
		onContextMenu: (e) => {
			e.preventDefault();
			e.stopPropagation();
			// right clicks inside the open menu bubble to the row through the portal
			if (!e.currentTarget.contains(e.target as Node)) return;
			setPoint({ x: e.clientX, y: e.clientY });
			setOpen(true);
		},
	};
}

/** One look for every "+ …" entry point. Forwards button props, so it works as a popover trigger. */
export function AddButton({ children, className, ...rest }: ComponentProps<"button">) {
	return (
		<ShadcnButton
			size="none"
			type="button"
			variant="plain"
			{...rest}
			className={cn(
				"tap-y inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-hover hover:text-fg",
				className,
			)}
		>
			<Plus size={12} /> {children}
		</ShadcnButton>
	);
}

/** At most one per section head. */
export function SectionAction({
	children,
	icon: Icon = Plus,
	...rest
}: Omit<ComponentProps<"button">, "className"> & { icon?: ComponentType<{ size?: number }> }) {
	return (
		<ShadcnButton
			className="tap-y flex h-7 items-center gap-1 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-hover hover:text-fg"
			size="none"
			type="button"
			variant="plain"
			{...rest}
		>
			<Icon size={14} /> {children}
		</ShadcnButton>
	);
}

export function EmptyValueButton(props: Omit<ComponentProps<"button">, "children" | "className">) {
	const { t } = useT();
	return (
		<ShadcnButton
			className="tap-y -ml-1 rounded px-1 text-muted-foreground hover:bg-hover hover:text-fg"
			size="none"
			variant="plain"
			{...props}
		>
			{t("props.empty")}
		</ShadcnButton>
	);
}

export function DraftBar({
	onDiscard,
	onSave,
	className,
	style,
}: {
	onDiscard: () => void;
	onSave: () => void;
	className?: string;
	style?: CSSProperties;
}) {
	const { t } = useT();
	return (
		<div
			className={cn(
				"flex flex-wrap items-center gap-2 rounded-lg border border-focus px-2.5 py-1.5 text-sm",
				className,
			)}
			role="status"
			style={style}
		>
			<span className="mr-auto min-w-0 truncate text-muted-foreground">{t("view.draft")}</span>
			<Button onClick={onDiscard} variant="outline">
				{t("view.discard")}
			</Button>
			<Button onClick={onSave} variant="primary">
				{t("view.save")}
			</Button>
		</div>
	);
}

/** `fill` centres it in the whole area. */
export function PagePlaceholder({ children, fill }: { children: ReactNode; fill?: boolean }) {
	return (
		<div
			className={
				fill
					? "flex h-full items-center justify-center text-muted-foreground"
					: "mx-auto max-w-3xl px-6 py-16 text-center text-muted-foreground"
			}
		>
			{children}
		</div>
	);
}

/** For a whole empty surface, one sentence and at most one button. Leave an empty section out instead. */
export function Empty({
	icon,
	title,
	children,
}: {
	icon?: ReactNode;
	title: string;
	children?: ReactNode;
}) {
	return (
		<div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
			{icon && <div className="text-muted-foreground">{icon}</div>}
			<div className="text-[15px] text-muted-foreground">{title}</div>
			{children && <div className="max-w-sm text-sm text-muted-foreground">{children}</div>}
		</div>
	);
}

/** Design rules § 2.1: at most one action or switch on the right, no symbol before the title. */
export function SectionTitle({
	children,
	count,
	right,
	className,
}: {
	children: ReactNode;
	count?: ReactNode;
	right?: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("mb-2.5 flex min-h-8 items-center gap-2", className)}>
			<h2 className="truncate text-[15px] font-semibold leading-[22px] text-fg">{children}</h2>
			{count !== undefined && count !== null && count !== "" && (
				<span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{count}</span>
			)}
			{right && <div className="ml-auto flex shrink-0 items-center gap-1.5">{right}</div>}
		</div>
	);
}

/**
 * Set by a card around a list (a query block): a list that brings its own card leaves it out
 * and lines its outer edges up with the card's padding.
 */
export const InCard = createContext(false);

/** Design rules § 2.9: never nest a card in a card. */
export function Card({ className, ...rest }: ComponentProps<"div">) {
	return <div {...rest} className={cn("rounded-xl border border-line bg-surface", className)} />;
}

export function Kbd({ children }: { children: ReactNode }) {
	return (
		<kbd className="rounded border border-line bg-surface-2 px-1 font-mono text-[10px] text-muted-foreground">
			{children}
		</kbd>
	);
}

/** Rows by the hundred have closed menus: Radix and `children` only come in once one opens. */
export function Popover({
	trigger,
	children,
	open,
	onOpenChange,
	align = "left",
	triggerClass,
	point,
	aside,
}: {
	trigger: (p: { onClick: () => void; "aria-expanded": boolean }) => ReactNode;
	children: ReactNode | ((close: () => void) => ReactNode);
	open?: boolean;
	onOpenChange?: (o: boolean) => void;
	align?: "left" | "right";
	triggerClass?: string;
	/** e.g. a right click, opens there instead of below the trigger */
	point?: { x: number; y: number } | null;
	/** Out of sight for a moment, while something from it is dragged to what lies below it. */
	aside?: boolean;
}) {
	const [inner, setInner] = useState(false);
	const anchor = useRef<HTMLSpanElement>(null);
	const previous = useRef<HTMLElement | null>(null);
	const openedAt = useRef(0);
	const byKeyboard = useRef(false);
	const isOpen = open ?? inner;
	// stays once it was open, so that it can fade out
	const [used, setUsed] = useState(isOpen);
	if (isOpen && !used) setUsed(true);
	const setOpen = (next: boolean) => {
		if (next) {
			previous.current = document.activeElement as HTMLElement;
			openedAt.current = performance.now();
			byKeyboard.current = !!document.activeElement?.matches(":focus-visible");
		}
		if (open === undefined) setInner(next);
		onOpenChange?.(next);
	};
	// restore focus only if nothing took it meanwhile – taking it from another badge's menu would close that menu
	const restoreFocus = (e: Event) => {
		e.preventDefault();
		const now = document.activeElement;
		if (previous.current?.isConnected && (!now || now === document.body))
			previous.current.focus({ preventScroll: true });
	};
	// a menu opened with the mouse has the focus itself: the first arrow leads to its first entry
	const focusMenu = (e: Event) => {
		const menu = e.currentTarget as HTMLElement;
		const first = menu.querySelector("input, textarea, select, a, button");
		if (byKeyboard.current || !first?.matches("[data-menu-item]")) return;
		e.preventDefault();
		menu.focus();
	};
	// what was pressed may be gone with its page (a view's settings): the arrow keys go on in the new one
	const keepFocus = (e: MouseEvent) => {
		const menu = e.currentTarget as HTMLElement;
		requestAnimationFrame(() => {
			if (menu.dataset.state === "open" && document.activeElement === document.body) menu.focus();
		});
	};
	const at = point && {
		getBoundingClientRect: () => DOMRect.fromRect({ x: point.x, y: point.y, width: 0, height: 0 }),
	};
	return (
		<>
			<span className={cn("relative inline-flex", triggerClass)} ref={anchor}>
				{trigger({ onClick: () => setOpen(!isOpen), "aria-expanded": isOpen })}
			</span>
			{used && (
				<PopoverRoot onOpenChange={setOpen} open={isOpen}>
					<PopoverAnchor virtualRef={at ? { current: at } : (anchor as { current: HTMLElement })} />
					<PopoverContent
						align={align === "right" ? "end" : "start"}
						className={cn(
							"z-50 max-h-[70vh] w-auto min-w-48 overflow-y-auto rounded-xl p-1",
							aside && "pointer-events-none opacity-0",
						)}
						data-popover
						onClick={keepFocus}
						onCloseAutoFocus={restoreFocus}
						onKeyDown={onMenuKey}
						onOpenAutoFocus={focusMenu}
						// the click that opens it again while it fades out began outside: it is not to close it
						onPointerDownOutside={(e) => {
							if (e.detail.originalEvent.timeStamp <= openedAt.current) e.preventDefault();
						}}
						sideOffset={4}
					>
						<PopoverBody close={() => setOpen(false)}>{children}</PopoverBody>
					</PopoverContent>
				</PopoverRoot>
			)}
		</>
	);
}

/** A component of its own: only rendered while the popover shows. */
function PopoverBody({
	children,
	close,
}: {
	children: ReactNode | ((close: () => void) => ReactNode);
	close: () => void;
}) {
	return typeof children === "function" ? children(close) : children;
}

export function MenuItem({
	children,
	onClick,
	danger,
	active,
	icon,
}: {
	children: ReactNode;
	onClick: () => void;
	danger?: boolean;
	active?: boolean;
	icon?: ReactNode;
}) {
	return (
		<Button
			aria-current={active || undefined}
			className={cn(
				"tap-row flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-hover outline-none focus-visible:bg-hover",
				danger && "text-danger",
				active && "font-medium",
			)}
			data-menu-item
			onClick={onClick}
			variant="plain"
		>
			{icon && (
				<span
					className={cn(
						"flex w-4 shrink-0 justify-center",
						danger ? "text-danger" : "text-muted-foreground",
					)}
				>
					{icon}
				</span>
			)}
			<span className="min-w-0 flex-1 truncate" data-menu-label>
				{children}
			</span>
			{active && <Check className="shrink-0 text-muted-foreground" size={14} />}
		</Button>
	);
}

export function Dialog({
	title,
	children,
	onClose,
	wide,
}: {
	title: string;
	children: ReactNode;
	onClose: () => void;
	wide?: boolean;
}) {
	const { t } = useT();
	const returnFocus = useFocusReturn();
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
					"flex max-h-[84vh] flex-col gap-0 overflow-hidden rounded-2xl p-0",
					wide ? "sm:max-w-2xl" : "sm:max-w-lg",
				)}
				onCloseAutoFocus={returnFocus}
			>
				<DialogHeader className="flex-row items-center gap-2 border-b border-line px-4 py-3 text-left">
					<DialogTitle className="flex-1 text-base">{title}</DialogTitle>
					<IconButton icon={X} label={t("close")} onClick={onClose} />
				</DialogHeader>
				<div className="min-h-0 overflow-y-auto p-4">{children}</div>
			</DialogContent>
		</DialogRoot>
	);
}

export function Seg<T extends string>({
	value,
	options,
	onChange,
	label,
}: {
	value: T;
	options: { value: T; label: ReactNode }[];
	onChange: (v: T) => void;
	label: string;
}) {
	return (
		<ToggleGroup
			aria-label={label}
			className="inline-flex rounded-lg border border-line bg-secondary p-0.5 text-xs"
			onValueChange={(v) => {
				if (v) onChange(v as T);
			}}
			type="single"
			value={value}
		>
			{options.map((o) => (
				<ToggleGroupItem
					className="tap h-auto px-2 py-0.5 text-xs data-[state=on]:bg-card data-[state=on]:font-medium data-[state=on]:shadow-sm dark:text-muted-foreground dark:data-[state=on]:bg-foreground/15 dark:data-[state=on]:text-foreground"
					key={o.value}
					value={o.value}
				>
					{o.label}
				</ToggleGroupItem>
			))}
		</ToggleGroup>
	);
}
