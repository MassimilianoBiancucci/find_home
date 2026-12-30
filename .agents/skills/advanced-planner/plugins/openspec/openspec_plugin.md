# Advanced planner plugin: OpenSpec

Directs the planner to use the repo's OpenSpec specs and changes during research and QA, to work out
how the specs are impacted, and to include in the plan the OpenSpec change the PR needs. The planner
never writes in `openspec/`: when the plan is implemented, its first step creates the change with
`openspec-propose`, using the plan as input.

## Detection

`openspec/config.yaml` exists at the repo root.

## Research

- Read `openspec/config.yaml` ("When a change is needed", context, rules).
- List the specs (`openspec list --specs`) and read the ones of the features the task touches
  (`openspec show <spec> --type spec`), scenarios included.
- **Impact:** from each touched spec, find the components that serve it (guide pages whose "Features
  served" lists it, when the guide plugin applies), then the other features those components serve,
  and read their specs. Record which specs change and which only need re-checking.
- List changes in flight (`openspec list`); read any that touches the same area.
- Read the decisions behind the touched specs (the spec's Purpose names them, in archived `design.md`
  files).

## QA

- Behaviour change or not: decide from `config.yaml` ("When a change is needed"); ask only if unclear.
- A change in flight overlaps the task: ask how to proceed (wait, extend it, or separate).
- The plan would reverse a recorded decision: ask, naming the decision.

## Plan

Skill updates rows (simple mode) or the dedicated sub-plan (advanced mode), in this order:

| Order | Skill | What changes | Done by |
|---|---|---|---|
| first | OpenSpec | the change in outline: name, capabilities (new / modified), requirement deltas in short, specs to re-check | `openspec-propose`, with the plan as input |
| during | OpenSpec | tasks implemented | `openspec-apply-change` |
| last task group | Guide | as the guide plugin lists | guide skill, Updating pass |
| before archive | OpenSpec | verification | `openspec-verify-change` |
| last commit | OpenSpec | archive (deltas merged into the specs) | `openspec-archive-change` |

No behaviour change: no OpenSpec change; say so in the plan, with the reason from `config.yaml`.

## Never

- Write in `openspec/`, or run CLI commands that write (`openspec new change`, `archive`, sync).
- Edit the `openspec-*` skills (`openspec update` regenerates them).
