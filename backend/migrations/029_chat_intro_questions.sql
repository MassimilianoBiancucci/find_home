-- The Chat page's Simple message (intro) and Questions functions are turns too.
ALTER TABLE chat_turns DROP CONSTRAINT IF EXISTS chat_turns_function_check;
ALTER TABLE chat_turns ADD CONSTRAINT chat_turns_function_check
    CHECK (function IN ('alerts', 'intro', 'questions', 'message', 'refine'));
