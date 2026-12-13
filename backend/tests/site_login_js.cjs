// Runs a login script (jobs/login.py) on a saved login page in jsdom and prints {result, user, password, submitted}.
// Usage: node site_login_js.cjs <script.js> <page.html> <url> [submitted]   (NODE_PATH must reach jsdom)
// Every fetch answers a fictional login; `submitted` marks the tab as having submitted once already.
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');
const [script, page, url, mode] = process.argv.slice(2);
const dom = new JSDOM(fs.readFileSync(page, 'utf8'), {
  url, runScripts: 'dangerously', virtualConsole: new VirtualConsole(),      // jsdom cannot navigate: keep it quiet
  beforeParse(window) {
    window.__fetched = [];
    window.fetch = async (u) => { window.__fetched.push(String(u)); return { ok: true, status: 200, json: async () => ({ user: 'test@example.invalid', password: 'not-a-real-password' }) }; };
    if (mode === 'submitted') window.sessionStorage.setItem('__fhLoginSubmitted', '1');
  },
});
const w = dom.window;
let submitted = 0;
const form = w.document.querySelector('form');
if (form) form.addEventListener('submit', (e) => { submitted++; e.preventDefault(); });
Promise.resolve(w.eval(fs.readFileSync(script, 'utf8'))).then(async (result) => {
  await new Promise((r) => setTimeout(r, 200));                               // the script clicks after 50 ms
  const val = (n) => (w.document.querySelector(`input[name="${n}"]`) || {}).value;
  process.stdout.write(JSON.stringify({ result: JSON.parse(result), user: val('user'), password: val('password'), submitted,
                                        fetched: w.__fetched, flag: w.sessionStorage.getItem('__fhLoginSubmitted') }));
});
