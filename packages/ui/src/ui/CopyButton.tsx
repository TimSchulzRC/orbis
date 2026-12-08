// A button that copies a text, and shows a tick for a moment after.
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useT } from "../i18n";
import { IconButton } from "./primitives";

/** navigator.clipboard exists only in a secure context; opened as http://<address>, the old way copies. */
export function copyText(text: string) {
	if (navigator.clipboard) return void navigator.clipboard.writeText(text);
	const area = document.createElement("textarea");
	area.value = text;
	area.style.position = "fixed";
	area.style.opacity = "0";
	document.body.append(area);
	area.select();
	document.execCommand("copy");
	area.remove();
}

const COPIED_MS = 1500;

export function CopyButton({ text, label }: { text: string; label?: string }) {
	const { t } = useT();
	const [copied, setCopied] = useState(false);
	return (
		<IconButton
			icon={copied ? Check : Copy}
			iconSize={14}
			label={label ?? t("settings.copy")}
			onClick={() => {
				copyText(text);
				setCopied(true);
				setTimeout(() => setCopied(false), COPIED_MS);
			}}
			size="sm"
		/>
	);
}
