import { type ReactNode, useId } from "react";
import { Input } from "../../components/ui/input";
import { useT } from "../../i18n";
import { ErrorText } from "../../ui/ErrorText";
import { Button } from "../../ui/primitives";

/** The form of an account dialog: `submit` names its button, `ready` is false until all is filled in. */
export function DialogForm({
	hint,
	submit,
	danger,
	ready,
	busy,
	error,
	onSubmit,
	onCancel,
	children,
}: {
	hint: string;
	submit: string;
	danger?: boolean;
	ready: boolean;
	busy: boolean;
	error: string;
	onSubmit: () => void;
	onCancel: () => void;
	children: ReactNode;
}) {
	const { t } = useT();
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (!busy) onSubmit();
			}}
		>
			<p className="mb-4 text-sm text-muted-foreground">{hint}</p>
			<div className="space-y-3">{children}</div>
			<ErrorText className="mt-3" error={error} />
			<div className="mt-4 flex gap-2">
				<Button disabled={busy} onClick={onCancel} type="button" variant="outline">
					{t("cancel")}
				</Button>
				<Button disabled={busy || !ready} type="submit" variant={danger ? "danger" : "ghost"}>
					{submit}
				</Button>
			</div>
		</form>
	);
}

export function PasswordField({
	label,
	value,
	onChange,
	...input
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	autoComplete: "current-password" | "new-password";
	minLength?: number;
	disabled: boolean;
}) {
	const id = useId();
	return (
		<label className="block text-sm" htmlFor={id}>
			{label}
			<Input
				{...input}
				className="mt-1 block"
				id={id}
				onChange={(e) => onChange(e.target.value)}
				required
				type="password"
				value={value}
			/>
		</label>
	);
}
