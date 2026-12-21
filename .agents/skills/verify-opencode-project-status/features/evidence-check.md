# Repo gates (evidence and pstack readiness)

This repo uses strict pstack commit evidence and a project-local verification
skill. `verify.sh` checks the wiring in `doctor`; the actual commit/PR gates run
directly against the branch and PR body.

## Sub-features

- `evidence.strict` — `.pstack/evidence.yml` has `strict: true`.
- `evidence.checker` — `enforce/evidence-check.mjs` executable; checks commit
  `Evidence:`/`Visual:` lines and PR body sections (`Finish condition`,
  `Verification` or `Evidence`, `Visual proof` with a local media file,
  `Independent verifier`, `Deferrals`).
- `evidence.workflow` — `.github/workflows/evidence.yml` runs the checker on PR
  bodies and pushed commits.
- `ready.gate` — pstack `check-repo-ready.sh <repo>` passes ready and ship
  modes once artifacts/commits exist.

## How to get to it (user POV)

A builder or verifier runs the repo gates from the repository root after
committing on the feature branch:

```sh
node enforce/evidence-check.mjs commits --repo . --range main..HEAD --strict
~/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh .
~/.agents/skills/chief-dispatch/scripts/check-repo-ready.sh . --ship
```

A PR body built from `.github/pull_request_template.md` is checked with:

```sh
node enforce/evidence-check.mjs pr --repo . --body pr-body-draft.md
```

## Driving it with the repo gates

`verify.sh doctor` asserts the files, executable bit, `strict: true`, workflow
reference, and no `/home/` in `src/` or `opencode/`. The commit/PR gate commands
are run by the builder/verifier after commits exist; their output is recorded
in the work unit report and gate logs under `verification/artifacts/<run-id>/`.

## Gotchas

- Commit evidence is per commit: `main..HEAD` must show a resolvable
  `Evidence:` line on every non-merge commit. A commit cannot cite an artifact
  added only in a later commit.
- `--ship` requires the committed verification report/artifacts and a visual
  proof file committed under `verification/artifacts/<run-id>/visual-proof/`.
- The visual proof checker requires a `visual:` item in the PR body pointing at
  a local media file (PNG/JPG/WebP/GIF/MP4/WebM) that resolves in the repo.
- The PR title must follow `type(scope): subject` per pstack playbook.
