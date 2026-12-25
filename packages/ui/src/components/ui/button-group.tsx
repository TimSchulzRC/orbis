// shadcn/ui's button group (only the group itself): buttons side by side, joined into one frame.

import type * as React from "react";
import { cn } from "../../lib/utils";

function ButtonGroup({ className, ...props }: React.ComponentProps<"div">) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: a row of buttons, not form fields; a fieldset brings its own frame and spacing
		<div
			className={cn(
				"flex w-fit items-stretch *:focus-visible:relative *:focus-visible:z-10 *:not-first:rounded-l-none *:not-first:border-l-0 *:not-last:rounded-r-none",
				className,
			)}
			data-slot="button-group"
			role="group"
			{...props}
		/>
	);
}

export { ButtonGroup };
