import { DRAWING_INFO } from "@orbis/core/drawing";
import { fmtBytes } from "@orbis/core/i18n";
import { wikiLinkRe } from "@orbis/core/links";
import { PERSON } from "@orbis/core/mentions";
import type { Item } from "@orbis/core/model";
import type { Repo } from "@orbis/sync";
import { Marked, type Tokens } from "marked";
import { useEffect, useMemo, useRef } from "react";
import { drawingEmbedHTML, hydrateDrawings } from "../drawing/Drawing";
import { files as current, type DeviceFiles } from "../files";
import { itemPath, spaceHref, useFiles, useRepo, useSpaceId } from "../hooks";
import { getLang, tr } from "../i18n";
import { repo } from "../repo";
import { openLightbox } from "./Lightbox";
import { escapeHtml } from "./text";

const WIKILINK_AT_START = wikiLinkRe(true);

/** `alias` is the text after |, a width for files. */
interface WikiToken extends Tokens.Generic {
	type: "wikilink";
	raw: string;
	embed: boolean;
	target: string;
	alias?: string;
}

/** What the text being rendered belongs to: module state, because marked's renderers get no context. */
let context: { repo: Repo; space?: string; note?: string };

const md = new Marked({ gfm: true, breaks: true });
md.use({
	renderer: {
		// Never render raw HTML from notes or agent output; only a line break (in a table cell, where
		// a row is one line of Markdown, "<br>" is the way to break one).
		html: (t) => (/^<br\s*\/?>$/i.test(t.text.trim()) ? "<br>" : escapeHtml(t.text)),
		// a drawing block of the note this text belongs to
		code(t) {
			const { repo, space, note } = context;
			if (t.lang?.trim() !== DRAWING_INFO || !note) return false;
			const id = t.text.trim();
			return drawingEmbedHTML(note, id, repo.get(note)?.drawings?.[id], space);
		},
		link(t) {
			const text = this.parser.parseInline(t.tokens);
			if (t.href.startsWith(PERSON)) {
				const [person] = context.repo.index().peopleIn([t.href.slice(PERSON.length)]);
				return `<span class="mention">${person ? escapeHtml(`@${person.name}`) : text}</span>`;
			}
			const internal = t.href.startsWith("#");
			if (!internal) {
				let proto = "";
				try {
					proto = new URL(t.href, location.href).protocol;
				} catch {
					return text;
				}
				if (!["http:", "https:", "mailto:"].includes(proto)) return text;
			}
			return `<a href="${escapeHtml(t.href)}"${internal ? "" : ' target="_blank" rel="noopener"'}>${text}</a>`;
		},
	},
	extensions: [
		{
			name: "wikilink",
			level: "inline",
			start: (src: string) => src.match(/!?\[\[/)?.index,
			tokenizer(src: string): WikiToken | undefined {
				const match = WIKILINK_AT_START.exec(src);
				if (!match) return undefined;
				return {
					type: "wikilink",
					raw: match[0],
					embed: match[1] === "!",
					target: match[2]!.trim(),
					alias: match[4]?.slice(1),
				};
			},
			renderer(token) {
				const link = token as WikiToken; // made by the tokenizer above
				const { repo, space } = context;
				const item = repo.get(repo.resolveTitle(link.target));
				const file = item?.file;
				const size = link.alias && /^\d+$/.test(link.alias) ? Number(link.alias) : undefined;
				if (file && link.embed) return embedHTML(item, size, space);
				if (file)
					return `<a class="file-chip" href="${escapeHtml(spaceHref(space, itemPath(item.id)))}">📎 ${escapeHtml(link.alias || item.title)} <small>${fmtBytes(getLang(), file.size)}</small></a>`;
				// [[id]] without a text reads as the page's title, like in the editor
				const label = escapeHtml(link.alias || repo.get(link.target)?.title || link.target);
				return item
					? `<a class="wikilink" href="${escapeHtml(spaceHref(space, itemPath(item.id)))}">${label}</a>`
					: `<a class="wikilink missing" href="${escapeHtml(spaceHref(space, `/create?title=${encodeURIComponent(link.target)}`))}" title="${escapeHtml(tr("link.missing"))}">${label}</a>`;
			},
		},
	],
});

/**
 * Shared by read-only text and the editor. `space` is the text's workspace, so links open there
 * (in a new tab too).
 */
export function embedHTML(item: Item, size?: number, space?: string): string {
	// every value escaped: they come from synced data, which another member or server writes
	const href = escapeHtml(spaceHref(space, itemPath(item.id)));
	const file = item.file!;
	if (file.filetype === "image")
		return `<figure class="embed-img"><img data-hash="${escapeHtml(file.display ?? file.hash)}" data-id="${escapeHtml(item.id)}" data-created="${escapeHtml(String(item.created))}" alt="${escapeHtml(item.body || item.title)}"${size ? ` style="width:${size}px"` : ""}>${item.body ? `<figcaption>${escapeHtml(item.body)}</figcaption>` : ""}</figure>`;
	if (file.filetype === "audio" || file.filetype === "video") {
		const tag = file.filetype;
		return `<figure class="embed-av"><${tag} controls preload="none" data-hash="${escapeHtml(file.hash)}" class="embed-media"></${tag}><figcaption><a href="${href}">${escapeHtml(item.title)}</a>${item.body ? ` · ${escapeHtml(item.body)}` : ""}</figcaption></figure>`;
	}
	const meta = [
		file.pages ? tr("file.pages", { count: file.pages }) : "",
		fmtBytes(getLang(), file.size),
	]
		.filter(Boolean)
		.join(" · ");
	return `<a class="embed-file" href="${href}">${file.thumb ? `<img data-hash="${escapeHtml(file.thumb)}" alt="">` : ""}<span><b>${escapeHtml(item.title)}</b><small>${meta}</small></span></a>`;
}

/**
 * Tables get a wrapper that scrolls sideways when they are wider than the text. `note`: the note
 * whose text it is, so its drawing blocks show.
 */
export function renderMarkdown(
	src: string,
	source: Repo = repo,
	space?: string,
	note?: string,
): string {
	context = { repo: source, space, note };
	return (md.parse(src, { async: false }) as string)
		.replace(/<table>/g, '<div class="md-table"><table>')
		.replace(/<\/table>/g, "</table></div>");
}

export function hydrateFiles(root: HTMLElement | null, files: DeviceFiles = current) {
	if (!root) return;
	for (const el of root.querySelectorAll<HTMLElement>("[data-hash]")) {
		const hash = el.dataset.hash!;
		if (el.dataset.done) continue;
		el.dataset.done = "1";
		const keep = el.tagName === "IMG";
		files.url(hash, { keep }).then((url) => {
			if (url) (el as HTMLImageElement).src = url;
			else if (files.isMissing(hash) && el.tagName === "IMG") {
				// gone from the server too: a quiet note instead of a broken image
				const note = document.createElement("span");
				note.className = "embed-missing";
				note.textContent = tr(files.missingKey(Number(el.dataset.created) || 0));
				el.replaceWith(note);
			}
		});
	}
}

export function Markdown({
	src,
	note,
	className,
}: {
	src: string;
	/** The note whose text it is: its drawings show as blocks. */
	note?: string;
	className?: string;
}) {
	const spaceRepo = useRepo();
	const space = useSpaceId();
	const files = useFiles();
	const ref = useRef<HTMLDivElement>(null);
	const html = useMemo(
		() => renderMarkdown(src, spaceRepo, space, note),
		[src, spaceRepo, space, note, spaceRepo.version],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: html is the trigger, each new html replaces the DOM that needs its files and drawings
	useEffect(() => {
		hydrateFiles(ref.current, files);
		if (ref.current) hydrateDrawings(ref.current, spaceRepo, files);
	}, [html, files, spaceRepo]);
	const onClick = (e: React.MouseEvent) => {
		const img = (e.target as HTMLElement).closest<HTMLImageElement>(".embed-img img");
		const all = ref.current?.querySelectorAll<HTMLImageElement>(".embed-img img[data-id]");
		if (img && all)
			openLightbox(
				[...all].map((x) => x.dataset.id!),
				img.dataset.id!,
			);
	};
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the click is delegated to the rendered images, which only zoom in; links and text stay usable by keyboard
		<div
			className={`md ${className ?? ""}`}
			// biome-ignore lint/security/noDangerouslySetInnerHtml: marked renders it with raw HTML and item text escaped (see the renderers above)
			dangerouslySetInnerHTML={{ __html: html }}
			onClick={onClick}
			ref={ref}
		/>
	);
}
