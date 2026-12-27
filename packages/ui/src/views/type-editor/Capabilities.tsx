import { type Item, setCapability } from "@orbis/core/model";
import { useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { SelectRow, SettingsGroup, SwitchRow } from "../../ui/SettingRows";
import { named, TextArea } from "./parts";

export function Capabilities({ item }: { item: Item }) {
	const repo = useRepo();
	const { t } = useT();
	const { properties, capabilities: caps } = item.schema!;
	const set = <K extends keyof typeof caps>(k: K, v: (typeof caps)[K] | null) =>
		repo.change(item.id, (d) => setCapability(d, k, v));
	return (
		<div className="space-y-7">
			<SettingsGroup title={t("caps.title")}>
				<SelectRow
					hint={t("caps.dueHint")}
					onChange={(id) => set("due", id || null)}
					options={[
						{ value: "", label: t("caps.off") },
						...named(properties.filter((p) => p.kind === "date")),
					]}
					title={t("caps.due")}
					value={caps.due ?? ""}
				/>
				<SwitchRow
					checked={!!caps.updates}
					hint={t("caps.updatesHint")}
					onChange={(on) => set("updates", on || null)}
					title={t("caps.updates")}
				/>
			</SettingsGroup>
			<SettingsGroup title={t("caps.newItems")}>
				<SwitchRow
					checked={!!caps.template}
					hint={t("caps.templateHint")}
					onChange={(on) => set("template", on ? { body: "" } : null)}
					title={t("caps.template")}
				>
					{caps.template && (
						<TextArea
							aria-label={t("caps.template")}
							className="font-mono text-xs"
							defaultValue={caps.template.body ?? ""}
							onBlur={(e) => set("template", { ...caps.template, body: e.target.value })}
							placeholder={t("caps.templatePlaceholder")}
							rows={5}
						/>
					)}
				</SwitchRow>
			</SettingsGroup>
		</div>
	);
}
