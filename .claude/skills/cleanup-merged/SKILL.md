---
name: cleanup-merged
description: Clean up Krida after PRs merge or close. Removes stale worktrees, local and remote branches, and Vercel and Convex preview deployments, without touching open PRs, running threads, production or dev. Use when the user asks to clean up worktrees, branches or previews, when a preview fails with DeploymentQuotaReached, or after merging a PR.
---

# Clean up after merges

Anything that belongs to a merged or closed PR can go: its worktree, its local and remote branch, its Vercel
previews and its Convex preview. Anything else stays. Other T3 threads run alongside you and start new worktrees at
any moment, so work only from a list you have reviewed, and back everything up first.

## Never touch

- The main checkout, `main`, and `origin/pr-assets` (it holds the screenshots linked from PR descriptions).
- Open PRs: their branches, worktrees and previews.
- A worktree bound to a running thread: check `t3_thread_list` with the running statuses, then `t3_thread_read` for
  each thread's `worktreePath`. Include your own thread.
- A worktree or branch that isn't in your reviewed list, including ones created after you took the list.
- Convex prod (`marvelous-hare-564`) and dev (`bold-stingray-467`), and Vercel production deployments.

## 1. Take the list

```sh
git fetch --prune
gh pr list --state all --limit 300 --json number,state,headRefName
git worktree list --porcelain
git branch -vv && git branch -r
```

Mark a worktree or branch as removable only when its PR is merged or closed, or when it has no PR and its tip is in
`origin/main` (`git merge-base --is-ancestor <tip> origin/main`). Then check it for work that would be lost:

- `git -C <worktree> status --porcelain`: uncommitted files.
- `git cherry origin/main <branch>`: a `+` line means a commit that never landed on `main`. A closed PR keeps its
  commits on GitHub (`refs/pull/<n>/head`); a branch without a PR does not.

If a branch has recent unlanded work or no PR, ask the user before removing it. Write the final list to a file, and
from here on act only on that file.

## 2. Back up

Use `~/.t3/worktree-backups/krida-<date>/`:

- For each dirty worktree, save `git diff HEAD --binary > uncommitted.patch` and a tar of
  `git ls-files --others --exclude-standard`.
- Save every branch you will delete, local and remote, in one bundle: `git bundle create deleted-branches.bundle <refs>`.
  To restore one later: `git fetch <bundle> refs/heads/<name>:<name>`.

## 3. Remove the worktrees

Re-run `git worktree list` and the running-thread check, and skip anything that changed since step 1.
`git worktree remove --force` is slow because of `node_modules`. Deleting the listed folders in parallel
(`cmd //c "rmdir /s /q <path>"`) and then running `git worktree prune` is much faster. A folder that is "busy" is
usually an orphaned Vite dev server. Find it with
`Get-CimInstance Win32_Process | ? CommandLine -match '<folder>'`, and stop it only if its worktree is on the list.

## 4. Delete the branches

- Remote: `git push origin --delete <branches...>`, after checking `gh pr list --state open` again, since PRs merge
  while you work.
- Local: `git branch -D` only for branches in the bundle whose tip hasn't moved since, and that no worktree has
  checked out.

## 5. Delete the previews

- Convex: list the deployments of project `3162579` with the CLI token in `~/.convex/config.json`
  (`GET https://api.convex.dev/v1/projects/3162579/list_deployments`). For each preview whose branch is no
  longer open, run `CONVEX_TEAM_TOKEN=<accessToken> node scripts/delete-convex-preview.mjs <branch>`.
- Vercel: `npx vercel ls krida --environment preview` shows only one page. For the full list, call
  `GET https://api.vercel.com/v6/deployments?teamId=<orgId>&projectId=<projectId>&limit=100` (ids in
  `.vercel/project.json`, token in `%APPDATA%/com.vercel.cli/Data/auth.json`) and follow `pagination.next`.
  Delete only deployments where `target !== "production"` and `meta.githubCommitRef` is not an open PR's branch:
  `DELETE https://api.vercel.com/v13/deployments/<uid>?teamId=<orgId>`.

## 6. Report

Tell the user what was removed (with counts), what you kept and why, and where the backups are. Mention anything
odd you noticed but didn't touch, such as a local `main` with unpushed commits.
