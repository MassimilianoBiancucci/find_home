# Qasa — navigation guide

Status: **active, agent_browser** (onboarded 2026-10-31). Scripted HTTP requests get **429** from qasa.com,
so scans happen in the user's browser with [`extract.js`](extract.js), see §3 and §7. Qasa (qasa.com, formerly qasa.se) is a rental marketplace for second-hand (andrahand) and some
first-hand homes. It also publishes **Blocket Bostad** listings (`attributes.platform = "blocket"`), so a
separate Blocket Bostad scan would mostly find the same flats.

## 1. Purpose and coverage
Rentals only, Sweden-wide. Stockholms län had 5 162 listings on 2026-10-31; 2 320 with "own home + pets allowed";
1 149 when adding ≥2 rooms, ≤20 000 kr/month, ≥40 m². Home types: apartment, terrace_house (radhus), house/villa,
cottage (stuga), corridor rooms. Contract dates: `startDate` (null = "Nu", available now), `endDate` (null = "Tillsvidare", open-ended).

## 2. Access
Search results and listing pages are public in a normal browser, no login, no cookie wall blocking content.
Scripted clients (the `findhome` HTTP scanner, the probe) receive **HTTP 429** with a challenge page: Qasa's bot
protection. Do not try to get around it (no spoofed user agents, no private API calls, no headless browsers);
use the user's own browser session. A Qasa account
(BankID verification) is needed only to contact landlords or sign — that is the user's job, never the agent's.
`.se` URLs redirect to `qasa.com` (an old `/find-home?...` link on qasa.se may 404: use the qasa.com URL below).

## 3. Search flow
Start page `https://qasa.com/se/sv/find-home`. Type an area in "Sök på stad eller område" and pick
**Stockholms län** → URL gets `searchAreas=Stockholms_län~~se`. "Filter" opens a dialog (Hyra, Storlek, Datum och
hyresperiod, Typ av boende, Möblering, Kategori, Tillgänglighet, Regler). Applying it rewrites the URL query.
Default sort is **Nyast** (newest first), which is what incremental scans want. Moving the map adds
`ne_lat/ne_lng/sw_lat/sw_lng` bounds to the URL: do not keep those in scan URLs.

**Browser scan (agent_browser):** open each URL below with `page=1..5` in the user's browser, wait for the
results, run [`extract.js`](extract.js) with the JavaScript tool (it only reads the loaded page and returns
`{page, totalCount, pagesCount, count, docs}`), save the result to `$FINDHOME_RUN_DIR/qasa_page<N>.json`, then
`scripts/findhome ingest listings -f $FINDHOME_RUN_DIR/qasa_page<N>.json --parser qasa --source agent_browser`.
Stop early when a page brings only known listings (the ingest line shows `unchanged`). About 5-6k tokens per page.

Scan URL (built from `site.yaml` and your hard filters; 59 cards per page, about 18 pages):
`https://qasa.com/se/sv/find-home?searchAreas=Stockholms_l%C3%A4n~~se&sharedHome=privateHome&maxMonthlyCost=13000&minSquareMeters=40&minRoomCount=1&page=1`.
The county without filters is 4 340 ads (74 pages, over the 20-page cap), so rent, size and rooms go in the URL
(`url_filter_policy: when_over_cap`); pets and dates never do.

## 4. Filters
| Canonical filter | Qasa URL parameter | Verified |
|---|---|---|
| `max_rent_sek` | `maxMonthlyCost` (monthly cost incl. tenant fee) | yes (count changed) |
| `min_size_m2` | `minSquareMeters` | yes |
| `min_rooms_rok` | `minRoomCount` (rum, kitchen not counted) | yes |
| `pets_allowed` | `rules=pets` ("Husdjur tillåtet") exists but is **never sent**: it hides every "ask" and unknown ad | local only |
| own home, not shared | `sharedHome=privateHome` ("Eget boende"), fixed | yes |
| `move_in_from` | `earliestMoveIn` exists in the site code, value format not verified | local only |
| `contract_types` | `contractTypes` exists, values not verified; `firstHand` is in the data | local only |
| areas | `searchAreas` fixed to Stockholms län; districts filtered locally | local only |

Other parameters seen in the site code: `maxRoomCount`, `maxSquareMeters`, `minRentalLength`, `householdSize`,
`furniture`, `homeTypes`, `wheelchairAccessible`, `order`/`orderBy`, `page`.

## 5. Listing page anatomy
**Result pages** are server-rendered and embed the whole result as Apollo SSR data in a
`<script>(window[Symbol.for("ApolloSSRDataTransport")] ??= []).push({...})</script>` block:
`rehydrate.<key>.data.homeIndexSearch.documents = {nodes, totalCount, pagesCount, hasNextPage}`, about 59 nodes
per page. Each `HomeDocument` has: `id`, `monthlyCost` (rent + `tenantBaseFee`), `rent`, `roomCount`,
`bedroomCount`, `squareMeters`, `petsAllowed`, `firstHand`, `shared`, `furnished`, `homeType`, `startDate`,
`endDate`, `description`, `location {route, streetNumber (often null), locality, point {lat, lon}}`,
`uploads [{type: home_picture | home_layout_picture, order, url}]`, `platform` (qasa, dotcom, blocket, homeq), `publishedAt`.
`sites/qasa/scanner.py` maps them to `ListingIn`; nothing is read from the visible HTML.
`uploads` holds the **whole gallery** (up to ~20 photos, plus floor plans): `extract.js` and the scanner keep every
`home_picture` as `photo_urls` and every `home_layout_picture` as `floorplan_urls`, in `order`, split by type before
a cap of 40 each; `attributes.photo_count` records how many photos the scan saw. Images are served from Qasa's S3
bucket (`qasa-static-prod`), which the app's gallery loads directly in the browser.

**Detail pages** `https://qasa.com/se/sv/home/<id>` carry, in Next.js flight data, the `Home` object with
`floor`, `buildingFloors`, `buildYear`, renovation years, additional costs and `traits` (balcony, french_balcony,
elevator, pets, washing_machine, dish_washer, bike_room, storage, parking ...). The scanner's `enrich` reads them
for new listings only (`fetch.details.max_per_run`). The page also shows the landlord's first name: not stored.
In the browser, `detail_extract.js` reads the flight-data chunks (from the original `<script>self.__next_f.push(…)`
tags: Next.js empties `self.__next_f` once the page has hydrated), cuts out the `Home` object and reads `status`
(`normal`, `archived`), `floor`, `buildingFloors`, `buildYear`, `bedroomCount`, `furnished`, `rent` +
`tenantBaseFee`, `duration` (`startOptimal`, `endOptimal`, `endUfn`, `possibilityOfExtension`), `traits`,
`landlord.professional`, `location` (a point: the map draws no area; the street number may be hidden),
`description` and `uploads`. An upload carries no caption or title: `{id, url, type, metadata {primary, order}}` on
the listing page, `{id, order, type, url}` in search results. Only `home_layout_picture` marks a floor plan (HomeQ
cross-posts, `platform: homeq`, use it); a private landlord's plan uploaded as an ordinary `home_picture` cannot be told from a photo in
the data, and the ad's text may say "Planritning saknas" (no plan). A page
without a `Home` object is a missing ad only with positive evidence (`"home":null`, or the title "Bostaden kunde inte
hittas"; the server still answers 200); a page whose state cannot be read is `unknown`. On the listing page,
furnishing is the trait `furniture` (`detail` `partially_furnished` …; no trait = unfurnished) and pets the trait
`pets` (`pets_allowed`); the search node has `furnished` and `petsAllowed` booleans instead.
The search node is kept whole: `extract.js` sends every field without `__typename` and nulls, `publishedAt` and
`publishedOrBumpedAt` stay apart (the bump date drives `FH_SINCE`), and fields the app does not map go to
`attributes.qasa`.

## 6. Pet wording
The per-listing `petsAllowed` flag (and the URL filter "Husdjur tillåtet", `rules=pets`, which the scan never sends) come from the landlord's house
rules; the trait `pets` appears on the detail page when allowed, and the page's house rules show `false` as
"Inga husdjur". Mapping: `petsAllowed: true` → site flag yes, `false` → site flag no (evidence "Qasa house rules");
a description that says the opposite makes the status `conflict`, which the pet check or you resolve.

## 7. Pagination and limits
`page=N`, about 59 listings per page, `pagesCount` in the data. Newest first, so 5 pages (≈300 listings) cover
several days of new ads. Max 5 result pages per run; open detail pages only for shortlisted listings (they add
floor, build year and traits such as balcony, elevator, pets). robots.txt disallows `find-home` URLs with filter parameters; the user chose to ignore it
(`respect_robots: false`) for this personal, low-volume use.

## 8. Known traps
- The same flat can come from Qasa and Blocket (`platform`), and landlords re-post ads (`lastBumpedAt`): the app's
  cross-site dedupe uses address + size + rent band, but Qasa often hides the street number, so near-identical
  flats on the same street can be merged or kept apart less reliably.
- `monthlyCost` includes the tenant service fee; `rent` alone is lower. The app uses `monthlyCost`.
- Short contracts are common (`endDate` a few months out): the contract score penalises them.
- Rooms in shared homes are excluded by `sharedHome=privateHome`; remove it to see them.
- Long descriptions are flight references (`"description":"$5b"` → chunk `5b:T<hex length>,<text>`): resolve them.
- The `garage` trait does not mean a garage is included: check "Övriga kostnader" ("Garage Ingår ej").

### Ad status ([`status_check.js`](status_check.js), gates C and E: 10 pages)
The server answers 200 for every state, so the page state decides: no `Home` object with `"home":null` or `og:title`
"Bostaden kunde inte hittas" → not found; `Home.status` `normal` → open, `archived` → removed (overlay "Denna bostad
är borttagen"), `rented_out` → let (not seen live yet). The robots meta is no signal (`noindex, nofollow` on an open
ad). After hydration `self.__next_f` is empty: read the `<script>self.__next_f.push(…)</script>` tags. Ads close
fast: 9 of the 10 best-scored passing ads had closed within 18 days of the scan that found them.

## 9. Probe history
- [probe/20261031T195307Z.md](probe/20261031T195307Z.md): `findhome site probe` from the Mac → HTTP 429.
- Browser exploration 2026-10-31: findings above. A scripted `findhome scan qasa` from the Mac also got no data
  (429), which moved the site to `agent_browser`.

## 10. Last verified
2026-10-31, browser session (Claude desktop): extract.js returned 59 listings from a loaded result page.
`sites/qasa/scanner.py` keeps an HTTP scanner for the day scripted access is allowed; it is not used now.
