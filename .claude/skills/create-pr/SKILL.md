---
name: create-pr
description: Create a pull request for the current branch of Naname Reader, or add commits to its open pull request, after /code-review and /security-review have been run (skipped when no code changes) and the local unit and E2E tests pass (skipped when only docs/ and Markdown files outside app/ change), reporting the findings as a Must / Suggestion / IMO table before anything is pushed.
disable-model-invocation: true
---

# How to create a pull request

This skill pushes a branch only after it has passed the tests on this machine and the findings of both reviews have been reported (a review that could not be run is handled as written below, a branch that changes no code needs no review: step 2, and a branch that changes only documents needs no tests: step 3). Pushes made outside this skill follow `CLAUDE.md`. This holds for a new pull request and for commits added to a pull request that is already open. Go through the steps in order. When a step says to stop, do not go on to the later steps: report and wait for the user.

When a test fails, report it and let the user decide: do not fix it on your own. Review findings that can be fixed without a decision of the user are fixed before the report ("Fix what can be fixed" in step 2); the others are reported as they are.

A check that could not be run is not a check that passed. Never read a missing result as "passed" or "no finding".

- A command or a test suite that cannot be started, fails for a reason of its own (Docker is not running, no network, not signed in to `gh`), or ends without a result: stop and report which one. In step 3, report the findings of the reviews and the commits of the fixes too.
- A review that could not be run (the `code-review` or `security-review` skill is not offered in this session, or it failed or ended without a result): do not stop for this alone, because not every environment offers both skills. Go on with the other review, warn that this review was not run in the report of step 4, and ask the user there whether to go ahead without it. If the user says yes, the pull request body carries the warning (step 5).

## 1. Check the branch

The base branch is `develop`: work branches are cut from it and merged back into it. Compare with `develop`, not `main`, in every step.

The skill covers a work branch that is merged into `develop` of this repository. It does not cover the release pull request from `develop` to `main` (see `CLAUDE.md`).

### Where the branch is pushed

Anyone can create a pull request. Who can write to this repository pushes the branch there; everyone else pushes it to a fork of their own, and the pull request goes from the fork to this repository. Find out which applies before the numbered steps. The steps use these names.

- `<upstream>`: the repository that receives the pull request, as `<owner>/<repository>`. Take the owner and the name from `git remote get-url origin` and run `gh repo view <owner>/<repository> --json nameWithOwner,isFork,parent,viewerPermission`. When `isFork` is false, `<upstream>` is that repository. When it is true, `origin` is a fork and `<upstream>` is its `parent`. If the command cannot be run (not signed in to `gh`, no network), stop.
- **Direct**: `origin` is `<upstream>` and `viewerPermission` is `ADMIN`, `MAINTAIN` or `WRITE`. `<push repository>` is `<upstream>`, `<push remote>` is `origin`, and `<head>` is `<branch>`.
- **From a fork**: every other case. `<push repository>` is the fork, and `<head>` is `<owner of the fork>:<branch>`.
  - `origin` is a fork: it is the fork, and `<push remote>` is `origin`.
  - `origin` is `<upstream>` and cannot be written to: take the account with `gh api user -q .login` and look at `gh repo view <account>/<repository> --json nameWithOwner,isFork,parent`.
    - It is a fork whose `parent` is `<upstream>`: it is the fork.
    - It does not exist: tell the user that the account cannot write to `<upstream>` and that the pull request needs a fork, and ask whether to create one with `gh repo fork <upstream> --clone=false` (a public repository on the account of the user). Create it only after the user says yes; otherwise stop.
    - It exists and is not a fork of `<upstream>`: stop and ask the user which repository is the fork.
  - `<push remote>` is the remote of `git remote -v` whose URL names the fork. If there is none, add one with `git remote add fork https://github.com/<push repository>.git` and say so in the report.

Say in one line which of the two applies and where the branch will be pushed. The reviews, the tests and the report are the same in both.

### The steps

1. Run `git branch --show-current`. If it prints nothing (a detached HEAD, a rebase half way), or prints `develop` or `main`, stop and report. A pull request is created from a work branch. The name it prints is `<branch>` in the steps below.
2. Run `git status --short`. If it prints anything (uncommitted or untracked changes), stop and list them. The tests read the working tree but the reviews and the push cover only the commits, so the two must be the same: the user commits the changes or puts them away, and the skill is run again. Name both ways of putting them away: `git stash -u`, or a separate checkout, which leaves the files as they are. For a separate checkout, first move this directory to a new branch with `git switch -c <new name>` (the uncommitted changes stay in place; git does not check out one branch in two directories), then run `git worktree add <path> <branch>` and start the skill in `<path>`. In development mode (`grep '^APP_ENV=' .env`) the running app reads `app/` directly, so warn that a stash also takes the unfinished work out of the running app until `git stash pop`. Do not go on with a working tree that is not clean, even when the user says the changes are unrelated.
3. Run `git fetch origin develop:refs/remotes/origin/develop`. Name the destination as written: in a clone of a single branch, a plain `git fetch origin develop` does not update `origin/develop`. If it fails on authentication and `gh auth status` shows a signed-in account, fetch once more over HTTPS with the credentials of `gh` (`git -c credential.helper= -c credential.helper='!gh auth git-credential' fetch https://github.com/<upstream>.git develop:refs/remotes/origin/develop`; the empty `credential.helper=` comes first so that an old credential kept by another helper is not tried) and say in the report that this was needed. If that fails too, or `git rev-parse origin/develop` does not resolve afterwards, stop.
   - When `origin` is a fork, its `develop` may be old. Fetch the one of `<upstream>` into the same name instead: `git fetch https://github.com/<upstream>.git +develop:refs/remotes/origin/develop` (the `+` is needed when the copy in the fork has gone another way). In every later step, and for `security-review`, `origin/develop` is then the `develop` of `<upstream>`. This changes only a local pointer; the next `git fetch origin` puts the copy of the fork back.
4. Run `git symbolic-ref refs/remotes/origin/HEAD`. `security-review` builds its diff from this pointer, and a clone made while the default branch was `main` still points there. If the command fails (the pointer does not exist) or prints anything other than `refs/remotes/origin/develop`, run `git remote set-head origin develop` (this changes only the local pointer) and say so in the report. A failure of `git symbolic-ref` is not a reason to stop; if `git remote set-head` fails, stop.
5. Look at `git log --oneline origin/develop..HEAD` and `git diff origin/develop...HEAD --name-only`. If there is no commit ahead of `develop`, stop and report. Also look at `git log --oneline HEAD..origin/develop`: if the branch is behind `develop`, go on, but say so in the report of step 4, because CI tests the result of merging with `develop` and may differ from the local run.
6. Record the commit being checked with `git rev-parse HEAD`. Step 5 pushes only this commit.
7. Look for an open pull request of this branch with `gh pr list --repo <upstream> --head <branch> --state open --json number,url,baseRefName,headRefOid,isCrossRepository,headRepositoryOwner,body`. Do not use `gh pr view`: it also returns a merged or closed pull request of the same branch name. Keep only the entries whose head is `<push repository>`: direct, those whose `isCrossRepository` is false; from a fork, those whose `isCrossRepository` is true and whose `headRepositoryOwner.login` is the owner of the fork. The others come from another repository that happens to use the same branch name.
   - Nothing is left: this run creates a pull request.
   - One is left and its `baseRefName` is `develop`: this run updates it. Say so and give its URL.
   - One is left with another base, or more than one is left: stop and report them.
8. Confirm that the push of step 5 will not need force. Take the commit the branch has on GitHub: `headRefOid` of the pull request, or, when there is none, `gh api repos/<push repository>/branches/<branch> -q .commit.sha` (an error "Branch not found" means the branch is not there yet, which is fine).
   - It is the recorded commit: only the push itself is not needed. Go on with every other step: run the reviews and the tests (the commits may have been pushed without them), and in step 5 skip the push but still create the pull request, or update the body of the open one.
   - It is an ancestor of HEAD (`git merge-base --is-ancestor <commit> HEAD`): go on.
   - Otherwise (the branch was rebased or amended, or GitHub has commits this machine does not): stop and report. **This skill never pushes with force**, with or without `--force-with-lease`. The user brings the two together, or pushes with force by hand, and runs the skill again.

## 2. Run the reviews and fix the findings

### The range to review

Only what has not been reviewed yet is reviewed. `<range>` in this step is one of these two.

- **This run creates a pull request**: the whole branch, `origin/develop...HEAD`.
- **This run updates an open pull request**: what was added after the last review, `<reviewed>..HEAD`. `<reviewed>` is the commit that the sentence "Both reviews (code-review and security-review) were run on `<commit>`." names in "Testing" of the pull request body (step 5 writes it). The fixes that an earlier run made after its reviews come after that commit, so they are reviewed now.

When updating, review the whole branch, `origin/develop...HEAD`, if any of these applies, and say why in the report of step 4:

- The body has no such sentence, or it names more than one commit, or the body says that one of the reviews was not run.
- The commit is not an ancestor of HEAD (`git merge-base --is-ancestor <reviewed> HEAD` fails), because the history was rewritten.
- `git log --merges --oneline <reviewed>..HEAD` prints anything: the range would mix in the changes of `develop`.
- The user asks for a review of the whole branch.

If `<reviewed>` is HEAD itself, nothing is left to review: skip the reviews.

The range limits the changes to review, not the code to read: a review follows a change into its callers and the code around it.

### Run them

**When the range changes no code, the reviews are not needed: skip them.** Decide from `git diff --no-renames <range> --name-only`: no code changes when every file in it is a Markdown file (`*.md`, including `CLAUDE.md` and the skills) or is under `docs/`. Any other file counts as code, including tests, styles, UI text (`locales/`), `compose.yaml`, `app/Dockerfile`, `.env.example` and everything under `.github/` that is not Markdown; one such file is enough to need both reviews over the whole range. When unsure, run them.

Reviews skipped for this reason are not "not run": give no warning and do not ask whether to go ahead without them. Whether the tests are needed is decided separately, in step 3. In step 4, report the test results (or that the tests were skipped) and one line saying that the reviews were skipped because no code changes (or because nothing is left to review).

Otherwise, run both as follows.

Run both through the Skill tool, against `git diff <range>`. Tell each review that this is the range, so that it does not compare with `main` or go over what was reviewed before.

1. `code-review` with the arguments `medium --include-nits --include-pre-existing --max-findings all`, followed by the target: `<branch>` and the sentence "the diff to review is `git diff <range>`" with the files of `git diff <range> --name-only`. If its findings or its report show that it reviewed another diff, stop and report instead of using its result.
   - Always pass `medium`: without a level it reuses the level typed last, and the result would differ from run to run. Do not raise the level on your own judgment: `high` and above report many problems that arise only under rare conditions, and they hold back pull requests that are fine to merge.
   - Always pass the two `--include` flags: without them small points and bugs that were there before the change are left out, and the Suggestion and IMO classes below would stay empty.
   - Always pass `--max-findings all`: the number of findings is also kept from the last time it was typed, and a small number would cut findings before they are classified here.
   - Do not pass `--fix` or `--comment`.
2. `security-review`. It always builds the list and the diff of the whole branch by itself. Compare that list of changed files with `git diff origin/develop...HEAD --name-only`: the two must be the same. If they differ, it compared with the wrong branch: stop and report instead of using its result. When `<range>` is not the whole branch, have only `git diff <range>` reviewed: give the subagent it starts that diff instead of the whole one.

A review that is not offered in this session, fails, or ends without a result counts as not run, as written at the top of this skill: carry on and keep the name of that review for the warnings.

### Classify the findings

Put every finding from both reviews into one of three classes.

| Class | Meaning | What belongs here |
|---|---|---|
| Must | Fix before merging | A bug the change adds or makes worse **and that shows in ordinary use**, a vulnerability that can really be used, a broken rule of `CLAUDE.md` (such as `docs/en/` and `docs/ja/` out of step) |
| Suggestion | Better fixed, but the change can be merged as is | A bug that arises only under rare conditions (an unusual setup, an unlikely order of actions), a bug that was there before the change, missing tests, an implementation that is hard to follow |
| IMO | A matter of preference | Naming, small points of style |

Must covers only what this branch adds or makes worse. A problem that was there before the change, including a broken rule of `CLAUDE.md` or a vulnerability, is a Suggestion, so that it does not hold back an unrelated change; when it is a vulnerability, point it out to the user above the table as well.

Classify by what the finding is, not by the grade the review gave it: a rule of `CLAUDE.md` that this branch breaks is a Must even when `code-review` calls it a nit, and a problem it calls important is a Suggestion when it needs rare conditions to arise. Must is the class that stops the pull request, so keep it for what the user would not want merged: when unsure between Must and Suggestion, choose Suggestion and say in the table why it is not a Must.

### Fix what can be fixed

Before reporting, fix every finding, of any class, whose fix is clear. Typing `/create-pr` is also the request to commit these fixes.

Leave a finding as it is, and report it, when any of these applies:

- There is more than one reasonable fix, or the finding may not be a real problem.
- The fix changes a specification, an initial value, saved data, or which billed service is called and when (what `new-feature` says to ask the user about).
- The fix is large, or reaches well beyond what the branch changes.

Then:

1. Make the fixes by the rules of `CLAUDE.md` (both languages of the docs) and add a test for a fixed bug. In production mode, apply them to the running app only after step 3 has passed on the final commit; in development mode they are live as soon as they are saved. Commit each fix on its own, apart from the user's commits, so that one can be taken out without the others. Do not amend or rebase existing commits.
2. Record the new commit with `git rev-parse HEAD`: from here on it is the commit that step 3 tests and step 5 pushes. Do not run the reviews again; say in the report that the fixes themselves were not reviewed.

## 3. Run all the tests

**When the branch changes only documents, the tests are not needed: skip them and go on to step 4.** Decide from `git diff --no-renames origin/develop...HEAD --name-only`, always over the whole branch, also when `<range>` is shorter: only documents change when every file in it is under `docs/`, or is a Markdown file (`*.md`) outside `app/`. The commands below copy only files of `app/`, so such a change cannot alter the result. A Markdown file under `app/` can be copied, so it needs the tests. When unsure, run them. Tests skipped for this reason are not a check that could not be run: do not stop and give no warning.

Otherwise, run them as follows.

The tests come after the reviews, so that one run covers the fixes too. Run them on the commit that is to be pushed: the one recorded in step 1, or the one recorded after the fixes of step 2. Skipping the reviews is not by itself a reason to skip them. Run them also when a Must is left that was not fixed: the fixes of step 2 are on the branch by then, and must not stay there untested.

First confirm that `git rev-parse HEAD` is that commit and that `git status --short` prints nothing, because the commands copy the files of the working tree. If either differs, stop and report it with the findings of the reviews.

Run both suites with the commands in "Tests" in `README.md`, exactly as written there (they run in Docker, so Node.js on the host is not needed).

1. Unit tests (`npm test`).
2. E2E tests (`npm run test:e2e`, Playwright). Add `-e CI=1` to the `docker run` of this command, and change nothing else: with `CI` set, a `test.only` left in a spec fails the run, as it does in GitHub Actions. Without it only that one test would run and the suite would be reported as passed.
3. Only when the diff changes a file under `.github/workflows/`: `gh actions-lock --verify`. It checks that `.github/workflows/actions.lock` is up to date and writes nothing. Do not run `gh actions-lock` without `--verify`: that form rewrites the lock file.

The E2E suite takes several minutes, and longer the first time, while the image is pulled. Run each suite in the background, or with the longest timeout the tool allows, and wait until it ends. A run that is cut off by a timeout has no result: before starting it again, stop the container it left (`docker ps`, then `docker stop` for that one container only).

Run all of them even if the first one fails, so that the report covers everything.

If any of them fails:

- Because of a fix of step 2: take that fix out with `git revert`, report the finding as not fixed, record the new commit with `git rev-parse HEAD`, and run all the tests again.
- When fixes were made and the cause is not clear: run only the failed suite on the commit recorded in step 1, in a separate checkout (`git worktree add --detach <path in the scratchpad directory> <commit>`, removed afterwards). If it passes there, a fix is the cause.
- For any other reason, or when the cause is still not clear: **stop here and do not go on to step 5**. Report the names of the failed tests and the relevant output, together with the findings of the reviews.

The commands copy a fixed list of files and directories of `app/` into the container. If a suite fails because a file or directory the branch adds directly under `app/` is missing there (a module that cannot be found), say in the report that the commands in `README.md` and the list need that entry: CI checks out the whole tree and would pass.

## 4. Report

Report in one table, Must first, in the language the user is writing in:

| ID | Class | Source | Finding | Fix | State |
|---|---|---|---|---|---|
| [M1](app/server/x.js#L42) | Must | code-review | What is wrong and when it happens | How it was fixed, or how to fix it | Fixed (`abc1234`), or not fixed and why |

- ID is the first letter of the class and a number: `M1`, `M2`, … for Must, `S1`, … for Suggestion, `I1`, … for IMO. The user names findings by these IDs when saying which to fix, so an ID names one finding for the whole conversation. When the skill runs again in the same conversation, a finding that is reported again keeps its ID, and a new finding gets the next number that was never used: after `M1` to `M3`, the next new Must is `M4` even if `M1` to `M3` are fixed. Never give an old ID to another finding.
- The ID is a link to the place of the finding (the path from the root of the repository, with `#L` and the line). There is no separate column for the location.
- Source is `code-review` or `security-review`.
- If the same problem comes from both, write it once and name both sources.
- Above the table, write the test results (unit, E2E; or that they were skipped because only documents change), which reviews ran to the end and over which range, and the number of findings per class, fixed and not fixed. If a review was not run, put a warning first, before everything else: the name of the review, why it was not run, and that its findings are missing from the table. If the branch is behind `develop` (step 1.5), say so here.
- If there is no finding, say so in one line and leave out the table.

Then:

"Must", "Suggestion" and "IMO" below mean the findings that are not fixed.

- **One or more Must**: stop. Do not push and do not create the pull request. When the user has the fixes made and committed, report that they are committed and ask the user to type `/create-pr` again. Do not start the reviews and the tests again on your own: a run ends in a push, so the user starts each one.
   - The user can reject a Must (it is not a real problem) or lower it to Suggestion, by its ID. Only the user decides this: do not suggest it just to get past the stop. Then continue in the same run by the rules below, as long as no other Must is left. If the finding is reported again later in the conversation, keep the user's decision and say so in the table.
- **Suggestion or IMO only**: show the table and ask whether to go ahead as is. Go on to step 5 only after the user says yes.
- **Findings were fixed in this run, and none is left**: show the table and ask whether to go ahead, because the user has not seen the fixes. Go on to step 5 only after the user says yes.
- **No finding at all**: go on to step 5.
- **A review was not run and there is no Must**: never go on without asking, even when there is no finding or neither review ran. Show the warning and ask whether to go ahead without that review; go on to step 5 only after the user says yes. When the other review found a Must, the first rule applies: stop.

## 5. Push, and create or update the pull request

1. Confirm that nothing changed since the commit was recorded: `git rev-parse HEAD` is the recorded commit (the one of step 1, or the one recorded in step 2 or 3) and `git status --short` prints nothing. If either differs (for example something was committed while the table was on the screen), do not push, because the new commit has gone through neither the tests nor the reviews: report it and ask the user to type `/create-pr` again.
   - Also run the `gh pr list` of step 1.7 again and compare the number, `baseRefName` and `headRefOid`. If one of them is no longer the same (the pull request was merged or closed while the checks ran, one was opened, or commits were added on GitHub), do not push: report it. A changed `body` is not a reason to stop.
2. Push the branch with `git push -u <push remote> HEAD` (step 1, "Where the branch is pushed"; skip this when GitHub is already at the recorded commit). Never add `--force` or `--force-with-lease`: if the push is rejected, stop and report.
   - If it fails on authentication, push once over HTTPS with the credentials of `gh`: `git -c credential.helper= -c credential.helper='!gh auth git-credential' push https://github.com/<push repository>.git HEAD:refs/heads/<branch>`, and say in the report that this was needed.
   - Never push to `<upstream>` from a fork run, also when the push to the fork fails.
3. Write the body by following `.github/pull_request_template.md`. Read the template every time and keep its sections and their order; fill in each section as its comment says, and remove the comments. Do not write a body in any other shape.
   - Delete a section only where the template says it may be deleted. Where it says to write "No change", write that.
   - In "Testing", write what was run in step 3 and the result, the tests the branch adds, and what was not tested.
   - Write the commit the reviews ran on (the one recorded in step 1, not a fix added after them) in exactly this sentence: "Both reviews (code-review and security-review) were run on `<commit>`." The next run starts its review from that commit, so keep only one such sentence. When the reviews were skipped in an update, leave the sentence as it is. When only one review ran, do not write it: the next run then reviews the whole branch.
   - If a review was not run, write a warning as the first line of "Testing", so that the reviewer knows to look more closely: `> **Warning:** security-review was not run before this pull request (the skill is not available in this environment).` with the name and the reason that apply. Also name it under "Not tested".
   - If findings were fixed in this run (step 2), name in "Testing" the commits added after the reviews and say that the reviews did not cover them (the next run reviews them, if there is one). A fix that touches security is named by its commit only.
   - If the reviews were skipped because no code changes or because nothing is left to review (step 2), write that in one line in "Testing", without a warning.
   - If the tests were skipped because only documents change (step 3), write "Skipped (only documents change)" for the unit tests and the E2E tests, without a warning.
   - If the user chose to go ahead with Suggestion or IMO findings left as they are, list them under "Other changes" as known points, so that the reviewer sees them. Write each one as its ID and a sentence that says what the finding is: the reviewer has not seen the table, so an ID alone says nothing. Leave out every finding that touches security (anything from `security-review`, and anything about authentication, access, secrets, injection or data sent outside): the repository is public, and a weakness is not described there before it is fixed. Report those to the user only, and write in the body just that some review points are left for a follow-up.
4. Write the title and the body in English, as with commit messages. The title is one line that says what the change makes possible.
5. Pass the body from a file in the scratchpad directory.
   - No open pull request: create it with `gh pr create --repo <upstream> --base develop --head <head>`. Always pass `--repo` and `--head`: after a push over HTTPS or to a fork, `gh` cannot tell from the local branch where it was pushed, and in a clone of a fork it may choose the fork as the destination.
   - An open pull request: keep its title. Pass `--repo <upstream>` to the two commands below. Read its body again just before the edit (`gh pr view <number> --json body`), because someone may have edited it while the checks ran. Start from that text, not from an empty template, and change only the parts that no longer match the branch (the new commits in "Summary" or "Other changes", "Cost and data", the results in "Testing", "Docs"). Everything else stays word for word, including what the user or a reviewer added by hand (a checklist, a note, an image). Then pass the whole text with `gh pr edit <number> --body-file`, which replaces the body.
     - If the body does not follow the template (it was written by hand, or by Dependabot), keep it as it is and write only the "Testing" section of the template, with the results and any warning. If the body already has a "Testing" section (an earlier run added one), update that section in place, so that no old result or warning is left; add the section at the end only when there is none. Findings left as they are go inside this section too, with the same rule for leaving out those that touch security. Do not reshape the rest.

## 6. Report

Report the URL of the pull request, whether it was created or updated, the test results (or that the tests were skipped because only documents change), and the findings that were left as they are (if any). Do not merge.

If `code-review` ran to the end, also say in one line that it was run with `medium` and `--max-findings all`: it keeps the level and the number typed last, so the next `/code-review` typed without them may use these values. For each review that was not run, say that instead, with the reason. If the reviews were skipped because no code changes or because nothing is left to review, say so in one line.
