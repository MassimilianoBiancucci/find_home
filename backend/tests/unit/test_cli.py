from typer.testing import CliRunner

from findhome.cli.main import app

runner = CliRunner()


def test_help_lists_commands():
    res = runner.invoke(app, ["--help"])
    assert res.exit_code == 0
    for cmd in ("scan", "commute", "digest", "ingest", "listings", "site", "run", "config", "db"):
        assert cmd in res.output


def test_config_validate_ok(shared_repo, monkeypatch):
    """Runs against the committed examples, not the owner's personal config files."""
    from findhome.core import paths

    monkeypatch.setenv("FINDHOME_ROOT", str(shared_repo))
    paths.repo_root.cache_clear()
    try:
        res = runner.invoke(app, ["config", "validate"])
    finally:
        paths.repo_root.cache_clear()
    assert res.exit_code == 0, res.output
    assert "config valid" in res.output


def test_schema_markdown_mentions_contract():
    res = runner.invoke(app, ["config", "schema", "ingest", "--markdown"])
    assert res.exit_code == 0
    assert "### ListingIn" in res.output and "pet_status" in res.output


def test_api_down_message():
    res = runner.invoke(app, ["--api", "http://127.0.0.1:9", "digest", "history"])
    assert res.exit_code == 2


def test_jobs_batch_script_sends_the_run_and_writes_the_file(tmp_path, monkeypatch):
    from findhome.cli import main
    from findhome.core import paths

    calls = []

    class FakeApi:
        def get(self, path, **params):
            calls.append((path, params))
            return {"script": "'started'", "pages": 3, "open": "https://site.invalid/", "site": "qasa", "kind": "detail"}
    monkeypatch.setattr(main, "_api", lambda: FakeApi())
    monkeypatch.setenv("FINDHOME_AGENT_RUN_ID", "run-1")
    monkeypatch.setenv("FINDHOME_ROOT", str(tmp_path))
    paths.repo_root.cache_clear()
    try:
        res = runner.invoke(app, ["jobs", "batch-script", "jr-1"])
    finally:
        paths.repo_root.cache_clear()
    assert res.exit_code == 0, res.output
    assert calls == [("/api/job-runs/jr-1/batch-script", {"run": "run-1"})]       # the run as a query parameter
    assert (tmp_path / "runs" / "batch" / "jr-1.js").read_text() == "'started'"
    assert "open: https://site.invalid/" in res.output


def test_a_get_keeps_the_query_written_in_its_path(monkeypatch):
    import httpx

    from findhome.cli.client import Api

    seen = []
    monkeypatch.setattr(httpx.Client, "send", lambda self, request, **kw: seen.append(str(request.url))
                        or httpx.Response(200, json={}, request=request))
    api = Api("http://api.invalid")
    api.get("/api/zone/Z1/heatmap?sets=a,b&mode=walk")
    api.get("/api/x", run="r1")
    assert seen == ["http://api.invalid/api/zone/Z1/heatmap?sets=a,b&mode=walk", "http://api.invalid/api/x?run=r1"]
