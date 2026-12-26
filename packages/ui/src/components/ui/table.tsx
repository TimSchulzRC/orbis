import type * as React from "react";
import { cn } from "../../lib/utils";
import { ScrollX } from "../../ui/ScrollX";

/** `head` is a copy of the table's head, which stays at the top of the page while the rows scroll. */
function Table({
	className,
	head,
	...props
}: React.ComponentProps<"table"> & { head?: React.ReactNode }) {
	const table = { ...props, className: cn("w-full caption-bottom text-sm", className) };
	return (
		<ScrollX className="w-full" head={head && <table {...table}>{head}</table>}>
			<table data-slot="table" {...table} />
		</ScrollX>
	);
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
	return <thead className={cn("[&_tr]:border-b", className)} data-slot="table-header" {...props} />;
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
	return (
		<tbody
			className={cn("[&_tr:last-child]:border-0", className)}
			data-slot="table-body"
			{...props}
		/>
	);
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
	return (
		<tr
			className={cn(
				"border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
				className,
			)}
			data-slot="table-row"
			{...props}
		/>
	);
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
	return (
		<th
			className={cn(
				"h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground",
				className,
			)}
			data-slot="table-head"
			{...props}
		/>
	);
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
	return (
		<td
			className={cn("p-2 align-middle whitespace-nowrap", className)}
			data-slot="table-cell"
			{...props}
		/>
	);
}

export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow };
