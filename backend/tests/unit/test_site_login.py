"""Site login by email and password (jobs/login.py): credentials read from the gitignored config/site_logins.env only
when asked, one login script per job run, the password given once and only to the login page's origin, and the script
itself on fictional login pages in jsdom. All data is fictional."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from findhome.core import paths
from findhome.jobs import login

REPO = Path(__file__).resolve().parents[3]
TESTS = REPO / "backend" / "tests"
NODE_MODULES = REPO / "frontend" / "node_modules"
ORIGIN = "https://login.example.invalid"
AUTH = {"mode": "none", "login": {"start": "https://site.example.invalid/minasidor/", "origin": ORIGIN,
                                  "method_link": 'a[href*="loginEnkel"]', "user_field": "user",
                                  "password_field": "password", "user_env": "EXAMPLE_EMAIL",
                                  "password_env": "EXAMPLE_PASSWORD"}}


def site(auth=None):
    return SimpleNamespace(slug="example", name="Example site", auth=AUTH if auth is None else auth)


@pytest.fixture
def root(tmp_path, monkeypatch):
    import findhome.config.store as store_mod

    (tmp_path / "config").mkdir()
    monkeypatch.setenv("FINDHOME_ROOT", str(tmp_path))
    paths.repo_root.cache_clear()
    monkeypatch.setattr(store_mod, "_store", store_mod.ConfigStore(tmp_path / "config", tmp_path / "sites"))
    login._codes.clear()
    login._tried.clear()
    yield tmp_path
    paths.repo_root.cache_clear()


def write_env(root: Path, email: str = "test@example.invalid", password: str = "not-a-real-password") -> None:
    (root / "config" / login.FILE).write_text(f"EXAMPLE_EMAIL={email}\nEXAMPLE_PASSWORD={password}\n")


def test_without_the_file_or_with_empty_values_there_is_no_login_and_the_hint_says_how(root):
    assert login.status(site()) == "not_configured" and login.credentials(site()) is None
    write_env(root, password="")
    assert login.status(site()) == "not_configured"
    hint = login.hint(site())
    assert "config/site_logins.env" in hint and "EXAMPLE_EMAIL" in hint and "EXAMPLE_PASSWORD" in hint
    assert login.status(site({"mode": "none"})) == "none" and login.hint(site({"mode": "none"})) is None
    with pytest.raises(login.LoginError, match="site_logins.env"):
        login.issue(site(), "jr-1")


def test_credentials_are_read_when_asked_and_never_put_in_the_environment(root):
    write_env(root)
    assert login.status(site()) == "available"
    assert login.credentials(site()) == ("test@example.invalid", "not-a-real-password")
    assert "EXAMPLE_PASSWORD" not in os.environ


def test_one_login_script_per_job_run_and_it_holds_no_password(root):
    write_env(root)
    got = login.script(site(), "jr-1", "http://127.0.0.1:8200")
    assert got["open"] == AUTH["login"]["start"] and got["origin"] == ORIGIN
    assert "not-a-real-password" not in got["script"] and "test@example.invalid" not in got["script"]
    with pytest.raises(login.LoginError, match="already tried"):
        login.script(site(), "jr-1", "http://127.0.0.1:8200")
    assert login.script(site(), "jr-2", "http://127.0.0.1:8200")["script"]          # another job run: its own


def test_the_password_is_given_once_and_only_to_the_login_origin(root):
    write_env(root)
    sites = {"example": site()}
    code = login.issue(site(), "jr-1")["code"]
    assert login.take(code, None, sites) is None                                    # curl, a local process
    assert login.take(code, "http://localhost:4400", sites) is None                 # the app's own UI
    assert login.take(code, "https://site.example.invalid", sites) is None          # the listing site itself
    assert login.take(code, ORIGIN, sites) == ("test@example.invalid", "not-a-real-password")
    assert login.take(code, ORIGIN, sites) is None                                  # once
    late = login.issue(site(), "jr-2")["code"]
    login._codes[late]["expires"] = time.time() - 1
    assert login.take(late, ORIGIN, sites) is None                                  # expired


def test_login_origins_for_cors(root):
    assert login.login_origins({"a": site(), "b": site({"mode": "none"})}) == {ORIGIN}


def test_the_real_site_declares_its_login_and_the_example_names_its_variables():
    from dotenv import dotenv_values

    from findhome.config.loader import load_all

    bundle = load_all(REPO / "config", REPO / "sites")
    cfg = login.login_cfg(bundle.sites["bostadsformedlingen"])
    assert cfg and cfg["origin"].startswith("https://") and cfg["start"].startswith("https://bostad.stockholm.se/")
    example = dotenv_values(REPO / "config" / "site_logins.env.example")
    assert example == {cfg["user_env"]: "", cfg["password_env"]: ""}


# ── the login script in jsdom ────────────────────────────────────────────────────────────────────────────────────
needs_jsdom = pytest.mark.skipif(not shutil.which("node") or not (NODE_MODULES / "jsdom").exists(),
                                 reason="needs node and frontend/node_modules/jsdom")


def run_js(js: str, page: str, url: str, tmp: Path, mode: str = "") -> dict:
    path = tmp / "login.js"
    path.write_text(js)
    out = subprocess.run(["node", str(TESTS / "site_login_js.cjs"), str(path), str(TESTS / "fixtures" / page), url, mode],
                         capture_output=True, text=True, check=True, timeout=60,
                         env={**os.environ, "NODE_PATH": str(NODE_MODULES)})
    return json.loads(out.stdout)


@needs_jsdom
def test_the_script_fills_and_submits_the_form_once(root, tmp_path):
    write_env(root)
    js = login.script(site(), "jr-1", "http://127.0.0.1:8200")["script"]
    r = run_js(js, "bostadsformedlingen/login_form.html", f"{ORIGIN}/siteminderagent/forms/loginEnkel.jsp", tmp_path)
    assert r["result"] == {"step": "submitted"} and r["submitted"] == 1 and r["flag"] == "1"
    assert (r["user"], r["password"]) == ("test@example.invalid", "not-a-real-password")
    assert len(r["fetched"]) == 1 and r["fetched"][0].startswith("http://127.0.0.1:8200/api/site-login/")
    again = run_js(js, "bostadsformedlingen/login_form.html", f"{ORIGIN}/siteminderagent/forms/loginEnkel.jsp",
                   tmp_path, "submitted")
    assert again["result"]["step"] == "refused" and again["submitted"] == 0 and again["fetched"] == []


@needs_jsdom
def test_the_script_opens_the_email_form_and_stays_off_other_pages(root, tmp_path):
    write_env(root)
    js = login.script(site(), "jr-1", "http://127.0.0.1:8200")["script"]
    r = run_js(js, "bostadsformedlingen/login_choose.html", f"{ORIGIN}/siteminderagent/forms/choose.jsp", tmp_path)
    assert r["result"] == {"step": "opening_form"} and r["fetched"] == []
    off = run_js(js, "bostadsformedlingen/login_form.html", "https://site.example.invalid/minasidor/", tmp_path)
    assert off["result"]["step"] == "not_on_login_page" and off["fetched"] == [] and off["submitted"] == 0
