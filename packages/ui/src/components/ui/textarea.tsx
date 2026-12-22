import type * as React from "react";
import { cn } from "../../lib/utils";

/** `inline`: unframed, for text edited in place (a title, a description). */
function Textarea({
	className,
	variant = "default",
	...props
}: React.ComponentProps<"textarea"> & { variant?: "default" | "inline" }) {
	return (
		<textarea
			className={cn(
				"flex field-sizing-content min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,border-color,box-shadow] outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive md:text-sm dark:bg-input/30",
				variant === "default" && "framed",
				variant === "inline" && "min-h-0 rounded-none border-0 p-0 shadow-none dark:bg-transparent",
				className,
			)}
			data-slot="textarea"
			{...props}
		/>
	);
}

export { Textarea };
