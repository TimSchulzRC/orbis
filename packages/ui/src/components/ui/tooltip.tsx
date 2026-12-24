import { Tooltip as TooltipPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "../../lib/utils";

/** The look of every tooltip in the app: this one and the `title` tooltips (ui/TitleTips.tsx). */
export const TIP_CLASS =
	"rounded-md border border-line bg-popover px-2 py-1 text-xs leading-snug text-popover-foreground shadow-md";

/** With `card`, a small card instead of the label (the legend of the tray's marks). */
const CARD_CLASS =
	"rounded-xl border border-line bg-surface p-3 text-[13px] text-fg shadow-[var(--shadow-pop)]";

/**
 * For icon-only controls; shows on hover and keyboard focus, never on touch. Give the control no
 * `title`, or the browser shows its own tooltip as well. With `card`, `label` is what a screen reader
 * hears; `off` keeps it shut; `delay` is how long the mouse has to rest on it, in ms;
 * `hoverable` false: gone once the mouse leaves the control, also towards the tooltip.
 */
function Tip({
	label,
	children,
	side = "top",
	className,
	card,
	off,
	delay = 300,
	hoverable = true,
}: {
	label: React.ReactNode;
	children: React.ReactElement;
	side?: "top" | "right" | "bottom" | "left";
	className?: string;
	card?: React.ReactNode;
	off?: boolean;
	delay?: number;
	hoverable?: boolean;
}) {
	return (
		<TooltipPrimitive.Provider
			delayDuration={delay}
			disableHoverableContent={!hoverable}
			skipDelayDuration={400}
		>
			<TooltipPrimitive.Root open={off ? false : undefined}>
				<TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
				<TooltipPrimitive.Portal>
					<TooltipPrimitive.Content
						align={card ? "start" : "center"}
						aria-label={card && typeof label === "string" ? label : undefined}
						className={cn(
							"z-[100] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0",
							card ? CARD_CLASS : TIP_CLASS,
							className,
						)}
						collisionPadding={8}
						side={side}
						sideOffset={card ? 10 : 6}
					>
						{card ?? label}
					</TooltipPrimitive.Content>
				</TooltipPrimitive.Portal>
			</TooltipPrimitive.Root>
		</TooltipPrimitive.Provider>
	);
}

export { Tip };
