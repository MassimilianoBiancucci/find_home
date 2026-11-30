-- Update all: the pipelines started together share an update id, so one panel follows them and adds up their totals.
ALTER TABLE pipeline_runs ADD COLUMN update_id uuid;
CREATE INDEX pipeline_runs_update_idx ON pipeline_runs (update_id) WHERE update_id IS NOT NULL;
