-- The exact routes job: one ResRobot itinerary per point for the passing homes scoring at or above the routes
-- threshold (agent.yaml pipeline.defaults.routes.min_score, added to the subset when it sets none) whose minutes to
-- your points are still estimates, then a new score.
INSERT INTO jobs (key, type, label, settings) VALUES
  ('routes_exact', 'routes_exact', 'Exact routes for the best homes',
   '{"subset": {"passes_hard_filters": true, "reach_estimated": true, "order": "score_desc"}, "n": 100}')
ON CONFLICT (key) DO NOTHING;
