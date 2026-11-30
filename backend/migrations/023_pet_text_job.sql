-- The pet check on stored descriptions: the keyword rules first, then a small model reads the descriptions the app
-- already stored (no browser), 10 at a time, for the passing homes whose pet policy is still unknown.
INSERT INTO jobs (key, type, label, settings) VALUES
  ('pet_text', 'pet_text', 'Pet policy from the stored descriptions',
   '{"subset": {"passes_hard_filters": true, "pet_status": ["unknown"], "has_description": true, "exclude_checked_within_days": 30, "order": "score_desc"}, "n": 50, "launcher": "cli", "model": "haiku"}')
ON CONFLICT (key) DO NOTHING;
