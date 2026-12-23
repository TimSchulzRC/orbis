import { ICONS } from "@orbis/core/palette";
import { cn } from "../lib/utils";
import { ICON } from "./icons";
import { Button } from "./primitives";

/** The icons to choose from, for a type or a workspace. */
export function IconGrid({
	value,
	color,
	onPick,
}: {
	value: string;
	color?: string;
	onPick: (icon: string) => void;
}) {
	return (
		<div className="grid grid-cols-8 gap-1">
			{ICONS.map((n) => {
				const Icon = ICON[n] ?? ICON.circle!;
				return (
					<Button
						aria-label={n}
						aria-pressed={value === n}
						className={cn("tap rounded-md p-1.5 hover:bg-hover", value === n && "bg-hover")}
						key={n}
						onClick={() => onPick(n)}
						variant="plain"
					>
						<Icon size={16} style={{ color }} />
					</Button>
				);
			})}
		</div>
	);
}
