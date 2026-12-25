// A file behaves like a note whose content is the file itself.

import { dateOf } from "@orbis/core/date";
import { fmtBytes, fmtDate, fmtDuration } from "@orbis/core/i18n";
import { type FileMeta, type Item, setFileMeta } from "@orbis/core/model";
import { ArrowRightLeft, Download, Replace, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { useBlobUrl } from "../files";
import { leavePage, useDocumentTitle, useFiles, useIndex, useRepo } from "../hooks";
import { titleOf, useT } from "../i18n";
import { SHEET_FILE, SheetView } from "../sheet/SheetView";
import { who } from "../ui/actor";
import { FileText, TextBlock } from "../ui/FileText";
import { ItemIcon, Tag } from "../ui/item-look";
import { LinksMenu } from "../ui/PageLinks";
import { Crumbs, PageDates, PlaceDialog, TrashBanner } from "../ui/PageParts";
import { MenuItem, MoreMenu } from "../ui/primitives";
import { TagInput } from "../ui/TagInput";
import { TitleField } from "../ui/TitleField";
import { PagePanel } from "../ui/Updates";

export function FilePage({ item }: { item: Item }) {
	const repo = useRepo();
	const files = useFiles();
	const { t, lang } = useT();
	useDocumentTitle(titleOf(item, t));
	const ix = useIndex();
	const file = item.file!;
	const [picking, setPicking] = useState(false);
	const usedIn = ix
		.usedIn(item.id)
		.map((b) => ({ item: ix.get(b.from)!, note: t(`file.use.${b.kind}`) }));
	const local = files.hasLocal(file.hash);
	useEffect(() => void files.check(file.hash), [files, file.hash]);
	const media = useMediaUrl(file);
	const missing = files.isMissing(file.hash);
	// only a person or an agent is named: examples, imports and the system add files without one
	const by = item.createdBy ? who(item.createdBy, t) : undefined;
	const addedBy = by && (by.agent || by.person) ? by.label : "";
	const extension = (file.name.split(".").pop() ?? "").toUpperCase();
	const kind = `${t(`filetype.${file.filetype}`)} · ${extension}`;
	const size = [
		file.width && file.height ? `${file.width} × ${file.height}` : "",
		file.pages ? t("file.pages", { count: file.pages }) : "",
		file.duration ? fmtDuration(file.duration) : "",
		fmtBytes(lang, file.size),
	]
		.filter(Boolean)
		.join(" · ");
	const facts = [
		[t("file.name"), file.name],
		[t("file.size"), size],
		[t("file.added"), `${fmtDate(lang, dateOf(item.created))}${addedBy ? ` · ${addedBy}` : ""}`],
		[t("file.here"), local ? t("file.local") : t("file.online")],
	];
	// the top bar's place for the side panel's button, left of "…"
	const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
	// a workbook takes the whole width, its cells right below the title; the facts follow
	const sheet = SHEET_FILE.test(file.name);
	const properties = (
		<>
			{/* looks like the property block */}
			<div className="mt-[18px] grid grid-cols-[148px_minmax(0,1fr)] gap-x-3 max-md:grid-cols-[124px_minmax(0,1fr)]">
				{facts.map(([label, value]) => (
					<div className="contents" key={label}>
						<div className="flex min-h-8 items-center truncate text-[13px] text-muted-foreground pointer-coarse:min-h-11">
							{label}
						</div>
						<div className="flex min-h-8 min-w-0 items-center break-all text-sm tabular-nums pointer-coarse:min-h-11">
							{value}
						</div>
					</div>
				))}
				<div className="flex min-h-8 items-center text-[13px] text-muted-foreground pointer-coarse:min-h-11">
					{t("item.tags")}
				</div>
				<div className="flex min-h-8 min-w-0 flex-wrap items-center gap-1.5 text-sm pointer-coarse:min-h-11">
					{item.tags.map((x) => (
						<Tag key={x} onRemove={() => repo.setMember(item.id, "tags", x, false)} tag={x} />
					))}
					<TagInput exclude={item.tags} onAdd={(x) => repo.setMember(item.id, "tags", x, true)} />
				</div>
			</div>
			<div className="mt-5 border-t border-line" />
		</>
	);
	const description = (
		<Textarea
			aria-label={t("file.description")}
			className="field mt-4 w-full resize-y bg-transparent text-[15px] leading-[1.65] placeholder:text-faint max-md:text-base"
			defaultValue={item.body}
			key={item.id}
			onBlur={(e) => e.target.value !== item.body && repo.setBody(item.id, e.target.value)}
			placeholder={t("file.descriptionPlaceholder")}
			rows={2}
			variant="inline"
		/>
	);
	return (
		<div className={sheet ? "page-full" : "page-read"}>
			{item.deleted && <TrashBanner onRestore={() => repo.restore(item.id)} />}
			{missing && (
				<p className="mb-3 rounded-lg border border-dashed border-line px-3 py-2 text-sm text-muted-foreground">
					{t(
						files.missingKey(item.created) === "file.uploading"
							? "file.uploadingHint"
							: "file.missingHint",
					)}
				</p>
			)}
			<Crumbs
				item={item}
				onPlace={() => setPicking(true)}
				tools={
					<>
						<span className="contents" ref={setPanelSlot} />
						<FileMenu item={item} onPlace={() => setPicking(true)} />
					</>
				}
			/>
			<PagePanel bar={panelSlot} item={item} updates={false} />
			<div className="mt-1.5 flex items-start gap-4">
				<div className="min-w-0 flex-1">
					<TitleField autoFocus={false} item={item} placeholder={file.name} />
				</div>
				<a
					className="inline-flex cursor-pointer h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-fg hover:bg-hover"
					download={file.name}
					href={media ?? "#"}
					onClick={(e) => {
						if (media) return;
						e.preventDefault();
						void files.download(file.hash, file.name, file.mime);
					}}
				>
					<Download size={15} /> <span className="max-md:hidden">{t("file.download")}</span>
				</a>
			</div>
			<div className="mt-2.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
				<ItemIcon item={item} size={13} /> {kind}
				<span className="ml-auto inline-flex">
					<LinksMenu item={item} usedIn={usedIn} />
				</span>
			</div>
			{sheet ? (
				<>
					<div className="mt-4">
						<SheetView
							fallback={
								<div className="overflow-hidden rounded-xl border border-line bg-surface-2">
									<FileText file={file} missing={missing} />
								</div>
							}
							file={file}
						/>
					</div>
					<div className="max-w-[760px]">
						{properties}
						{description}
					</div>
				</>
			) : (
				<>
					{properties}
					<div className="mt-6 overflow-hidden rounded-xl border border-line bg-surface-2">
						<Preview item={item} media={media} missing={missing} />
					</div>
					{file.filetype === "pdf" && file.text && (
						<details className="mt-3 rounded-xl border border-line bg-surface-2">
							<summary className="cursor-pointer px-4 py-2.5 text-[13px] text-muted-foreground">
								{t("file.extracted")}
							</summary>
							<TextBlock hash={file.hash} mono={false} text={file.text} />
						</details>
					)}
					{description}
				</>
			)}
			<PageDates item={item} />
			{picking && <PlaceDialog item={item} onClose={() => setPicking(false)} />}
		</div>
	);
}

/** The blob: URL of a PDF, audio or video: the original here, or loaded with the token in the header. */
function useMediaUrl(file: FileMeta): string | undefined {
	const files = useFiles();
	const local = files.hasLocal(file.hash);
	const viewed = file.filetype === "pdf" || file.filetype === "audio" || file.filetype === "video";
	const [src, setSrc] = useState<{ hash: string; url: string }>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: once the original is `local`, its URL replaces the downloaded one
	useEffect(() => {
		if (!viewed) return;
		let url: string | undefined;
		let gone = false;
		void files.viewUrl(file.hash, file.mime).then((u) => {
			if (!u) return;
			if (gone) URL.revokeObjectURL(u);
			else {
				url = u;
				setSrc({ hash: file.hash, url: u });
			}
		});
		return () => {
			gone = true;
			if (url) URL.revokeObjectURL(url);
		};
	}, [files, file.hash, file.mime, local, viewed]);
	return src?.hash === file.hash ? src.url : undefined;
}

/** The file itself, as far as the browser can show it; else its text. */
function Preview({ item, media, missing }: { item: Item; media?: string; missing: boolean }) {
	const file = item.file!;
	const image = useBlobUrl(
		file.filetype === "image" ? (file.display ?? file.hash) : undefined,
		true,
	);
	switch (file.filetype) {
		case "image":
			return (
				image && (
					<img alt={item.body || item.title} className="mx-auto max-h-[70vh] w-auto" src={image} />
				)
			);
		case "pdf":
			return (
				media && <iframe className="h-[75vh] w-full bg-white" src={media} title={item.title} />
			);
		case "audio":
			return (
				// biome-ignore lint/a11y/useMediaCaption: an uploaded file comes without a caption track
				media && <audio className="w-full p-4" controls src={media} />
			);
		case "video":
			return (
				// biome-ignore lint/a11y/useMediaCaption: an uploaded file comes without a caption track
				media && <video className="w-full" controls src={media} />
			);
		default:
			return <FileText file={file} missing={missing} />;
	}
}

function FileMenu({ item, onPlace }: { item: Item; onPlace: () => void }) {
	const repo = useRepo();
	const files = useFiles();
	const ix = useIndex();
	const { t } = useT();
	const file = item.file!;
	// new content, same document; the old version stays in the history
	const replace = async (upload: File) => {
		const meta = await files.prepare(upload, file.name);
		repo.change(item.id, (doc) =>
			setFileMeta(doc, {
				...meta,
				name: file.name,
				display: meta.display ?? null,
				thumb: meta.thumb ?? null,
				pages: null,
				text: null,
				extracted: null,
				duration: null,
				history: [...(file.history ?? []), { hash: file.hash, at: Date.now() }],
			}),
		);
	};
	return (
		<MoreMenu>
			{(close) => (
				<>
					<MenuItem
						icon={<ArrowRightLeft size={14} />}
						onClick={() => {
							close();
							onPlace();
						}}
					>
						{ix.parentOf(item.id) ? t("place.change") : t("place.place")}
					</MenuItem>
					<label className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm hover:bg-hover">
						<Replace className="text-muted-foreground" size={14} /> {t("file.replace")}
						<Input
							className="hidden"
							onChange={(e) => {
								close();
								const f = e.target.files?.[0];
								if (f) replace(f);
							}}
							type="file"
							variant="bare"
						/>
					</label>
					{!item.deleted && (
						<MenuItem
							danger
							icon={<Trash2 size={14} />}
							onClick={() => {
								close();
								repo.remove(item.id);
								leavePage();
							}}
						>
							{t("item.delete")}
						</MenuItem>
					)}
				</>
			)}
		</MoreMenu>
	);
}
