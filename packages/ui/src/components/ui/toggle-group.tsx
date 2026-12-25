import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "../../lib/utils";

function ToggleGroup({
	className,
	...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
	return (
		<ToggleGroupPrimitive.Root
			className={cn("flex w-fit items-center rounded-md", className)}
			data-slot="toggle-group"
			{...props}
		/>
	);
}

function ToggleGroupItem({
	className,
	...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
	return (
		<ToggleGroupPrimitive.Item
			className={cn(
				"inline-flex h-9 min-w-0 shrink-0 items-center justify-center gap-2 bg-transparent px-3 text-sm font-medium whitespace-nowrap transition-[color,box-shadow] first:rounded-l-md last:rounded-r-md hover:bg-muted hover:text-muted-foreground focus:z-10 focus-visible:z-10 disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-accent data-[state=on]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
				className,
			)}
			data-slot="toggle-group-item"
			{...props}
		/>
	);
}

export { ToggleGroup, ToggleGroupItem };
