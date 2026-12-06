// Bostadsförmedlingen ad status and your queue place, for the status step (batch reads in your Chrome,
// prompts/listing_batch.md). Run on ONE listing page (https://bostad.stockholm.se/bostad/<id>/) open in the user's
// browser, or by the batch on each fetched page. Read only.
//
// Ad status (the same rules as site.yaml ad_status): a redirect to /annonsen-ar-inte-langre-tillganglig/ → removed;
// the status box (.house-body-intresseanmalan .house-content > strong) "Bostaden är förmedlad" → rented,
// "Annonseringen är avslutad" → applications_closed, "Annonsen är avregistrerad" → removed; any box that lets you
// register or tells you about your registration → open.
//
// Your queue (only when logged in; seen on 40 pages, 2026-12-05): "Din preliminära plats just nu: N av M" (the place
// your queue time gives you among the M who registered), "Du har anmält intresse" (registered, "Din kötid: <date>"),
// "Du kan inte anmäla intresse på detta objekt" (cannot register). The reason comes from the conditions section:
// "max antal samtidiga intresseanmälningar" → max_applications (your three registrations at once, every listing);
// otherwise → conditions (this home's conditions). Logged out, the box says "För att anmäla intresse …": no queue.
//
// Registered, the listing page shows no place: it is on Mina sidor, one card per registration
// (.bems-intresseanmalankort, "Köplats: N av M", the home's /bostad/<id>/ link; 2026-12-05). The script reads
// /minasidor/ once (kept for the rest of a batch) and takes the card of this home; no answer → no place.
//
// Output: {status, evidence: {rule, value, url_final}, queue: {logged_in, registered, can_apply, place, of, reason,
// queue_since}}. With window.FH_POST = {api, site, run, job_run} set, the result goes straight to the app
// (POST <api>/api/inbox/raw, kind "status") and only the app's short answer comes back.
(async () => {
  // your place for a home you registered on, from Mina sidor's registration cards (read once per page or batch)
  const minaPlace = async (id) => {
    try {
      if (!globalThis.__fhBfMina) {
        globalThis.__fhBfMina = fetch('https://bostad.stockholm.se/minasidor/', { credentials: 'include' })
          .then((r) => (r.ok ? r.text() : '')).catch(() => '');
      }
      const html = await globalThis.__fhBfMina;
      const page = new DOMParser().parseFromString(html || '', 'text/html');
      for (const card of page.querySelectorAll('.bems-intresseanmalankort')) {
        if (!card.innerHTML.includes(`/bostad/${id}/`)) continue;
        const chip = (card.querySelector('.bems-intresseanmalankort__queue-chip')?.textContent || card.textContent || '')
          .replace(/\s+/g, ' ');
        const m = chip.match(/Köplats:?\s*(\d+)\s*av\s*(\d+)/i);
        return m ? [+m[1], +m[2]] : null;
      }
    } catch (e) { /* no place */ }
    return null;
  };
  const doc = await (async () => {
    const base = { url_final: location.href };
    if (/\/annonsen-ar-inte-langre-tillganglig\//.test(location.pathname)) {
      return { status: 'removed', evidence: { ...base, rule: 'removed_url', value: location.pathname } };
    }
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const boxEl = document.querySelector('.house-body-intresseanmalan');
    const box = clean(boxEl?.textContent);
    const head = clean(document.querySelector('.house-body-intresseanmalan .house-content > strong')?.textContent) || box;
    const page = clean(document.body?.textContent);
    const CLOSED = [['Bostaden är förmedlad', 'rented'], ['Annonseringen är avslutad', 'applications_closed'],
      ['Annonsen är avregistrerad', 'removed']];
    for (const [words, status] of CLOSED) {
      if (head.startsWith(words) || box.includes(words)) return { status, evidence: { ...base, rule: 'box', value: head.slice(0, 160) } };
    }
    if (!box) return { status: 'unknown', evidence: { ...base, rule: 'no status box', value: document.title } };
    const loggedOut = /För att anmäla intresse/i.test(box);
    const registered = /Du har anmält intresse/i.test(box);
    const cannot = /kan inte anmäla intresse/i.test(box);
    const place = box.match(/plats[^0-9]{0,40}(\d+)\s*av\s*(\d+)/i);
    const since = box.match(/Din kötid:?\s*(\d{4}-\d{2}-\d{2})/i);
    const reason = registered ? 'registered' : !cannot ? (loggedOut ? null : 'open')
      : /max antal samtidiga intresseanmälningar/i.test(page) ? 'max_applications' : 'conditions';
    const id = (location.pathname.match(/\/bostad\/(\d+)/) || [])[1];
    const mina = registered && !place && id ? await minaPlace(id) : null;
    const [at, of] = place ? [+place[1], +place[2]] : mina || [null, null];
    const queue = loggedOut ? { logged_in: false } : {
      logged_in: true, registered, can_apply: !registered && !cannot,
      place: at, of, reason, queue_since: since ? since[1] : null,
    };
    return { status: 'open', evidence: { ...base, rule: 'box', value: head.slice(0, 160) }, queue };
  })();
  const P = window.FH_POST;
  if (!P) return doc;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 10000);
  try {
    const res = await fetch(`${P.api}/api/inbox/raw`, { method: 'POST', headers: { 'content-type': 'application/json' },
      signal: stop.signal,
      body: JSON.stringify({ kind: 'status', site: P.site, run: P.run, job_run: P.job_run, url: location.href, doc }) });
    const answer = await res.json().catch(() => ({}));
    return { posted: res.ok, http: res.status, ...answer };
  } catch (e) {
    const error = e && e.name === 'AbortError'
      ? 'no answer from the app in 10 s (Chrome may be asking to allow local network access)' : String(e);
    return { posted: false, error, doc };            // blocked (permission, app down): submit it with the CLI
  } finally {
    clearTimeout(timer);
  }
})()
