// Who works in a workspace: its members and, for owners, the links that invite more.

import type { InviteLink, Member } from "@orbis/core/api";
import { fmtDate } from "@orbis/core/i18n";
import { Crown, Link2, UserMinus, UserRound } from "lucide-react";
import { useState } from "react";
import { accountOf, type Space } from "../../accounts";
import {
	createInvite,
	errorText,
	inviteLinks,
	joinUrl,
	members,
	removeMember,
	revokeInvite,
	setRole,
} from "../../api";
import { useOnChange } from "../../hooks";
import { useT } from "../../i18n";
import { CopyButton } from "../../ui/CopyButton";
import { ErrorText } from "../../ui/ErrorText";
import { confirmAction } from "../../ui/feedback";
import { Button, MenuItem, MoreMenu, Popover, SectionAction } from "../../ui/primitives";
import { EmptyGroup, SettingsGroup } from "../../ui/SettingRows";

export function Members({ space }: { space: Space }) {
	// a removed member's invite links go too: the links are asked for again
	const [removed, setRemoved] = useState(0);
	return (
		<div className="space-y-7">
			<MemberList onRemoved={() => setRemoved((n) => n + 1)} space={space} />
			{space.role === "owner" && <InviteLinks space={space} version={removed} />}
		</div>
	);
}

function MemberList({ space, onRemoved }: { space: Space; onRemoved: () => void }) {
	const { t } = useT();
	const [list, setList] = useState<Member[]>([]);
	const [error, setError] = useState("");
	const load = () =>
		members(space).then(setList, () => {
			// offline: the list stays as it was
		});
	useOnChange(space.id, () => void load());
	const owner = space.role === "owner";
	const me = accountOf(space.server)?.user.id;
	const fail = (e: unknown) => setError(errorText(e, t, "space"));
	const who = (member: Member) => member.name || member.email;
	const other = (member: Member) => (member.role === "owner" ? "member" : "owner");
	const changeRole = async (member: Member) => {
		const role = other(member);
		const yes = await confirmAction({
			title: t(`space.make.${role}.confirm`, { name: who(member) }),
			body: t(`space.make.${role}.hint`, { name: who(member) }),
			yes: t(`space.make.${role}`),
		});
		if (yes) await setRole(space, member.id, role).then(load, fail);
	};
	const remove = async (member: Member) => {
		const yes = await confirmAction({
			title: t("space.removeConfirm", { name: who(member), workspace: space.name }),
			body: t("space.removeHint", { name: who(member) }),
			yes: t("space.remove"),
			danger: true,
		});
		if (yes)
			await removeMember(space, member.id).then(() => {
				void load();
				onRemoved();
			}, fail);
	};
	return (
		<SettingsGroup hint={owner ? undefined : t("space.inviteOwners")} title={t("space.memberList")}>
			<ul aria-label={t("space.memberList")} className="divide-y divide-line">
				{list.map((member) => (
					<li className="flex min-h-14 items-center gap-3 px-4 py-2.5" key={member.id}>
						<div className="min-w-0 flex-1">
							<p className="truncate text-sm font-medium">{who(member)}</p>
							{member.name && (
								<p className="truncate text-xs text-muted-foreground">{member.email}</p>
							)}
						</div>
						<span className="shrink-0 text-xs text-muted-foreground">
							{t(`space.role.${member.role}`)}
						</span>
						{owner && member.id !== me ? (
							<MoreMenu
								iconSize={14}
								label={t("space.memberMenu", { name: who(member) })}
								size="sm"
							>
								{(close) => (
									<>
										<MenuItem
											icon={member.role === "owner" ? <UserRound size={14} /> : <Crown size={14} />}
											onClick={() => {
												close();
												void changeRole(member);
											}}
										>
											{t(`space.make.${other(member)}`)}
										</MenuItem>
										<MenuItem
											danger
											icon={<UserMinus size={14} />}
											onClick={() => {
												close();
												void remove(member);
											}}
										>
											{t("space.remove")}
										</MenuItem>
									</>
								)}
							</MoreMenu>
						) : (
							owner && <span className="w-7 shrink-0" />
						)}
					</li>
				))}
			</ul>
			<ErrorText className="px-4 py-3" error={error} />
		</SettingsGroup>
	);
}

/** Loaded again when `version` changes. */
function InviteLinks({ space, version }: { space: Space; version: number }) {
	const { t, lang } = useT();
	const [links, setLinks] = useState<InviteLink[]>([]);
	const [error, setError] = useState("");
	const fail = (e: unknown) => setError(errorText(e, t, "space"));
	const load = () => inviteLinks(space).then(setLinks, fail);
	useOnChange(`${space.id} ${version}`, () => void load());
	const day = (ts: number) => fmtDate(lang, new Date(ts).toISOString());
	const revoke = async (link: InviteLink) => {
		const yes = await confirmAction({
			title: t("space.revokeConfirm"),
			body: t("space.revokeHint", {
				role: t(`space.role.${link.role}`),
				created: day(link.created),
			}),
			yes: t("space.revoke"),
			danger: true,
		});
		if (yes) await revokeInvite(space, link.code).then(load, fail);
	};
	const newLink = (
		<Popover
			align="right"
			trigger={(props) => (
				<SectionAction {...props} icon={Link2}>
					{t("space.inviteNew")}
				</SectionAction>
			)}
		>
			{(close) =>
				(["member", "owner"] as const).map((role) => (
					<MenuItem
						icon={role === "owner" ? <Crown size={14} /> : <UserRound size={14} />}
						key={role}
						onClick={() => {
							close();
							void createInvite(space, { role }).then(load, fail);
						}}
					>
						{t(`space.inviteNew.${role}`)}
					</MenuItem>
				))
			}
		</Popover>
	);
	return (
		<SettingsGroup action={newLink} hint={t("space.inviteHint")} title={t("space.invites")}>
			{links.length ? (
				<ul aria-label={t("space.invites")} className="divide-y divide-line">
					{links.map((link) => (
						<li className="flex items-center gap-2 py-2.5 pl-4 pr-2" key={link.code}>
							<div className="min-w-0 flex-1">
								<code className="block truncate font-mono text-xs">
									{joinUrl(link.code, space.server)}
								</code>
								<p className="mt-0.5 truncate text-xs text-muted-foreground">
									{t(`space.role.${link.role}`)} ·{" "}
									{t(link.by ? "space.inviteBy" : "space.inviteMade", {
										by: link.by,
										created: day(link.created),
										expires: day(link.expires),
									})}
								</p>
							</div>
							<CopyButton text={joinUrl(link.code, space.server)} />
							<Button onClick={() => void revoke(link)} small>
								{t("space.revoke")}
							</Button>
						</li>
					))}
				</ul>
			) : (
				<EmptyGroup>{t("space.invitesNone")}</EmptyGroup>
			)}
			<ErrorText className="px-4 py-3" error={error} />
		</SettingsGroup>
	);
}
