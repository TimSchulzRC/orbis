import type * as React from "react";
import { cn } from "../../lib/utils";

function Badge({ className, ...props }: React.ComponentProps<"span">) {
	return (
		<span
			className={cn(
				"inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-[color,box-shadow] [&>svg]:pointer-events-none [&>svg]:size-3 border-border text-foreground",
				className,
			)}
			data-slot="badge"
			{...props}
		/>
	);
}

export { Badge };
