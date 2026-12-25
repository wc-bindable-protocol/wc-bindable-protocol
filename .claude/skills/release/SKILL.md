---
name: release
description: Cut a lockstep release of all @wc-bindable/* workspaces — bump versions, update RELEASE_NOTES, tag, publish to npm from GitHub Actions. Use it from the first step of a release — "bump the version", "prepare the release", "cut 0.x.y" — not only when it is time to publish.
---

# Release skill

This monorepo uses **lockstep versioning**: every `packages/*` shares one version, and every dependency of one workspace on another (`@wc-bindable/<x>` on `@wc-bindable/core`) names that same version on each release.

The skill is a checklist. Walk it top to bottom, from the first step: a release that consults it only at publish time has already skipped the checks that matter. Confirm with the user before any step that cannot be undone (merging the release, pushing the tag, approving the publish).

Three rules that hold throughout:

- **Pushing the tag is what publishes.** The tag `v<NEW>` starts [publish.yml](../../../.github/workflows/publish.yml), which builds the tagged commit and publishes every package by npm's trusted publishing (OIDC). There is no npm token and no one-time code. So everything that can be checked is checked before the tag is pushed, and a tag is never pushed to try something out.
- **The human operator pushes the tag and approves the publish**, never this skill and never Claude. The publish job waits in the GitHub environment `npm` for the operator's approval.
- **Nothing is published from a working folder.** 0.12.0 was: the operator's folder was on an unreleased branch, and 18 packages went out with that branch's code. The exception is § Publishing by hand.

## Pre-flight

1. Working tree clean — `git status`. If dirty, stop and ask the user.
2. On `main`, up to date — `git fetch && git status`. The release is prepared on a branch made from there.
3. CI is green on `main`.
4. Target version — if the user did not say one, read the top of [RELEASE_NOTES.md](../../../RELEASE_NOTES.md) and ask which bump (patch / minor / major). Establish `<NEW>` (e.g. `0.12.0`) and `<PREV>` (e.g. `0.11.0`). For a release candidate (`1.0.0-rc.1`), read § Release candidates first: it says what differs in the steps below.
5. `git tag --list "v<NEW>"` and `git ls-remote --tags origin "v<NEW>"` are both empty. If not, stop: see Failure recovery.
6. `node scripts/test-peer-minimum.mjs --check-registry` passes: no framework has a major that is out and that nothing here tests. The peer ranges have no upper bound, so the release would claim it. At 0.13.0 five majors were out untested, and with one of them, Solid 2, the adapter did not work. If it fails, test the major first: add it under `newer` in [peer-minimums.json](../../../peer-minimums.json), and run `--newer` and the browser suite. An adapter that does not work with it is a defect to fix before the release. The alternative, an upper bound on the range, is the user's decision: after 1.0 it is a breaking change.

## 1. Bump versions in lockstep

On a branch (`release/v<NEW>`).

For each `packages/*/package.json`:

- `version` → `<NEW>`
- Every `dependencies` / `peerDependencies` / `devDependencies` / `optionalDependencies` entry that names another `@wc-bindable/*` workspace → `^<NEW>`

**Also every other workspace that depends on one of them.** The root `package.json` lists the workspaces; today the one outside `packages/` is `examples/stencil/components`. A workspace left on `^<PREV>` no longer matches its sibling, so npm stops linking it and asks the registry instead.

`ls packages/` is the source of truth for the set of packages. Do not bump or publish a package that a README or an old lockfile mentions and the disk does not have.

## 2. Refresh the lockfile

```
npm install --legacy-peer-deps
```

Plain `npm install` fails with ERESOLVE in this repository; CLAUDE.md says why. Use the install step, not a script that rewrites the lockfile.

Inspect the `package-lock.json` diff:

- Expected: the version of each workspace entry, and the ranges of the dependencies between them. Nothing else.
- Not expected: a third-party package added or dropped, or an optional package of another operating system removed. A lockfile written on one OS can lose the others' optional packages, and then `npm ci` fails in CI and for every contributor on that OS. Investigate before continuing; do **not** delete `node_modules/` or `package-lock.json` as a reflex.

Then check that the lockfile installs from scratch, in a checkout that has no `node_modules/` (a temporary `git worktree` with the changed `package.json` files and lockfile copied in):

```
npm ci --legacy-peer-deps --dry-run
```

## 3. Update RELEASE_NOTES.md

Between releases the notes open with `# Unreleased`. The release commit turns that heading into `# v<NEW>`, removes the sentence under it that says the version is still to be set, and adds the lockstep table at the end of the section, in the shape of the previous release's `## Packages`.

Read the section once against `git log v<PREV>..HEAD --oneline`: every change that a user can observe is there, and breaking changes come first. RELEASE_NOTES is a historical document — leave older sections untouched.

[SPEC-CHANGELOG.md](../../../SPEC-CHANGELOG.md) works the same way: if it has a `## Unreleased` section, the release commit renames it to `## <NEW>`. Check it against the same log: every change to SPEC.md, SPEC-extensions.md or a vector of CONFORMANCE.md has an entry with its class.

## 4. Check

```
node scripts/check-release.mjs <NEW>
```

It fails unless every package is at `<NEW>`, every workspace names `^<NEW>` for its siblings, the lockfile agrees, RELEASE_NOTES.md opens with `# v<NEW>` and a table that lists exactly the packages on disk, and SPEC-CHANGELOG.md has no `## Unreleased` section left.

Then what CI will run:

```
npm test
npm run build
node scripts/check-conformance.mjs
npm run test:integration --workspaces --if-present
npm run test:adapters
npm run test:majors
```

All must pass. The integration suites need the build first.

`node scripts/check-api.mjs` (after the build) compares each package's public API with `api/<package>.api.md`. It must pass too. A release that changes the public API carries the regenerated report and says so in the release notes; after 1.0 that is a major release unless the change only adds.

**If an integration test fails, do not assume a regression.** A tightening in `@wc-bindable/remote` can make a test stale: a test that reaches a failure mode through an undeclared name now fails earlier, at the name check. Triage each failure:

- **Stale test** — production behavior is intentionally stricter than the test assumed. Fix the test so that it exercises the path it is named for, and commit that **separately, before** the release commit.
- **Real regression** — stop the release, fix the code, start again from this step.

## 5. Commit, pull request, merge

One commit:

```
git add packages/*/package.json examples/stencil/components/package.json package-lock.json RELEASE_NOTES.md SPEC-CHANGELOG.md
git commit -m "chore: release v<NEW>"
```

Push the branch and open a pull request. CI must be green on it. Merge only when the user says so.

## 6. Tag, locally

The operator's folder goes on `main`, at the commit the merge produced, with a clean tree. Leave any work in progress committed on its branch.

```
git status
git checkout main && git pull
node scripts/check-release.mjs <NEW>
git tag -a v<NEW> -m "v<NEW>"
```

Check that CI is green on that commit, and that the commit contains `.github/workflows/publish.yml`: GitHub runs the workflow as it is in the tagged commit, and a tag on a commit without it publishes nothing.

## 7. Push the tag — the operator runs this

This starts the publish. Give the operator the command, and wait:

```
git push origin v<NEW>
```

The `build` job then refuses unless the tag is on `main` and the tree is the release of `<NEW>` (step 4's check). It builds, and does a dry run of the publish. Every package's `prepublishOnly` runs `scripts/check-publish.mjs`, for the dry run as for the real publish: HEAD is the commit of the tag, the working tree is clean, the last root build was made at that commit, and a prerelease goes to `next` and nothing else does. Never pass `--ignore-scripts`.

## 8. Approve the publish — the operator does this

Before approving, skim the file list of each package in the log of the step "Dry run of the publish": `dist/`, `README.md`, `LICENSE` and `package.json` (the `files` field enforces this). If `node_modules/`, `tests/`, a source `.ts` or a tooling file shows up, reject, and fix `files`.

The operator approves on the page of the run: Review deployments → `npm` → Approve and deploy. The `publish` job then publishes the `dist/` that the `build` job made. It installs nothing, because it is the job that may publish, and no third-party install script should run in it.

## 9. Check the registry

The `verify` job runs

```
node scripts/check-release.mjs <NEW> --published
```

which asks the registry, past npm's cache, for every package at `<NEW>`, and fails if one is missing, if the `gitHead` npm recorded for it is not the commit of the tag `v<NEW>` (a package published from another checkout is caught here), or if the dist-tag does not name it: `latest` for a release, `next` for a prerelease. The release is done when this job is green.

**A package that is missing at first is not yet a partial publish.** npm may list a version only minutes after the publish, and not in the order it was sent. At 0.13.0 the first check found 15 of the 20 missing; four minutes later all were there, with no action. So the script asks again every 30 seconds for ten minutes before it fails. If it fails only because npm was slow, re-run that job alone. Only what is still missing then, or what the log of the `publish` job says has failed, counts as missing. If the `publish` job itself failed, see Failure recovery.

## Release candidates

A release candidate publishes every package at `1.0.0-rc.N` by steps 1 to 9, with these differences. (1.0 gate D1, #62.)

- **When.** Every other 1.0 gate is closed, and the last 0.x minor had no breaking change.
- **Versions.** `<NEW>` is `1.0.0-rc.N`, counted from 1, and the ranges between workspaces are `^1.0.0-rc.N`. Such a range admits the later candidates and 1.0.0 itself.
- **Dist-tag.** A candidate goes to `next`, so that a plain `npm install` keeps getting the last 0.x release. The workflow passes `--tag next` for a tag with a hyphen in it; there is nothing to do by hand.
- **Notes.** The section `# v1.0.0-rc.N` says what changed since the release or candidate before it, and how to install the candidate: `npm install @wc-bindable/core@next`.
- **The soak.** At least one real downstream project uses the candidate for the period agreed in #62. A fix that breaks nothing is the next candidate, and the period goes on. A breaking fix is the next candidate too, and the period starts again.
- **1.0.0** is the code of the last candidate: between the two, only the versions, the release notes and the sentences that say "until 1.0" change. Its notes link [MIGRATION.md](../../../MIGRATION.md). It goes to `latest`.
- **Afterwards `next` still names the last candidate**, and `npm install @wc-bindable/core@next` would keep installing it. The operator removes it, one package at a time: `npm dist-tag rm @wc-bindable/<name> next`.

## Failure recovery

- **A check fails before the merge**: nothing has been published. Fix the cause on the release branch and repeat from step 4.
- **The tag already exists locally**: stop. An earlier attempt left it, or the version was cut before. Look at `git tag --list "v<NEW>"` and the remote before doing anything.
- **The tag exists on the remote**: never move it, never force-push it. Cut a new version.
- **The `build` job fails, or the operator rejects the publish**: nothing has been published. If the cause is outside the tree (the network, a runner), re-run the job. Otherwise the tag stays where it is and the fix is a new version.
- **The `publish` job fails before the first package** (`ENEEDAUTH`, or a 404 for a package that exists): npm did not accept the workflow. Compare the trusted publisher of the package with § Trusted publishing, register it again if it is missing or expired, and re-run the job.
- **The `publish` job stops part-way**: do not unpublish, and do not re-run it: it would stop at the first package that is already there. `node scripts/check-release.mjs <NEW> --published --wait=0` lists what is missing, and `npm view @wc-bindable/<name> versions` shows what landed for one package. Fix the cause and cut the next version, which ships every package. Do not try to complete a partial release at the same version.
- **The dist-tag is wrong** — step 9 reports that `latest` is a prerelease, or that `next` or `latest` does not name the version. The versions themselves are fine: a dist-tag can be moved at any time. The operator puts it back, one package at a time: `npm dist-tag add @wc-bindable/<name>@<VERSION> latest` (or `next`). Put `latest` right first: every plain install gets what it names.
- **A version was published from the wrong tree** — step 9 reports a `gitHead` that is not the tag (this happened in v0.12.0): stop any publish still running. Do not unpublish. If the tag of that version has not been pushed, do not push it: it would announce code that is not what npm has. Cut a patch from the release commit with the same content and release notes that say what the bad version contained, publish it by this checklist, and have the operator deprecate the bad version, one package at a time: `npm deprecate "@wc-bindable/<name>@<BAD>" "Published from the wrong source tree. Use <PATCH>."`. Deprecation can be undone; an unpublished version number can never be used again.

## Trusted publishing

Each package on npm names the workflow that may publish it: the repository `wc-bindable-protocol/wc-bindable-protocol`, the workflow file `publish.yml`, the environment `npm`, and the action `npm publish`. All of these must match, and so must `repository.url` in the package's `package.json`. Renaming the file or the environment means registering all the packages again.

The operator sets it up, with an npm account that can write to the packages and has two-factor authentication:

1. On GitHub, Settings → Environments → `npm`: the operator is a required reviewer, "Prevent self-review" is off, and deployments are limited to tags `v*`. Do this first. GitHub creates an environment that does not exist when a job names it, without a reviewer, and the publish would not wait.
2. On npm, one trusted publisher for each package. `npm trust` needs npm 11.15 or later, and the package must exist on the registry. In PowerShell, at the repository root:

   ```powershell
   Get-ChildItem packages -Directory | ForEach-Object {
     npm trust github "@wc-bindable/$($_.Name)" --file publish.yml --repo wc-bindable-protocol/wc-bindable-protocol --env npm --allow-publish --yes
     Start-Sleep 2
   }
   ```

   **A new registration expires unless a publish succeeds within two days**, so do this just before step 7. `npm trust list @wc-bindable/<name>` shows what is registered.
3. After the first publish has succeeded, on npm, each package's Settings → Publishing access → "Require two-factor authentication and disallow tokens".

**A new package** cannot be registered before it exists on npm. Its first version is published by hand, before the release that contains it, and it is registered then.

## Publishing by hand

Only when GitHub Actions or trusted publishing is not available and the release cannot wait, or for the first version of a new package. The operator runs it, never Claude, and the packages carry no provenance. In a checkout of the tag, with a clean tree:

```
npm ci --legacy-peer-deps
npm run build
npm publish --workspaces --access public --dry-run
npm publish --workspaces --access public --otp=<6-digit-code>
node scripts/check-release.mjs <NEW> --published
```

A release candidate needs `--tag next` on both publish commands. A new package alone is `--workspace @wc-bindable/<name>` instead of `--workspaces`. If the tag has not been pushed yet, pushing it afterwards starts the workflow: reject its publish job.

## Decisions recorded here

- **Lockstep stays, at 1.0 and after it.** Every package goes to 1.0.0 in the same release. A part that is not ready for the promise is labelled instead of being held back on 0.x: the Stability column of the README's package table for a package or an entry point, and [SPEC-extensions.md § Stability at 1.0](../../../SPEC-extensions.md#stability-at-10) for a part of the specification. A release that changes what a label says changes the label in the same commit. (1.0 gate A5.)
- **A change to SPEC.md, SPEC-extensions.md or a vector of CONFORMANCE.md has an entry in [SPEC-CHANGELOG.md](../../../SPEC-CHANGELOG.md).** The release commit turns its `## Unreleased` heading into `## <NEW>`, as step 3 does for the release notes. (1.0 gate C2.)
- **Packages are published from GitHub Actions by trusted publishing, from 2026-12.** Until 1.0.0-rc.4 the operator published by hand with a one-time code, and 1.0 gate D3 had left provenance for later. npm attaches a provenance attestation to every package published this way.
- **No GitHub Release is created.** RELEASE_NOTES.md is the record.

## Repo-specific notes

- `vitest.config.ts` aliases `@wc-bindable/core` and `@wc-bindable/remote` to source. Tests pass against source; what is published is `dist/` from `tsc`. After a change to a public type, inspect the affected `dist/index.d.ts` before tagging.
- `formal/` is not a workspace and is not published. A release does not touch it.
- A workspace that was merged in and later removed from disk can linger in `package-lock.json` flagged `"extraneous": true`. `scripts/check-release.mjs` reports such an entry. Remove the whole block, re-run the install, and check with `ls packages/` that it has no counterpart on disk.
