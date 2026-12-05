-- Chat page: conversations about one listing (contact messages to landlords), their turns, alerts and message
-- versions, and per-listing overrides of contact.yaml sections. Guide: guide/architecture/chat.md.
CREATE TABLE chat_conversations (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    listing_id   uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    session_id   uuid NOT NULL,                       -- the Claude session every turn resumes
    model        text,                                -- model of the last turn (a change loses the prompt cache)
    sent_at      timestamptz,                         -- Mark as sent
    sent_version int,
    cost_usd     numeric(10,4) NOT NULL DEFAULT 0,    -- sum of the turns' costs
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_conversations_listing_idx ON chat_conversations (listing_id, created_at DESC);

CREATE TABLE chat_turns (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
    seq             int NOT NULL,
    function        text NOT NULL CHECK (function IN ('alerts', 'message', 'refine')),
    user_text       text,                             -- your words in the chat box
    controls        jsonb NOT NULL DEFAULT '{}',      -- language, translation, tone, tone_text, length, model
    seen            jsonb NOT NULL DEFAULT '{}',      -- hashes of the pack and sections the session has received
    full_prompt     boolean NOT NULL DEFAULT true,    -- FULL (pack + sections) or DELTA prompt
    cache_lost      boolean NOT NULL DEFAULT false,   -- the model changed since the previous turn
    prompt          text NOT NULL,                    -- the exact prompt sent (Open prompt)
    agent_run_id    uuid REFERENCES agent_runs(id) ON DELETE SET NULL,
    status          text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'error')),
    error           text,
    output          jsonb,                            -- structured output as returned (or {raw} on an error)
    cost_usd        numeric(10,4),
    created_at      timestamptz NOT NULL DEFAULT now(),
    finished_at     timestamptz,
    UNIQUE (conversation_id, seq)
);
CREATE INDEX chat_turns_run_idx ON chat_turns (agent_run_id) WHERE agent_run_id IS NOT NULL;

-- the newest alerts turn of a conversation replaces these rows; the older output stays in chat_turns.output
CREATE TABLE chat_alerts (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
    turn_id         uuid NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
    position        int NOT NULL,
    kind            text NOT NULL CHECK (kind IN ('missing', 'ambiguous', 'contradiction', 'red_flag', 'answered')),
    topic           text,
    text            text NOT NULL,
    evidence        text,
    question        text,                             -- the suggested question
    question_edit   text,                             -- your edit; wins when set
    usual_question_id text,                           -- one of your usual questions this alert is about
    selected        boolean NOT NULL                  -- default: questions on, red flags and answered off
);
CREATE INDEX chat_alerts_conversation_idx ON chat_alerts (conversation_id, position);

-- message versions only grow
CREATE TABLE chat_message_versions (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id      uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
    turn_id              uuid NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
    version              int NOT NULL,
    language             text NOT NULL,
    body                 text NOT NULL,
    translation          text,
    translation_language text,
    placeholders         jsonb NOT NULL DEFAULT '[]',
    asked                jsonb NOT NULL DEFAULT '[]',  -- the questions the message contains
    note                 text,                         -- the model's note to you (not part of the message)
    created_at           timestamptz NOT NULL DEFAULT now(),
    UNIQUE (conversation_id, version)
);

-- a contact.yaml section changed for one listing only, until Apply permanently writes it to the file
CREATE TABLE listing_prompt_overrides (
    listing_id uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    path       text NOT NULL,                         -- a contact.yaml path: me/presentation, pets, sites/qasa …
    value      jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (listing_id, path)
);
