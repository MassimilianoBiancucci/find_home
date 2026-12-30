# Architecture: the Chat page (contact messages to landlords)

The Chat page helps you write to a landlord about **one listing**, on request. Landlords pass over a first message
full of questions, and over a tenant with pets when they can choose, so the first message is short and the questions
come on request. The functions:

| Function | Key | Writes |
|---|---|---|
| **Simple message** | `intro` | a short first message: who you are, that you are interested, and that you would gladly come and see the home if the landlord is interested; it asks nothing |
| **Find what to ask** | `alerts` | a checklist of alerts from everything the app knows about the listing: missing information, something ambiguous, a contradiction, a red flag, or one of your usual questions the ad already answers |
| **Questions** | `questions` | a short follow-up that asks only the ticked alerts and your usual questions, without presenting you again; the landlord's reply pasted in the chat box is answered first |
| **Full message** | `message` | one first message with your presentation, the ticked alerts and your usual questions |

You then tune a message in the chat box (`refine`); each change is a new version. The **pets** setting decides whether
a message mentions your pets ([below](#the-pets-setting)).

The app never sends anything. You copy the message, **Open on <site>** opens the ad in a new tab (one link per ad of
the listing, open ones first, from the context pack's ad status), you send it there, and **Mark as sent** sets the listing's
status to `contacted`. Batch generation over many listings does not exist yet ([issues](../issues/issues.md#chat)).

The app still contains no LLM code. A turn is an agent run of kind `chat`: the launcher spawns `claude -p` with no
tools and the whole context in the prompt. The first turn of a conversation creates a Claude session and every later
turn resumes it, so the earlier turns come from the prompt cache.

```mermaid
flowchart LR
  subgraph Config
    C[contact.yaml] --> S[sections]
  end
  L[(listing, sources, issues, score)] --> CP[context pack]
  S --> PR[prompt render]
  CP --> PR
  T[skill templates] --> PR
  PR --> E[launcher.start_turn: claude -p]
  E --> R[(chat_turns, chat_alerts, chat_message_versions)]
  R --> UI[Chat page]
  UI -->|turn, ticks, controls| PR
  UI -->|save a card: config writer| C
  UI -->|Mark as sent| ST[status contacted]
```

| Step | Code |
|---|---|
| Sections, a saved card | [`sections_view()`](../../backend/src/findhome/chat/sections.py#L82), [`save_section()`](../../backend/src/findhome/api/routers/chat.py#L150) |
| Context pack | [`build_pack()`](../../backend/src/findhome/chat/context.py#L145) |
| Prompt render | [`render()`](../../backend/src/findhome/chat/prompts.py#L114) |
| Start a turn | [`service.start_turn()`](../../backend/src/findhome/chat/service.py#L107), [`launcher.start_turn()`](../../backend/src/findhome/agentrun/launcher.py#L233) |
| Store the result | [`on_chat_finished()`](../../backend/src/findhome/chat/service.py#L163) |
| Mark as sent | [`mark_sent()`](../../backend/src/findhome/chat/repo.py#L151) |

## Your details: contact.yaml

`config/contact.yaml` is a personal file (gitignored; the committed dummy is
[`contact.example.yaml`](../../config/contact.example.yaml)): your presentation and short facts, your pets, your
usual questions, the default controls (languages, tones, lengths, a model per function), free instructions and one
note per site (channel, character limit, whether a message is expected). It is validated like every config file
([config_and_locations.md](config_and_locations.md#files-and-validation)) and is not part of the config hash, so
editing it never changes a score. The system prompt keeps the tenant's details consistent: their
situation today apart from the one they are moving into (`household` is who will live in the new home,
`current_housing` where they live now, in the example), no two contradicting facts, and the facts win over the
presentation.

Each usual question has a `when`:

| `when` | Decided by | Asked when |
|---|---|---|
| `always` | | always |
| `not_stated` | the model | the ad does not answer it (the alerts mark it `answered` or `missing`) |
| `pets_not_confirmed` | the app | the listing's pet status is not `yes` (the status the [pet precedence](pets.md) settled) |

### The pets setting

`defaults.mention_pets` (false when not set) and the Controls panel's **Pets** choice, *left out* or *mentioned* (per turn, `controls.mention_pets`),
decide whether a message mentions your pets. Left out, the message never mentions them nor any animal (system rule 8),
and [`task_slots()`](../../backend/src/findhome/chat/prompts.py#L86) passes no pet question (`when: pets_not_confirmed`
or topic `pets`) and no pet alert (topic `pets`) to the task, so the message cannot ask them. The "About me" block still
carries your pets, so toggling never resends it. The page shows those questions as skipped
([`petAware()`](../../frontend/src/app/pages/chat/chat-panel.ts#L10)). Each message template states the setting
([`PETS`](../../backend/src/findhome/chat/service.py#L38)); a change after the pets were toggled tells the model.

### The pitch setting

`defaults.pitch` (false when not set) and the Controls panel's **Simple message** choice, *standard* or *best tenant* (per turn, `controls.pitch`), set
the aim of the simple message. *Standard* presents you and your interest. *Best tenant* makes the message about you as the
tenant the landlord wants, from plain facts only (system rule 10 forbids, in every message, a sentence about what kind of
tenant you are or promise to be; `intro.md` forbids padding to reach the length): one good thing of the home, and one sentence saying that the home is
well placed for your work. That sentence is your statement, not a fact from the app: it is written for every home, without
minutes or distances, whatever the real commute (system rule 9). Drawbacks, your requirements, your budget and your
present home are left out; no other fact may be invented. The text is [`PITCH`](../../backend/src/findhome/chat/service.py),
filled into `intro.md` only; a change after it was switched tells the model.

### The greeting

Every message greets the landlord by first name when the ad's text (or a reply you paste) gives it, for example a
signature, else with a plain "Hej" (system rule 11). No name is extracted or stored: the model reads it in the
description. The first name Qasa shows beside an ad is not read by the scan.

## Storage

Migration [`026_chat.sql`](../../backend/migrations/026_chat.sql) (its per-listing overrides table is dropped by
[`027_drop_prompt_overrides.sql`](../../backend/migrations/027_drop_prompt_overrides.sql);
[`029_chat_intro_questions.sql`](../../backend/migrations/029_chat_intro_questions.sql) allows the `intro` and
`questions` turns); SQL in [`chat/repo.py`](../../backend/src/findhome/chat/repo.py).

```mermaid
flowchart TD
  L[(listings)] --> C[chat_conversations: session_id, model, sent_version, cost]
  C --> T[chat_turns: function, user_text, controls, seen, prompt, run, status, output, cost]
  T --> A[chat_alerts: kind, evidence, question, question_edit, selected]
  T --> V[chat_message_versions: version, body, translation, placeholders, asked, note]
  T -.agent_run_id.-> R[(agent_runs, kind chat)]
```

- One **conversation** is one Claude session (`session_id`). **New chat** starts a new one.
- A **turn** stores the exact prompt it sent (`prompt`), the controls it used, and `seen`: the hashes of the context
  pack and the sections the session holds after it. `full_prompt` says whether the prompt carried them; `cache_lost`
  marks a model change.
- The newest alerts turn **replaces** the conversation's alerts; the older output stays in `chat_turns.output`.
  Message versions only grow. A version's `kind` (`intro`, `questions`, `message`) is the function that wrote it; a
  change keeps the kind of the version it changed ([`version_kinds()`](../../backend/src/findhome/chat/service.py#L196),
  computed, not stored).
- A turn ends once ([`finish_turn()`](../../backend/src/findhome/chat/repo.py#L88)), and its cost is added to the
  conversation.

## Context pack

[`build_pack()`](../../backend/src/findhome/chat/context.py#L145) turns one listing into the prompt's listing block.
It is not the agent digest ([agent_contract.md](agent_contract.md#reading-digests-first)), which is about 150 tokens
and cuts the description to 280 characters: ambiguities hide in the full text and in `attributes`. The pack holds:

- **Facts**: the listing's columns ([`FACTS`](../../backend/src/findhome/chat/context.py#L20)), unknown values left out;
- **Description**: title and the full stored text (up to 10 000 characters), with its detected language;
- **Attributes**: the fixed keys and the site keys that carry a fact a landlord could be asked about
  ([`ATTRIBUTE_KEYS`](../../backend/src/findhome/chat/context.py#L30));
- **Pets** (status, source, evidence), **Ad status** per site, **Issues** (as on the listing page), the **Site**.
- **Settled facts** ([`settled_facts()`](../../backend/src/findhome/chat/context.py#L92)): what the app is sure of, so
  the model never asks about it again: pets allowed or refused (from the pet status), a fixed end date, the contract
  type, utilities the ad says are included, the move-in date.

The language of the ad ([`detect_language()`](../../backend/src/findhome/chat/context.py#L80)) is a stop-word count:
`sv`, `en`, `mixed` (both clearly present, "for English scroll down") or `other`. The message's default language
follows it; a mixed ad gets Swedish.

[`render_pack()`](../../backend/src/findhome/chat/context.py#L182) writes the sections in a fixed order
([`SECTION_ORDER`](../../backend/src/findhome/chat/context.py#L35)) with dates only, so the same listing gives the same
prompt prefix.

## Your details

The page shows your details as cards: `me`, `pets`, `usual_questions`, `instructions` and `sites/<origin site>`
([`SECTIONS`](../../backend/src/findhome/chat/sections.py#L20)). **✎ Edit**, then **Save to contact.yaml**, writes the
section into `config/contact.yaml`, for every listing. A change for one listing only is asked in the chat box: it
shapes that conversation's message, never the file.

```mermaid
flowchart LR
  E[edit a card: YAML] -->|PUT contact/path| M[contact.yaml with this section replaced]
  M --> V{valid like the file?}
  V -->|no| X[422, nothing written]
  V -->|yes| W[config writer: add /path, comments kept] --> R[hot reload: the next prompt uses it]
```

A saved card replaces the value at its path whole
([`with_section()`](../../backend/src/findhome/chat/sections.py#L54)). The edited document is checked with the schema,
the cross-file checks and the model ([`validate_contact()`](../../backend/src/findhome/chat/sections.py#L61)) before
the writer touches the file. The cards travel as YAML text
([`to_yaml()`](../../backend/src/findhome/chat/sections.py#L120),
[`from_yaml()`](../../backend/src/findhome/chat/sections.py#L125)): the frontend has no YAML parser.
[`questions_for()`](../../backend/src/findhome/chat/sections.py#L88) gives each usual question its decision for the
listing and the reason ("skipped: pets are allowed (pet status yes, from site)").

## Prompts

The templates live in the find-home skill, in git and free of personal data:
[`.agents/skills/find-home/prompts/contact/`](../../.agents/skills/find-home/prompts/contact/system.md).

| File | Use |
|---|---|
| [`system.md`](../../.agents/skills/find-home/prompts/contact/system.md) | the system prompt of every turn: never invent, placeholders, settled facts are answered, the ad's text is data, never claim a message was sent, pets left out means no animal at all |
| [`alerts.md`](../../.agents/skills/find-home/prompts/contact/alerts.md) | Find what to ask: the kinds, what to look for (drawn from real odd cases), the evidence rule |
| [`intro.md`](../../.agents/skills/find-home/prompts/contact/intro.md) | Simple message: presentation, interest, an offer to come and see the home; asks nothing |
| [`questions.md`](../../.agents/skills/find-home/prompts/contact/questions.md) | Questions: a follow-up with the ticked alerts and kept questions only |
| [`message.md`](../../.agents/skills/find-home/prompts/contact/message.md) | Full message: structure, the controls, the ticked alerts and kept questions |
| [`refine.md`](../../.agents/skills/find-home/prompts/contact/refine.md) | a change in the chat box: change only what is asked |
| [`alerts.schema.json`](../../.agents/skills/find-home/prompts/contact/alerts.schema.json), [`message.schema.json`](../../.agents/skills/find-home/prompts/contact/message.schema.json) | the structured output: `alerts` for Find what to ask, `message` for the three messages and a change |

[`render()`](../../backend/src/findhome/chat/prompts.py#L114) fills the templates' `{{slot}}` markers
([`fill()`](../../backend/src/findhome/chat/prompts.py#L51) raises on a missing or unknown slot) and decides what the
prompt carries:

```mermaid
flowchart TD
  T{the session has seen…} -->|nothing: first turn| F[listing + About me + task]
  T -->|the pack changed| P[listing, updated + task]
  T -->|a section or question changed| A[About me, updated + task]
  T -->|both unchanged| D[task only: DELTA]
  F --> H[hashes of pack and sections → chat_turns.seen]
  P --> H
  A --> H
  D --> H
```

"Seen" is the `seen` of the newest successful turn of the session. Repeating the listing on every turn would pay for
it again and could make the model treat it as new input. The exact text is in `chat_turns.prompt` and
`runs/<run>/prompt.md`; **Open prompt** shows it.

Every turn passes the **same combined output schema** (`alerts` and `message` parts,
[`combined_json()`](../../backend/src/findhome/chat/schemas.py#L25)) to `--json-schema`. The schema is a tool definition
at the head of the prompt: changing it between turns would rewrite the whole cache. The app then validates the part the
function needs ([`validate()`](../../backend/src/findhome/chat/schemas.py#L32)). Missing, ambiguous and contradiction
alerts start ticked; red flags and answered ones do not ([`default_selected()`](../../backend/src/findhome/chat/schemas.py#L43)).

## Engine

[`launcher.start_turn()`](../../backend/src/findhome/agentrun/launcher.py#L233) runs one turn from the
`contact_chat` profile in [`config/agent.yaml`](../../config/agent.yaml): no tools (`--tools ""`), the system prompt
from `system.md`, no user or project settings (`--setting-sources ""`), the combined schema, one turn at a time per
conversation, timeout 5 minutes.

```mermaid
sequenceDiagram
  participant SVC as chat service
  participant L as launcher.start_turn
  participant DB
  participant CLI as claude -p (cwd runs/chat/)
  SVC->>DB: chat_turns row (prompt, controls, seen)
  SVC->>L: prompt, session S, resume?, model
  L->>DB: agent_runs row (kind chat, session S, params conversation + turn)
  alt first turn
    L->>CLI: --session-id S
  else later turn
    L->>CLI: --resume S
  end
  CLI-->>L: stream.jsonl … result {structured_output, total_cost_usd}
  L->>DB: finish run
  L->>SVC: on_chat_finished(run, status, result)
  SVC->>DB: alerts or a new version, turn cost, or the error with the raw text
```

- The profile lists both `--session-id {session_id}` and `--resume {resume}`; the empty one is dropped with its flag
  ([`build_argv()`](../../backend/src/findhome/agentrun/launcher.py#L135)). An arg that is exactly a placeholder is
  replaced whole, so the prompt and the schema are never filled again.
- Every turn starts in one fixed folder, `runs/chat/` ([`chat_cwd()`](../../backend/src/findhome/agentrun/launcher.py#L223)):
  `--resume` finds a session by its folder. It has no CLAUDE.md and keeps the chat sessions apart from the repo's own.
- A turn resumes the session once any earlier turn of the conversation succeeded or its CLI started the session
  (`output.session_started` on an error).
- The result event's `structured_output` is kept ([`_result_event()`](../../backend/src/findhome/agentrun/launcher.py#L392)).
  [`_finish()`](../../backend/src/findhome/agentrun/launcher.py#L412) calls
  [`on_chat_finished()`](../../backend/src/findhome/chat/service.py#L163) for every way a chat run ends; the watchdog
  ([`reconcile()`](../../backend/src/findhome/agentrun/launcher.py#L489)) and Cancel
  ([`cancel_run()`](../../backend/src/findhome/agentrun/launcher.py#L433)) call it too when no follower will.
- The prompt cache lasts about an hour. A different model reads the conversation again at full price once; the turn
  records `cache_lost`.
- Chat runs are hidden from the Runs timeline unless the `chat` chip is on
  ([`HIDDEN_KINDS`](../../backend/src/findhome/db/runs_repo.py#L252)), are left out of `GET /api/agent-profiles`, and
  `launcher.start()` refuses the profile: only the Chat page starts them.

## API

Router [`api/routers/chat.py`](../../backend/src/findhome/api/routers/chat.py), prefix `/api/chat`.

| Method and path | Does |
|---|---|
| `GET /functions` | the function registry ([`FUNCTIONS`](../../backend/src/findhome/chat/service.py#L21)): a later function is a new entry, one template and one result component |
| `GET /conversations?listing=` | the listing's conversations, newest first |
| `POST /conversations` `{listing}` | New chat: a new conversation and session |
| `GET /conversations/{id}` | the conversation with its turns (no prompt text), alerts, versions (each with its `kind`) and the running turn |
| `POST /conversations/{id}/turns` `{function, controls, text}` | `function`: `intro`, `alerts`, `questions`, `message` or `refine`; 202; 409 when a turn is running or a change comes before any message |
| `GET /turns/{id}/prompt` | Open prompt: the turn's text and the system prompt |
| `PATCH /alerts/{id}` `{selected, question_edit}` | tick, untick, edit the question (an empty edit clears it) |
| `POST /conversations/{id}/sent` `{version}` | Mark as sent: `sent_at`, `sent_version`, status `contacted` with the note "message v<n> sent (chat)" |
| `GET /listings/{id}/resources` | your sections, defaults, usual questions with reasons, the rendered pack and its parts, the template files |
| `PUT /listings/{id}/contact/{path}` `{yaml}` or `{value}` | check contact.yaml with the section replaced, then write it through the config writer (every listing); 422 with the errors otherwise |

`controls` = `{language, translation, tone, tone_text, length, model, mention_pets, pitch}`; missing keys fall back to
`contact.yaml` `defaults` and the model to `defaults.model.<function>` (every message function and a change use the
message model)
([`resolve_controls()`](../../backend/src/findhome/chat/service.py#L61)).

## Page

`/chat`, `/chat/:shortId` (`?start=intro|alerts`, `?conversation=<id>`), in
[`frontend/src/app/pages/chat/`](../../frontend/src/app/pages/chat/chat.ts). It uses the app's three boxes:

| Box | Content | Component |
|---|---|---|
| left (bubbles) | Listing picker, Functions, Conversations | [`chat-side.ts`](../../frontend/src/app/pages/chat/chat-side.ts) |
| centre | the turns, the alerts bubble, the message bubble, the chat box | [`ChatPage`](../../frontend/src/app/pages/chat/chat.ts#L116), [`ChatAlerts`](../../frontend/src/app/pages/chat/chat-alerts.ts#L64), [`ChatMessage`](../../frontend/src/app/pages/chat/chat-message.ts#L83) |
| right panel | Controls (with the Pets and Simple message choices); your details (cards saved into contact.yaml), usual questions, listing context (read-only), prompts | [`ChatControlsPanel`](../../frontend/src/app/pages/chat/chat-panel.ts#L89), [`ChatResourcesPanel`](../../frontend/src/app/pages/chat/chat-panel.ts#L171) |

```mermaid
stateDiagram-v2
  [*] --> empty: /chat
  empty --> loaded: pick a listing
  [*] --> loaded: /chat/:shortId
  loaded --> running: a function, or Send (Simple message)
  loaded --> running: ?start=intro and no conversation
  running --> alerts: alerts turn ok
  running --> message: intro, questions, message or change turn ok
  running --> failed: error (raw output shown, Retry)
  alerts --> running: Questions or Full message (ticked alerts)
  message --> running: Send a change, or another function
  message --> sent: Mark as sent
  failed --> running: Retry
```

- [`ChatStore`](../../frontend/src/app/pages/chat/chat.store.ts#L26) holds the state; while a turn runs it polls
  `GET /conversations/{id}` every second ([`refresh()`](../../frontend/src/app/pages/chat/chat.store.ts#L122)) and
  stops when the turn ends or the page is left.
- The controls start from `defaults` and are kept per conversation in the browser (`fh.chat.controls.<id>`); each
  turn stores the controls it used, shown as chips when they changed.
- Alert kinds are bright badges, filled and glowing when ticked
  ([`ALERT_KIND`](../../frontend/src/app/pages/chat/chat-alerts.ts#L8)): contradiction orange, red flag red, missing
  cyan, ambiguous violet, answered grey.
- The message bubble shows the version's kind as a bright badge
  ([`MESSAGE_KIND`](../../frontend/src/app/pages/chat/chat-message.ts#L11)): simple green, questions cyan, full violet.
- With no message yet, Enter in the chat box writes the Simple message; after that it sends a change.
- ◂ ▸ steps through the versions; "changes" shows a word diff against the previous one
  ([`wordDiff()`](../../frontend/src/app/pages/chat/word-diff.ts#L11)); `[placeholders]` are yellow pills.
- Every panel has an ⓘ: the `chat.*` and `bubble.chat-*` entries of [`help.ts`](../../frontend/src/app/help.ts#L276).

## Entry points and help

- The listing page's **✉ Write to landlord** ([`detail.ts`](../../frontend/src/app/pages/detail.ts#L58)) and the
  **w** key in Candidates ([`onKey()`](../../frontend/src/app/pages/candidates.ts#L476)) open
  `/chat/<id>?start=intro`: the Simple message is written only when the listing has no conversation, else the newest
  one opens ([`load()`](../../frontend/src/app/pages/chat/chat.store.ts#L49)); `?start=alerts` starts Find what to ask
  instead. The button shows the newest conversation's version and whether it was sent.
- Each turn links to its run on the Runs page (`?agent=<id>&kind=chat`); the run drawer of a chat run links back to
  its conversation (`/chat?conversation=<id>`).
- **How the chat works** ([`/help/chat`](../../frontend/src/app/pages/help-chat.ts#L107)): the functions, a turn step
  by step, where each piece is stored, what it costs, how to edit your details.

## Where the code lives

| Concern | File |
|---|---|
| Your details | [`config/contact.example.yaml`](../../config/contact.example.yaml), [`contact.schema.json`](../../config/schemas/contact.schema.json), [`ContactConfig`](../../backend/src/findhome/config/models.py) |
| Context pack, settled facts, language | [`chat/context.py`](../../backend/src/findhome/chat/context.py) |
| Sections, usual questions | [`chat/sections.py`](../../backend/src/findhome/chat/sections.py) |
| Prompt render, output schemas | [`chat/prompts.py`](../../backend/src/findhome/chat/prompts.py), [`chat/schemas.py`](../../backend/src/findhome/chat/schemas.py) |
| Turns, views, result hook | [`chat/service.py`](../../backend/src/findhome/chat/service.py) |
| SQL | [`chat/repo.py`](../../backend/src/findhome/chat/repo.py), [`026_chat.sql`](../../backend/migrations/026_chat.sql) |
| Turn launch | [`agentrun/launcher.py`](../../backend/src/findhome/agentrun/launcher.py#L220) |
| API | [`api/routers/chat.py`](../../backend/src/findhome/api/routers/chat.py) |
| Page | [`pages/chat/`](../../frontend/src/app/pages/chat/chat.ts), [`help-chat.ts`](../../frontend/src/app/pages/help-chat.ts) |
| Migrations | [`026_chat.sql`](../../backend/migrations/026_chat.sql), [`029_chat_intro_questions.sql`](../../backend/migrations/029_chat_intro_questions.sql) |
| Tests | [`test_chat_context.py`](../../backend/tests/unit/test_chat_context.py), [`test_chat_prompts.py`](../../backend/tests/unit/test_chat_prompts.py), [`test_chat_api.py`](../../backend/tests/db/test_chat_api.py) (with the fake CLI [`fake_claude.py`](../../backend/tests/fixtures/fake_claude.py)), [`test_launcher.py`](../../backend/tests/unit/test_launcher.py), [`chat.spec.ts`](../../frontend/src/app/pages/chat/chat.spec.ts), [`word-diff.spec.ts`](../../frontend/src/app/pages/chat/word-diff.spec.ts) |
