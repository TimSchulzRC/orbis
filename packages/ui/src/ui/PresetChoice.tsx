import type { Lang } from "@orbis/core/i18n";
import { PRESET_GROUPS, type PresetKey, presetSpec } from "@orbis/core/presets";
import { Check } from "lucide-react";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { ICON } from "./icons";
import { pal } from "./item-look";
import { Button } from "./primitives";

/** The ready-made types to pick from, by purpose, each on its own. Those in `there` are taken. */
export function PresetChoice({
	lang,
	value,
	onChange,
	there = [],
}: {
	/** The language the types are made in. */
	lang: Lang;
	value: readonly PresetKey[];
	onChange: (value: PresetKey[]) => void;
	there?: PresetKey[];
}) {
	const { t } = useT();
	return (
		<div className="flex flex-col gap-3">
			{PRESET_GROUPS.map((g) => (
				<fieldset key={g.id}>
					<legend className="mb-1.5 text-xs text-muted-foreground">
						{t(`setup.group.${g.id}`)}
					</legend>
					<div className="grid grid-cols-2 gap-2">
						{g.presets.map((key) => {
							const spec = presetSpec(key, lang);
							const Icon = ICON[spec.icon]!;
							const taken = there.includes(key);
							const on = value.includes(key);
							return (
								<Button
									aria-label={spec.plural}
									aria-pressed={on}
									className={cn(
										"flex min-w-0 items-center justify-start gap-2.5 rounded-xl border p-2.5 text-left",
										on ? "border-focus bg-surface" : "border-line hover:bg-hover",
									)}
									disabled={taken}
									key={key}
									onClick={() => onChange(on ? value.filter((k) => k !== key) : [...value, key])}
									type="button"
									variant="plain"
								>
									<Icon
										aria-hidden
										className="shrink-0"
										size={18}
										style={{ color: pal(spec.color) }}
									/>
									<span className="min-w-0 flex-1">
										<span className="block truncate text-sm font-medium">{spec.plural}</span>
										{/* what it brings: its first properties */}
										<span className="block truncate text-xs text-muted-foreground">
											{taken
												? t("preset.there")
												: spec.properties
														.filter((p) => p.kind !== "relation")
														.map((p) => p.name)
														.join(", ")}
										</span>
									</span>
									{on && <Check aria-hidden className="shrink-0" size={16} />}
								</Button>
							);
						})}
					</div>
				</fieldset>
			))}
		</div>
	);
}
