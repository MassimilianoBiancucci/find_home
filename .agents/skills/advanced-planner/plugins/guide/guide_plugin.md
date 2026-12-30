# Advanced planner plugin: guide

Directs the planner to use the repo's `guide/` (the guide skill's folder: architecture by component,
principles as a tree, known issues) during research and QA, and to include in the plan the guide
updates the PR needs. How the guide is changed is the guide skill's job; the planner only plans it.

## Detection

`guide/` exists at the repo root.

## Research

- Run the guide skill's Reading pass: `guide/overview.md`, then the component pages of the area the
  task touches, including their "Features served" (the features each component supports, and so what
  else a change can affect).
- Read only the **relevant** principles: `guide/principles/README.md`, then the clusters whose
  "Read when" matches the task, descending while they match. Never all principles, unless the user
  asks.
- Read the `guide/issues/` entries of the area.
- In notes, cite guide pages and principles with links instead of re-describing them.

## QA

- If the plan would break a principle, ask a question that names it and proposes either a way that
  respects it or a principle change for team review. Never assume a principle change.
- A known limit discovered during research: propose logging it (guide skill, Logging an issue) as part
  of the plan.

## Plan

Skill updates row (simple mode) or section of the dedicated sub-plan (advanced mode):

| Skill | What changes | Done by |
|---|---|---|
| Guide | component pages the PR makes untrue (text, flows, "Features served" rows), new pages for new components, issues to log or delete | guide skill, Updating pass, in the same PR (the last task group when an OpenSpec change is involved) |

Principles are never part of the planned updates, unless the user agreed a principle change in the
QA; then the plan calls it out for team review.

## Never

- Write in `guide/` during planning.
