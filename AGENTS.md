# Working on Orbis

Rules for everyone who opens or updates a pull request here, whether a person or an AI agent. `CLAUDE.md` imports this file, so Claude Code reads it too.

## Opening a pull request

- Check first whether the branch already has a PR. If it does, update that one.
- Read the whole diff against `origin/main` before you open it. It should contain what the change needs and nothing else.
- Open a real PR, not a draft, so the checks run.
- `gh pr edit` fails here with a GraphQL error. Change title or body with `gh api -X PATCH repos/TimSchulzRC/orbis/pulls/<n> -f title=… -F body=@<file>`. If `gh pr create` fails because the GraphQL limit is used up, use `gh api repos/TimSchulzRC/orbis/pulls -f title=… -f head=… -f base=main -F body=@<file>`.

### Title

The title becomes the commit message on `main`. Write it in German and say what changes for the person using Orbis, not which function you touched. Look at `git log origin/main` for examples:

> ✅ Leere Checkbox: Cursor steht schon dort, wo der Text beginnt
>
> ❌ fix(editor): move cursor anchor of empty task widget

### Description

Also in German. Open with the problem as someone using the app sees it, then explain the fix in a few sentences. Don't open with a list of changed files or functions.

> ✅ Eine eingebettete Datei sah in der Notiz unfertig aus. Über der Karte stand eine leere Zeile, und die Karte war nur so breit wie ihr Dateiname. Jetzt nimmt die Karte die volle Textbreite ein, und die Leerzeile ist weg.
>
> ❌ `FileEmbedWidget` rendert jetzt als Block, `insertFiles()` setzt die Auswahl neu, `note-files.browser.tsx` hinzugefügt.

Then, where it applies:

- Screenshots for every visible change, before and after side by side. Take them with the seeded example data, never with a real workspace.
- How you checked it works: which tests are new and whether they fail without the change, what you tried by hand.
- If CI fails for reasons that also fail on `main`, say which ones.
- Breaking effects on existing data. Orbis carries no compatibility or migration code for old data, so the PR is where that gets said.
- Agents end the description with the model and the tool that wrote the change, e.g. `Created with Claude Opus 5.5 in Claude Code.` Name reviewing or helping models too. Without a known model name, name only the tool.

### Privacy

The repository is public. Before you submit, check title, description, quotes and screenshots for secrets, customer names, host names and other private details.

## Keeping a pull request current

- Push each finished and tested step, then rewrite title and description so they cover everything on the branch.
- Keep the PR as small as its goal. Review rounds tend to grow a PR one cheap fix at a time: fix real bugs, decline the rest (extra tests, guards for cases that don't matter, small performance costs) with a reason and list them as follow-ups.
- When `main` moves past the branch, rebase. Push a rebased branch only with `--force-with-lease` against the head you saw before the rebase, never with a plain `--force`.

## Reviews and review bots

- Act only on checks and comments newer than the latest push.
- Check every finding against the code before you change anything. Fix real findings and CI failures, and tell repository failures apart from flaky runners.
- When you decline a finding, reply with the reason, then resolve the thread.
- Don't write your own polling or `sleep` loops to wait for CI. They share one GitHub rate limit with everyone else.

## Comments by agents

An agent that comments on GitHub for someone starts each comment with this note:

```md
> [!NOTE]
> 🤖 **<model> responding on behalf of <name>**

The comment itself starts here.
```

Use the model's real name and the person's name or GitHub login. This applies to PR comments, review comments and replies to bots, not to PR descriptions or commit messages. Lead with the conclusion, cite the code, check or reproduction, and keep it short. Post a comment only when it serves the task.

## Merging and closing

Merge only when the maintainer asked for it. Right before a merge, fetch and check again: never merge a PR that is behind `main` or has conflicts, or when commits that landed on `main` after the last green run touch its files. Rebase, push and wait for green first. Close a PR only with the maintainer's explicit OK, even if another PR made it obsolete.
