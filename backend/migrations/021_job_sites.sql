-- One running execution per job type and site: a job run's sites (from its settings' subset; NULL = every site), so
-- two sites' details or status runs can run side by side while the same site's second run is refused.
ALTER TABLE job_runs ADD COLUMN sites text[];
UPDATE job_runs SET sites = ARRAY(SELECT jsonb_array_elements_text(settings->'subset'->'sites'))
 WHERE jsonb_typeof(settings->'subset'->'sites') = 'array' AND jsonb_array_length(settings->'subset'->'sites') > 0;
CREATE INDEX job_runs_running_idx ON job_runs (job_key) WHERE status = 'running';
