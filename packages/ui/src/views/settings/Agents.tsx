// A workspace for agents: the MCP token that lets them in, and the rules they get with it.

import type { McpConnect } from "@orbis/core/api";
import { fmtDateTime } from "@orbis/core/i18n";
import { SETTINGS_ID } from "@orbis/core/model";
import { Eye, EyeOff, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Space } from "../../accounts";
import { errorText, mcpToken, mcpTokenInfo, revokeMcpToken } from "../../api";
import { useOnChange, useRepo } from "../../hooks";
import { useT } from "../../i18n";
import { cn } from "../../lib/utils";
import { RulesField, WORKSPACE_RULES } from "../../ui/AgentRules";
import { CopyButton } from "../../ui/CopyButton";
import { ErrorText } from "../../ui/ErrorText";
import { confirmAction } from "../../ui/feedback";
import { Button, IconButton } from "../../ui/primitives";
import { SettingRow, SettingsGroup } from "../../ui/SettingRows";

type McpToken = ReturnType<typeof useMcpToken>;

/**
 * The user's MCP token for `space`. Each one made is new and shown once, so the settings keep this
 * while they are open, whatever section shows.
 */
export function useMcpToken(space: Space) {
	const { t } = useT();
	const [connect, setConnect] = useState<McpConnect | null>(null);
	const [failed, setFailed] = useState(false);
	// when it was made; null without one, undefined while unknown (offline)
	const [created, setCreated] = useState<number | null>();
	const [error, setError] = useState("");
	useOnChange(space.id, () => {
		mcpTokenInfo(space).then(
			(info) => setCreated(info.created),
			() => undefined,
		);
	});
	const make = () =>
		mcpToken(space).then(
			(c) => {
				setConnect(c);
				setCreated(Date.now());
				setError("");
			},
			() => setFailed(true),
		);
	const remove = async () => {
		const yes = await confirmAction({
			title: t("settings.removeTokenConfirm"),
			body: t("settings.removeTokenHint"),
			yes: t("settings.removeToken"),
			danger: true,
		});
		if (!yes) return;
		await revokeMcpToken(space).then(
			() => {
				setConnect(null);
				setCreated(null);
				setError("");
			},
			(e) => setError(errorText(e, t, "space")),
		);
	};
	return { connect, failed, created, error, make, remove };
}

export function Agents({ token }: { token: McpToken }) {
	const { t, lang } = useT();
	const repo = useRepo();
	const { connect, failed, created, error } = token;
	return (
		<SettingsGroup title={t("settings.agent")}>
			<SettingRow
				control={
					!connect && (
						<Button onClick={() => void token.make()} variant="outline">
							{t("settings.newToken")}
						</Button>
					)
				}
				hint={t("settings.agentIntro")}
				title={t("settings.mcpToken")}
			>
				{failed && !connect && (
					<p className="text-sm text-muted-foreground">{t("settings.connectOffline")}</p>
				)}
				{created != null && (
					<div className={cn("flex flex-wrap items-center gap-2", connect && "mb-4")}>
						<p className="min-w-0 flex-1 text-sm text-muted-foreground">
							{t("settings.tokenActive", { created: fmtDateTime(lang, created) })}
						</p>
						<Button onClick={() => void token.remove()} variant="danger-outline">
							<Trash2 size={14} /> {t("settings.removeToken")}
						</Button>
					</div>
				)}
				<ErrorText error={error} />
				{connect && <ConnectSteps connect={connect} />}
			</SettingRow>
			<div id={WORKSPACE_RULES}>
				<SettingRow hint={t("rules.workspaceHint")} title={t("rules.title")}>
					<RulesField
						id={SETTINGS_ID}
						label={t("rules.title")}
						placeholder={t("rules.placeholder")}
						value={repo.get(SETTINGS_ID)?.rules ?? ""}
					/>
				</SettingRow>
			</div>
		</SettingsGroup>
	);
}

/** What to paste into the agent. */
function ConnectSteps({ connect }: { connect: McpConnect }) {
	const { t } = useT();
	return (
		<div className="space-y-4">
			<div>
				<div className="mb-1 text-sm font-medium">Claude Code</div>
				<CopyBox label="Claude Code" secret={connect.token} text={connect.claudeCode} />
			</div>
			<div>
				<div className="mb-1 text-sm font-medium">{t("settings.otherClients")}</div>
				<CopyBox
					label="MCP JSON"
					secret={connect.token}
					text={JSON.stringify(connect.json, null, 2)}
				/>
			</div>
			<p className="text-sm text-muted-foreground">
				{t("settings.mirror")}{" "}
				<code className="rounded bg-surface-2 px-1 font-mono text-xs">{connect.vault}</code>
			</p>
		</div>
	);
}

/** `secret` stays hidden in `text` until asked for. */
function CopyBox({ text, secret, label }: { text: string; secret: string; label: string }) {
	const { t } = useT();
	const [revealed, setRevealed] = useState(false);
	return (
		<figure aria-label={label} className="relative rounded-lg border border-line bg-surface-2">
			<pre className="overflow-x-auto whitespace-pre-wrap break-all p-3 pr-20 font-mono text-xs leading-relaxed">
				{revealed ? text : text.replaceAll(secret, "•".repeat(12))}
			</pre>
			<div className="absolute right-1.5 top-1.5 flex">
				<IconButton
					icon={revealed ? EyeOff : Eye}
					iconSize={14}
					label={revealed ? t("settings.hideToken") : t("settings.showToken")}
					onClick={() => setRevealed(!revealed)}
					size="sm"
				/>
				<CopyButton text={text} />
			</div>
		</figure>
	);
}
