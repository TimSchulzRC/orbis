import { DropdownMenu as Menu } from "radix-ui";
import type * as React from "react";
import { cn } from "../../lib/utils";

const CONTENT =
	"z-50 max-h-[min(70vh,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-md outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0";
const ITEM =
	"tap-row flex w-full cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm outline-hidden hover:bg-hover data-[highlighted]:bg-hover data-[state=open]:bg-hover";

/** For `onSelect`: runs it and leaves the menu open. */
export const keepOpen = (run?: () => void) => (e: Event) => {
	e.preventDefault();
	run?.();
};

const DropdownMenu = Menu.Root;
const DropdownMenuTrigger = Menu.Trigger;
const DropdownMenuSub = Menu.Sub;

function DropdownMenuContent({ className, ...props }: React.ComponentProps<typeof Menu.Content>) {
	return (
		<Menu.Portal>
			<Menu.Content
				className={cn(CONTENT, className)}
				collisionPadding={8}
				data-slot="dropdown-menu-content"
				sideOffset={4}
				{...props}
			/>
		</Menu.Portal>
	);
}

function DropdownMenuItem({ className, ...props }: React.ComponentProps<typeof Menu.Item>) {
	return <Menu.Item className={cn(ITEM, className)} data-slot="dropdown-menu-item" {...props} />;
}

function DropdownMenuCheckboxItem(props: React.ComponentProps<typeof Menu.CheckboxItem>) {
	return <Menu.CheckboxItem className={ITEM} data-slot="dropdown-menu-checkbox-item" {...props} />;
}

function DropdownMenuSubTrigger(props: React.ComponentProps<typeof Menu.SubTrigger>) {
	return <Menu.SubTrigger className={ITEM} data-slot="dropdown-menu-sub-trigger" {...props} />;
}

function DropdownMenuSubContent({
	className,
	...props
}: React.ComponentProps<typeof Menu.SubContent>) {
	return (
		<Menu.Portal>
			<Menu.SubContent
				alignOffset={-5}
				className={cn(CONTENT, className)}
				collisionPadding={8}
				data-slot="dropdown-menu-sub-content"
				{...props}
			/>
		</Menu.Portal>
	);
}

function DropdownMenuSeparator() {
	return <Menu.Separator className="my-1 h-px bg-line" />;
}

export {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
};
