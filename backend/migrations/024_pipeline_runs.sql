-- One update pipeline per site (scan → details → pets → status → analysis → routes → score): one row per pipeline run,
-- its steps' states in `steps`, and the pipeline id on every run a step starts (scan, agent and job runs), so the Runs
-- page can show a pipeline's steps together. The hardwired chains are gone: their job settings go too.
CREATE TABLE pipeline_runs (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    site_slug   text NOT NULL,
    status      text NOT NULL DEFAULT 'running'
                CHECK (status IN ('running', 'ok', 'partial', 'failed', 'cancelled')),
    trigger     text NOT NULL DEFAULT 'app',
    steps       jsonb NOT NULL DEFAULT '{}'::jsonb,
    settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
    reason      text,
    started_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz
);
CREATE INDEX pipeline_runs_site_idx ON pipeline_runs (site_slug, started_at DESC);
CREATE UNIQUE INDEX pipeline_runs_one_running ON pipeline_runs (site_slug) WHERE status = 'running';

ALTER TABLE scan_runs  ADD COLUMN pipeline_run_id uuid REFERENCES pipeline_runs(id) ON DELETE SET NULL;
ALTER TABLE agent_runs ADD COLUMN pipeline_run_id uuid REFERENCES pipeline_runs(id) ON DELETE SET NULL;
ALTER TABLE job_runs   ADD COLUMN pipeline_run_id uuid REFERENCES pipeline_runs(id) ON DELETE SET NULL;
CREATE INDEX scan_runs_pipeline_idx  ON scan_runs (pipeline_run_id) WHERE pipeline_run_id IS NOT NULL;
CREATE INDEX agent_runs_pipeline_idx ON agent_runs (pipeline_run_id) WHERE pipeline_run_id IS NOT NULL;
CREATE INDEX job_runs_pipeline_idx   ON job_runs (pipeline_run_id) WHERE pipeline_run_id IS NOT NULL;

UPDATE jobs SET settings = settings - 'chain_after_scan' - 'chain_after_details'
 WHERE settings ? 'chain_after_scan' OR settings ? 'chain_after_details';
