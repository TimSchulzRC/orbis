import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";
import { cn } from "../../lib/utils";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
	return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
	return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

/** Shared by everything that opens over the page (dialogs, palette, phone menu, tray panel). */
const BACKDROP = "fixed inset-0 z-50 bg-black/40 backdrop-blur-sm";

/** For overlays that don't use a dialog's own overlay. */
function Backdrop({ className, ...props }: React.ComponentProps<"div">) {
	return <div className={cn(BACKDROP, className)} data-slot="backdrop" {...props} />;
}

/**
 * What a dialog shows lies inside it, not beside it: Radix gives each child of a portal its own
 * place at the end of the body, so a backdrop that was gone before its dialog came back on top of it
 * when the dialog was opened again while fading out. Its fade is the content's fade too.
 */
function DialogOverlay({
	className,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
	return (
		<DialogPrimitive.Overlay
			className={cn(
				BACKDROP,
				"data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
				className,
			)}
			data-slot="dialog-overlay"
			{...props}
		/>
	);
}

/** A notice at the bottom ("Undo") stays usable over a dialog: a click on it does not close the dialog. */
const onToast = (e: Event) => !!(e.target as Element | null)?.closest?.("[data-sonner-toaster]");

function DialogContent({
	className,
	overlayClassName,
	children,
	onInteractOutside,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { overlayClassName?: string }) {
	return (
		<DialogPortal data-slot="dialog-portal">
			<DialogOverlay className={overlayClassName}>
				<DialogPrimitive.Content
					className={cn(
						"fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background p-6 shadow-lg outline-none data-[state=closed]:animate-out data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:zoom-in-95 sm:max-w-lg",
						className,
					)}
					data-slot="dialog-content"
					onInteractOutside={(e) => {
						if (onToast(e)) e.preventDefault();
						onInteractOutside?.(e);
					}}
					{...props}
				>
					{children}
				</DialogPrimitive.Content>
			</DialogOverlay>
		</DialogPortal>
	);
}

/**
 * A panel at the right edge (from the bottom on phones). `modal`: over the page with a backdrop;
 * otherwise beside it, without one (the dialog root gets `modal={false}` too).
 */
function SheetContent({
	className,
	children,
	onInteractOutside,
	modal = true,
	...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { modal?: boolean }) {
	const panel = (
		// `duration-200` is for sliding in and out; without `transition-none` a dragged width would lag
		<DialogPrimitive.Content
			className={cn(
				"fixed z-50 flex flex-col border-line bg-surface outline-none transition-none duration-200 data-[state=closed]:animate-out data-[state=open]:animate-in",
				"inset-y-0 right-0 w-(--side-panel) border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
				"max-md:inset-x-0 max-md:top-auto max-md:max-h-[88dvh] max-md:w-full max-md:rounded-t-2xl max-md:border-t max-md:border-l-0 max-md:pb-safe max-md:data-[state=closed]:slide-out-to-bottom max-md:data-[state=open]:slide-in-from-bottom",
				modal && "shadow-2xl",
				className,
			)}
			data-slot="sheet-content"
			onInteractOutside={(e) => {
				if (onToast(e)) e.preventDefault();
				onInteractOutside?.(e);
			}}
			{...props}
		>
			{children}
		</DialogPrimitive.Content>
	);
	return (
		<DialogPortal>
			{/* lighter than a dialog's: the page stays readable beside the panel */}
			{modal ? (
				<DialogOverlay className="bg-black/30 backdrop-blur-none duration-200">
					{panel}
				</DialogOverlay>
			) : (
				panel
			)}
		</DialogPortal>
	);
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
			data-slot="dialog-header"
			{...props}
		/>
	);
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
	return (
		<DialogPrimitive.Title
			className={cn("text-lg leading-none font-semibold", className)}
			data-slot="dialog-title"
			{...props}
		/>
	);
}

export {
	Backdrop,
	Dialog,
	DialogContent,
	DialogHeader,
	DialogOverlay,
	DialogPortal,
	DialogTitle,
	SheetContent,
};

/** Layout-preserving modal for mobile sheets and media viewer. */
function ModalSurface({
	children,
	title,
	onClose,
	enabled = true,
}: {
	children: React.ReactElement;
	title: string;
	onClose: () => void;
	enabled?: boolean;
}) {
	const previous = React.useRef<HTMLElement | null>(
		typeof document === "undefined" ? null : (document.activeElement as HTMLElement),
	);
	if (!enabled) return children;
	return (
		<Dialog
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			open
		>
			<DialogPortal>
				<DialogTitle className="sr-only">{title}</DialogTitle>
				<DialogPrimitive.Content
					aria-describedby={undefined}
					asChild
					onCloseAutoFocus={(event) => {
						event.preventDefault();
						if (previous.current?.isConnected) previous.current.focus({ preventScroll: true });
					}}
				>
					{children}
				</DialogPrimitive.Content>
			</DialogPortal>
		</Dialog>
	);
}

export { ModalSurface };
