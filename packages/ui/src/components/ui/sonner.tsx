import { OctagonXIcon } from "lucide-react";
import type * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useTheme } from "../../theme";

const Toaster = (props: ToasterProps) => {
	const { resolved } = useTheme();

	return (
		<Sonner
			className="toaster group"
			icons={{ error: <OctagonXIcon className="size-4" /> }}
			style={
				{
					"--normal-bg": "var(--popover)",
					"--normal-text": "var(--popover-foreground)",
					"--normal-border": "var(--border)",
					"--border-radius": "var(--radius)",
				} as React.CSSProperties
			}
			theme={resolved}
			{...props}
		/>
	);
};

export { Toaster };
