// A workbook's cell styles: number formats, fonts, fills and alignment, with their colours as CSS.

import { attr, elements, firstTag, inside, isOn, tags } from "./xml";

export interface CellStyle {
	/** The number format's code. */
	fmt: string;
	bold?: boolean;
	italic?: boolean;
	underline?: boolean;
	strike?: boolean;
	/** Font size in points, when not the workbook's default. */
	size?: number;
	color?: string;
	fill?: string;
	align?: "left" | "center" | "right" | "justify" | "fill" | "centerContinuous" | "distributed";
	valign?: "top" | "center";
	wrap?: boolean;
	indent?: number;
}

// ---------- colours ----------

/** The legacy palette (indexed colours 0–63). */
const INDEXED = [
	"000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
	"000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
	"800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080",
	"9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
	"000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF",
	"00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
	"3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
	"003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
]; // biome-ignore format: a table

/** The theme's colours in the order cells refer to them, with Office's own as the default. */
const THEME = {
	lt1: "FFFFFF",
	dk1: "000000",
	lt2: "E7E6E6",
	dk2: "44546A",
	accent1: "4472C4",
	accent2: "ED7D31",
	accent3: "A5A5A5",
	accent4: "FFC000",
	accent5: "5B9BD5",
	accent6: "70AD47",
	hlink: "0563C1",
	folHlink: "954F72",
};

export function themeColors(xml: string | undefined): string[] {
	const scheme = inside(xml ?? "", "clrScheme");
	return Object.entries(THEME).map(([name, fallback]) => {
		const colour = inside(scheme, name);
		return (
			/srgbClr\s+val="([0-9A-Fa-f]{6})"/.exec(colour)?.[1] ??
			/lastClr="([0-9A-Fa-f]{6})"/.exec(colour)?.[1] ??
			fallback
		);
	});
}

/** A colour element's attributes (rgb, theme, indexed, tint) as CSS, or undefined for "automatic". */
function color(attrs: string | undefined, theme: string[]): string | undefined {
	if (!attrs || isOn(attr(attrs, "auto"))) return undefined;
	let hex: string | undefined;
	const rgb = attr(attrs, "rgb");
	const th = attr(attrs, "theme");
	const ix = attr(attrs, "indexed");
	if (rgb && /^[0-9A-Fa-f]{6,8}$/.test(rgb)) hex = rgb.slice(-6);
	else if (th !== undefined) hex = theme[Number(th)];
	else if (ix !== undefined) hex = INDEXED[Number(ix)]; // 64: the system's text colour
	if (!hex) return undefined;
	const tint = Number(attr(attrs, "tint") ?? 0);
	return `#${tint ? tinted(hex, tint) : hex.toLowerCase()}`;
}

/** Excel's tint: towards white (> 0) or black (< 0) in HLS lightness. */
function tinted(hex: string, tint: number): string {
	const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [
		number,
		number,
		number,
	];
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	let l = (max + min) / 2;
	let h = 0;
	let s = 0;
	if (max !== min) {
		const d = max - min;
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
		h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
		h /= 6;
	}
	l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
	// without saturation q = p = l: a grey
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
	const p = 2 * l - q;
	const channel = (t: number) => {
		const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
		if (u < 1 / 6) return p + (q - p) * 6 * u;
		if (u < 1 / 2) return q;
		if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
		return p;
	};
	return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)]
		.map((x) =>
			Math.round(Math.min(1, Math.max(0, x)) * 255)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("");
}

// ---------- styles ----------

type Font = Pick<CellStyle, "bold" | "italic" | "underline" | "strike" | "size" | "color">;

function readFonts(xml: string, theme: string[]): Font[] {
	return elements(inside(xml, "fonts"), "font").map(({ inner }) => {
		const flag = (name: string) => {
			const attrs = firstTag(inner, name);
			return attrs !== undefined && !["0", "false", "none"].includes(attr(attrs, "val") ?? "");
		};
		return {
			bold: flag("b"),
			italic: flag("i"),
			underline: flag("u"),
			strike: flag("strike"),
			size: Number(attr(firstTag(inner, "sz"), "val")) || undefined,
			color: color(firstTag(inner, "color"), theme),
		};
	});
}

function readFills(xml: string, theme: string[]): (string | undefined)[] {
	return elements(inside(xml, "fills"), "fill").map(({ inner }) => {
		const find = (name: string) => color(firstTag(inner, name), theme);
		const pattern = attr(firstTag(inner, "patternFill"), "patternType");
		if (pattern && pattern !== "none")
			return find("fgColor") ?? (pattern === "solid" ? undefined : find("bgColor"));
		return firstTag(inner, "gradientFill") === undefined ? undefined : find("color");
	});
}

function readAlignment(attrs: string | undefined): Partial<CellStyle> {
	const align = attr(attrs, "horizontal");
	const valign = attr(attrs, "vertical");
	return {
		align: align && align !== "general" ? (align as CellStyle["align"]) : undefined,
		valign: valign === "top" || valign === "center" ? valign : undefined,
		wrap: isOn(attr(attrs, "wrapText")),
		indent: Number(attr(attrs, "indent") ?? 0),
	};
}

/**
 * The styles cells name by their index, and the size of the workbook's default font. `formatOf`
 * gives a built-in number format's code.
 */
export function readStyles(
	xml: string | undefined,
	theme: string[],
	formatOf: (id: number) => string,
): { styles: CellStyle[]; baseSize: number } {
	if (!xml) return { styles: [{ fmt: "General" }], baseSize: 11 };
	const formats = new Map(
		tags(xml, "numFmt").map((a) => [Number(attr(a, "numFmtId")), attr(a, "formatCode")]),
	);
	const fonts = readFonts(xml, theme);
	const fills = readFills(xml, theme);
	const baseSize = fonts[0]?.size ?? 11;
	const styles = elements(inside(xml, "cellXfs"), "xf").map(({ attrs, inner }): CellStyle => {
		const index = (name: string) => Number(attr(attrs, name) ?? 0);
		const font = fonts[index("fontId")];
		return {
			...font,
			...readAlignment(firstTag(inner, "alignment")),
			fmt: formats.get(index("numFmtId")) ?? formatOf(index("numFmtId")),
			size: font?.size === baseSize ? undefined : font?.size,
			fill: fills[index("fillId")],
		};
	});
	return { styles: styles.length ? styles : [{ fmt: "General" }], baseSize };
}
