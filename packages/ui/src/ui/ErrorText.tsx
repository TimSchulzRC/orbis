import { cn } from "../lib/utils";

/** What went wrong, read out by a screen reader when it appears; nothing without an error. */
export function ErrorText({ error, className }: { error: string; className?: string }) {
	return error ? (
		<p className={cn("text-sm text-danger", className)} role="alert">
			{error}
		</p>
	) : null;
}
