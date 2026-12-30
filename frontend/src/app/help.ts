/**
 * Help registry: every explanation the UI shows (ⓘ buttons, "How is this calculated?").
 *
 * One entry per explained thing, keyed by a dotted id: `bubble.<bubble id>` for a bubble's corner ⓘ,
 * `panel.<name>` for a right panel, `score.<group>` for listing score groups, `zone.<index>` for zone indices.
 * Every new computed value in the UI gets an entry here. Texts describe the app as it is; keep them in step with
 * the code and config they name.
 */
export interface HelpEntry {
  title: string;
  /** 1-3 sentences, shown in the popover. */
  short: string;
  /** Plain-text formula, shown in mono. */
  formula?: string;
  /** Config files and keys behind the value, e.g. "config/zone.yaml → indices.services". */
  config?: string[];
  /** Longer explanation, shown in the dialog above the derivation. */
  long?: string;
  /** Guide page (repo-relative), named in the dialog. */
  guide?: string;
  /** Developer notes, shown in the dialog in mono: data sources and their precedence, tables and cache keys, where
   *  the value is stored and recomputed, edge cases. Terse on purpose. */
  engineer?: string[];
}

/** A calculation the backend can attach to a score: each row is one input mapped to 0..1 and weighted. */
export interface Derivation {
  label: string;
  rows: DerivationRow[];
  /** The result: 0..1, or 0..100 when `scale` is 100. Row scores are always 0..1. */
  total: number | null;
  scale?: 1 | 100;
  note?: string;
}
export interface DerivationRow { name: string; input: string; score: number | null; weight: number; /** detail of the row above: not added */ sub?: boolean; }

const PROFILE = 'config/profile.yaml → kinds.rent.preferences';

export const HELP: Record<string, HelpEntry> = {
  // ── Left-box bubbles ──────────────────────────────────────────────────────────────────
  'bubble.nav': { title: 'Pages', short: 'The app\'s pages and the light / dark switch.' },
  'bubble.candidate-filters': {
    title: 'Filters', short: 'One two-ended slider per value: the list keeps the homes inside every range. Hover a slider to see how the homes spread over its values; the bright part of each bar is inside the range, given the other filters. Homes without a value stay unless you untick "without a value". Filters, left-out chips (⊘) and sort are kept in this browser, also after a reload; ✕ Clear at the top clears the filters.',
    engineer: ['pages/candidate-filters.ts: FILTER_FIELDS, applyFilters(), histogram() (the bars of a field apply every other range), sortRows(); CandidateFiltersStore holds filters, sort and hide rejected.'],
  },
  'bubble.candidate-columns': {
    title: 'Columns', short: 'Choose the columns of the list and their order: drag a shown column (or use ↑ ↓), ✕ hides it, a chip adds one (building, contract and dates, ad status and data, each score part). Every change is saved at once in the app. Save the current columns as a named view to switch between them; Reset brings back the default layout.',
    engineer: ['pages/candidate-columns.ts: COLUMNS (label, sort), ColumnsStore (shown columns autosaved, named views) through GET/PUT /api/ui-settings/candidates.columns and candidates.views (table ui_settings, migration 020).'],
  },
  'bubble.map-layers': {
    title: 'Layers', short: 'Switch map layers on and off: listings, your points, transit lines and stations, services (POIs).',
    config: ['config/poi.yaml (service categories)', 'config/locations.yaml (your points)'],
  },
  'bubble.map-legend': { title: 'Legend', short: 'What the symbols and colours on the map mean.' },
  'bubble.conn-view': {
    title: 'View', short: 'What colours the zones: travel minutes to one of your points, the weighted mix of all points, or the transport index.',
    config: ['config/locations.yaml (points and trips)', 'config/time_model.yaml (time windows)'],
  },
  'bubble.conn-matrix': {
    title: 'Matrix', short: 'The connectivity matrix: transit minutes from every zone to each of your points per time window, computed with ResRobot and cached. Refresh fills what is missing.',
    config: ['config/providers.yaml → connectivity'],
  },
  'bubble.zone-zone': { title: 'Zone', short: 'The selected zone: walk or bike, and whether the touching zones are included in the heatmap.' },
  'bubble.zone-targets': {
    title: 'Heatmap targets', short: 'What the street heatmap measures the walk to: stops by mode and service categories. Streets are coloured by minutes to the nearest selected target.',
    config: ['config/zone.yaml → target_sets', 'config/zone.yaml → bins_min'],
  },
  'bubble.explore-colour': {
    title: 'Colour zones by', short: 'Colour every zone by one value: the zone indices, the amount of a service, travel minutes to your points, or listing statistics. Hover a zone for its value and rank; the legend shows the classes.',
    config: ['config/zone.yaml → indices, combined, density'],
  },
  'bubble.explore-filters': {
    title: 'Listing filters', short: 'Which listings the Listings views count: pipeline status, whether the ad is still seen on the site, passing or rejected by your hard filters, posting date, first-seen date, rent, size and rooms. A zone is coloured from the chosen number of listings.',
  },
  'bubble.explore-heat-settings': {
    title: 'Heatmap settings', short: 'How the zone heatmap looks: opacity, colour scale, classes (quantile = equal counts, equal intervals, percentile rank), number of steps, flat fill or 3D height by value, and for listings a point-density heatmap. Remembered in this browser.',
  },
  'explore.indices': {
    title: 'Zone indices', short: 'Transport, services and combined scores of each zone (0-100, absolute thresholds). Run `findhome zone indices --all` to compute every zone.',
    config: ['config/zone.yaml → indices', 'config/zone.yaml → combined'],
  },
  'explore.poi': {
    title: 'Services amount', short: 'How many of a service (POIs from OpenStreetMap) lie inside each zone. Per 1,000 homes (buildings weighted by floors) by default, so a large, empty zone does not look rich; per km² and the plain count are options.',
    config: ['config/poi.yaml (categories)', 'config/zone.yaml → density.per_homes', 'config/zone.yaml → target_sets'],
  },
  'explore.commute': {
    title: 'Commute', short: 'Transit minutes from each zone to one of your points, or the mean weighted by point (the Connectivity matrix; refresh it in Map → Connectivity).',
    config: ['config/locations.yaml', 'config/providers.yaml → connectivity'],
  },
  'explore.listings': {
    title: 'Listing statistics', short: 'From the listings that pass the Listing filters, placed in their zone: how many, per km², and the median rent, rent per m², size and rooms. Zones with fewer listings than the minimum are shown as no data.',
  },
  'bubble.area-tools': { title: 'Tools', short: 'Draw and edit the pieces of your search area. Reach selects the zones within a travel time of your points.', config: ['config/search_area.yaml'] },
  'bubble.area-pieces': { title: 'Area pieces', short: 'The pieces of your search area, each with a weight that scales the area score. A reach piece keeps its rule here: from which point, travel period, minutes.', config: ['config/search_area.yaml'] },
  'bubble.area-zones': { title: 'Zones', short: 'The zones (districts) of the region, grouped by municipality and district.' },

  // ── Listing ───────────────────────────────────────────────────────────────────────────
  'gallery': {
    title: 'Photos', short: 'The ad\'s photos and floor plans, shown from the listing site\'s own image links. They are stored when the site is scanned; a removed ad\'s images may stop loading.',
    long: 'Qasa is scanned in your browser (the site refuses scripted requests), and each scan stores every photo and floor plan of the search results. Listings scanned before the full-gallery fix kept only 6 photos; the next browser scan fills them in.',
    config: ['sites/qasa/extract.js', 'sites/qasa/scanner.py'],
  },

  'listing.feedback': {
    title: 'Feedback', short: 'What you think of this home: like, dislike or neutral, with any tags from both lists (a home you dislike can still be bright). The history digest counts each tag by its own list, so agents learn your likes and dislikes. The Guess line predicts your feedback from the homes you already judged: your feedback, or else the status (rejected = dislike; shortlisted, contacted, viewing, on hold, applied = like). It compares their score groups, rent, size, rooms, balcony, lift, furnishing and how far apart they are (the most alike count most), and takes the tags from your tagged feedback. Tags marked A are ticked from the listing\'s own facts by the rules in tags.yaml auto_tags (a balcony ticks Balcony, pets allowed ticks Pets allowed); change, add or remove rules there. While the home has no feedback the card is prefilled with the guess and the auto tags; nothing is stored until you press Save.',
    config: ['config/tags.yaml (tags, auto_tags)', 'backend/src/findhome/domain/feedback_guess.py (the guess)'],
  },
  'listing.duplicates': {
    title: 'Possible duplicates', short: 'Other listings that may be the same home. Ingest joins two ads only when street and number, floor, size and rent band match exactly, and Qasa (with the Blocket ads it carries) hides the house number, so the same flat on Samtrygg or HomeQ can become a second listing. "linked": one ad\'s text holds the other\'s link or id (a landlord\'s Samtrygg link in a Qasa ad), almost certainly the same home. "same facts": found on different sites, same street (same number when both give one), size within 1 m², rent within 3 %, the same rooms and floor when both are known, at most 300 m apart; check it, since a new building can have several identical flats. Nothing is merged: open the other listing to compare.',
    config: ['backend/src/findhome/domain/duplicates.py (the thresholds)'],
  },
  'listing.where': {
    title: 'Where', short: 'Where the home is in the analysed area: about half of the 263 zones in view, the home\'s zone filled orange, the pin on the address, your points (config/locations.yaml) in their category colour, everything outside the zones grey. A home outside every zone shows the pin only, in the grey.',
    config: ['config/geo.yaml → zones (findhome geo fetch zones)'],
  },
  'listing.commute': {
    title: 'Commute table', short: 'A manual check for a home you get close to: its own transit times to each of your points, per direction, day type and time window (median, 90th percentile and worst over the sampled departures). It is not part of the score: the minutes to your points count in Transport (reach), from the routes to your points or the free estimate, and the "max minutes to work" filter reads those same minutes. Computing it can cost hundreds of ResRobot calls, so Compute counts them first and asks.',
    config: ['config/locations.yaml (points, trips, windows)', 'config/time_model.yaml', 'config/providers.yaml'],
    engineer: ['pages/detail.ts computeCommute(): POST /api/commute/compute {dry: true}; calls > 0 → commuteAsk, Proceed sends {dry: false}; calls == 0 → computes at once. The result is stored in commute_results (shown here only); no score reads it.'],
  },

  // ── Right panels ──────────────────────────────────────────────────────────────────────
  'panel.Inspector': { title: 'Inspector', short: 'Details of what you clicked on the map. In Explore, a clicked house pins its card here (the same card as on hovering).' },
  'panel.Connectivity': { title: 'Connectivity', short: 'The selected zone\'s travel minutes to each of your points, per window, with the route status.' },
  'panel.Zone': { title: 'Zone', short: 'The selected zone\'s indices, walking access to stops and services, lines and nearby zones.' },
  'panel.Area': { title: 'Area', short: 'How the selected place scores against your search area.' },

  // ── Listing score ─────────────────────────────────────────────────────────────────────
  'score.total': {
    title: 'Score', short: 'Hard filters first: failing one rejects the listing. Then the weighted mean of the score groups, each 0..1. A group without the data it needs is left out and its weight does not count.',
    formula: 'score = Σ weightᵢ · groupᵢ / Σ weightᵢ   (groups with data only)',
    engineer: ['Orange dot next to a score: at least one group with breakdown[g].estimated (today: transport with Connectivity minutes). The value is final for ranking; computing the transit routes to your points makes it exact and re-scores the listing at once.'],
    config: [`${PROFILE} (weights, params)`, 'config/profile.yaml → kinds.rent.hard_filters'],
    guide: 'guide/architecture/config_and_locations.md',
  },
  'score.cost': {
    title: 'Cost', short: 'Monthly rent: 1.0 at or below the ideal rent, 0.0 at the maximum, linear in between.',
    formula: 'cost = clamp((max − rent) / (max − ideal))   ideal defaults to 0.75 × max',
    config: [`${PROFILE}.cost.params.ideal_rent_sek`, 'config/profile.yaml → hard_filters.max_rent_sek'],
  },
  'score.space': {
    title: 'Space', short: 'Living area: 1.0 at the ideal size or more, 0.0 at the minimum, linear in between.',
    formula: 'space = clamp((size − min) / (ideal − min))   min defaults to 0.6 × ideal',
    config: [`${PROFILE}.space.params.ideal_size_m2`, 'config/profile.yaml → hard_filters.min_size_m2'],
  },
  'score.cat_suitability': {
    title: 'Cat suitability', short: 'Pet status (yes, ask, unknown), plus small bonuses for a balcony and for a low floor or a lift.',
    config: [`${PROFILE}.cat_suitability.params`],
  },
  'score.building_comfort': {
    title: 'Building comfort', short: 'Starts at 0.7: minus 0.4 for a high floor without a lift, plus 0.2 for a balcony, plus 0.1 for a building from 2000 or later.',
    config: [`${PROFILE}.building_comfort.params.elevator_needed_from_floor`],
  },
  'score.contract_availability': {
    title: 'Contract', short: 'Starts at 0.6: plus a bonus for a first-hand contract, minus 0.4 when the contract is shorter than the minimum months.',
    config: [`${PROFILE}.contract_availability.params`],
  },
  'score.area': {
    title: 'Area', short: 'How well the home sits in your search area (Map → Area): 1.0 inside a piece of weight 1, falling off with distance outside.',
    config: ['config/search_area.yaml', `${PROFILE}.area`],
  },
  'score.transport': {
    title: 'Transport (home)', short: 'The home\'s transport score (0-100 → 0-1): access from the exact address blended with the minutes to your points. It holds the minutes to your points (there is no separate commute group). Orange dot: some minutes are Connectivity estimates.',
    formula: 'group = home transport / 100;  home transport = 0.4 · access + 0.6 · reach',
    config: [`${PROFILE}.transport (weight 4)`, 'config/zone.yaml → house.reach'],
    engineer: [
      'domain/scoring.py _transport(location): location from api/routers/scoring.py _location() → house_scores_for() (cached data only, no provider call).',
      'breakdown.transport.estimated = scores.estimated; breakdown.transport.detail = access, reach and one row per point.',
      'No house analysis (listing_location row with the current version) → None, left out of the mean; outside every zone → None with reason "outside the analysed zones".',
      'De-duplication in score_listing(): transport or services enabled → neighbourhood = None. There is no commute group: the minutes to your points count once, in transport (reach), and the hard filter max_commute_min_by_category reads the same reach minutes (rejected_by "max_commute_min_by_category.work (estimate)" when any of them is an estimate).',
      'access = payload.transport of listing_location (zone/house.py house_analysis → zone/indices.py indices() on Components: rail_access_min, bus_access_min, lines, frequency; coverage dropped, weights renormalised).',
      'reach (zone/house.py reach): per enabled point with trips, minutes from the first source that has them (never the Commute card: commute_results is a manual check outside the score): (1) house_trip: routing_cache resrobot-trip|<home ~100 m>|<point>|<day_type>|<slot.minutes>|<kind>, expires_at > now (Compute transit routes to your points); (2) stations: zh.estimates(): per trip window min over the zone\'s connectivity stations of station_walks[s] + centroid_commute.minutes (inputs_hash), window-weighted; (3) zone: zone_commute rows of the zone. (2) and (3) set estimated.',
      'point score sᵢ = clamp((bad_min − mᵢ) / (bad_min − good_min), 0, 1); reach = 100 · Σ wᵢ sᵢ / Σ wᵢ, wᵢ = locations.effective_weight(point); points without minutes are dropped; no minutes at all → transport = access.',
      'stored in listing_location.payload.scores (jsonb_set) by api/routers/house.py house_scores_for(): on GET /api/listings/{id}/location, after POST /transit (which = points | all) and on every POST /api/scores/recompute. GET /api/listings reads coalesce(payload.scores.transport, payload.transport) and payload.scores.estimated.',
      'house.reach is in zone/analysis.py NOT_HASHED: editing it needs a score recompute only, not a new house analysis.',
    ],
  },
  'score.services': {
    title: 'Services (home)', short: 'The home\'s services score (0-100 → 0-1) from its exact address: per service set the walk to the nearest one and how many are within a short walk, weighted by set.',
    formula: 'group = home services / 100;  home services = 100 · Σ wₛ · (proximityₛ · (1 − c) + choiceₛ · c) / Σ wₛ',
    config: [`${PROFILE}.services (weight 2)`, 'config/zone.yaml → indices.services', 'config/poi.yaml → <category>.weight'],
    engineer: [
      'domain/scoring.py _services(location): listing_location.payload.services (house_analysis → indices(), set weights = max poi.yaml weight per set). Never estimated (local walking network only).',
      'Outside every zone or no analysis → None, left out of the mean.',
    ],
  },
  'score.neighbourhood': {
    title: 'Neighbourhood', short: 'The home\'s own surroundings, from its exact address: services within walking distance, public transport nearby, and the services of its zone as context. Steps aside (n/a) while the transport or services group is on, so nothing counts twice.',
    config: [`${PROFILE}.neighbourhood`],
  },

  // ── House analysis (from the exact address) ──────────────────────────────────────────
  'house.home': {
    title: 'This home', short: 'Everything measured from the listing\'s exact address: walks along the streets to the nearest services and stops, how many are within a short walk, and the home\'s own transport, services and combined scores. No API calls.',
    config: ['config/zone.yaml → house', 'config/zone.yaml → indices'],
  },
  'house.zone': {
    title: 'Its zone', short: 'The same measures for a typical home of the listing\'s zone (home-weighted medians), with the zone\'s indices and their percentile among all zones: the reference to compare this home with.',
    config: ['config/zone.yaml → indices', 'config/zone.yaml → combined'],
  },
  'house.travel': {
    title: 'Travel to your points', short: 'How long it takes from this home to your points (config/locations.yaml). Shown first as a free estimate from the zone\'s connectivity stations; the exact itineraries replace it once computed (and load by themselves when cached). These are the minutes the score uses.',
    config: ['config/locations.yaml'],
  },
  'house.map': {
    title: 'On the map', short: 'Where the home is. The area the app analyses (its 263 zones) is outlined; everything outside it is grey. Inside: every nearby service and stop as the zone view\'s 3D pin (the nearest of each larger, with its glow), the walking path to the nearest and its minutes in green, yellow or red; chips hide a category. Click a service, or the walk to it, to compare the places of its kind under the map: exclude one, use another for this home, open it in Google Maps. A click elsewhere on the map closes the list. Your points are pinned; after computing the transit routes their itineraries are drawn along the real lines (hover one to bring it to the front), and "Home, your points and routes" zooms out to all of them. "Lines" shows every metro, train, tram, bus or ferry line of the saved network. "Full-screen zone view" opens the 3D zone view on this home.',
    config: ['config/zone.yaml → house (sets, cutoff_min)', 'config/zone.yaml → walk_colours', 'config/providers.yaml → map (style)',
      'data/geo/transit (findhome geo fetch transit)'],
  },
  'house.places': {
    title: 'Compare services', short: 'The groceries, pharmacies, gyms, parks and vets of OpenStreetMap within a 30 min walk of this home, nearest first; a dot marks the ones within 10 min. Exclude: the place stops counting for every home and the next nearest takes over (Restore undoes it). Use this one: this home\'s walk, score and transit route go to that place instead of the nearest; the count within 10 min does not change. The other homes near an excluded place are scored again in the background. Zone figures and heatmaps keep counting every place, excluded or not. Stops cannot be excluded.',
    config: ['config/zone.yaml → house.cutoff_min', 'config/zone.yaml → indices.services', 'config/poi.yaml → categories'],
    engineer: ['service_places.py: exclusions and choices live in the database (service_exclusions, service_choices), by OpenStreetMap id. If OpenStreetMap gives a place a new id it shows up again: the old entry is marked "no longer in the data".'],
  },
  'house.services': {
    title: 'Home services score', short: '0-100: everyday services around this home, from its exact address. Per service set, the walk to the nearest one and how many are within a short walk; the same formula as the zone\'s services index, so the two compare directly.',
    formula: 'setᵢ = proximity × (1 − c) + choice × c;  score = 100 · Σ wᵢ · setᵢ / Σ wᵢ',
    config: ['config/zone.yaml → indices.services', 'config/poi.yaml → <category>.weight', 'config/zone.yaml → house'],
  },
  'house.transport': {
    title: 'Home transport score', short: '0-100: public transport from this home. Access (walk to rail and a bus stop, lines and departures within a short walk) blended with reach: the transit minutes to your points, weighted 0.6. Minutes come from ResRobot trips from this home when cached, else from the Connectivity matrix; then the value is marked estimate (orange dot).',
    formula: 'transport = (1 − w) · access + w · reach;  reach = 100 · Σ pᵢ · clamp((bad − mᵢ) / (bad − good)) / Σ pᵢ   (w 0.6, good 20, bad 60)',
    config: ['config/zone.yaml → house.reach (weight, good_min, bad_min)', 'config/zone.yaml → indices.components, indices.access_min',
      'config/locations.yaml → points (weights, trips)'],
    engineer: [
      'access = payload.transport of listing_location (zone/house.py house_analysis → zone/indices.py indices() on Components: rail_access_min, bus_access_min, lines, frequency; coverage dropped, weights renormalised).',
      'reach (zone/house.py reach): per enabled point with trips, minutes from the first source that has them (never the Commute card: commute_results is a manual check outside the score): (1) house_trip: routing_cache resrobot-trip|<home ~100 m>|<point>|<day_type>|<slot.minutes>|<kind>, expires_at > now (Compute transit routes to your points); (2) stations: zh.estimates(): per trip window min over the zone\'s connectivity stations of station_walks[s] + centroid_commute.minutes (inputs_hash), window-weighted; (3) zone: zone_commute rows of the zone. (2) and (3) set estimated.',
      'point score sᵢ = clamp((bad_min − mᵢ) / (bad_min − good_min), 0, 1); reach = 100 · Σ wᵢ sᵢ / Σ wᵢ, wᵢ = locations.effective_weight(point); points without minutes are dropped; no minutes at all → transport = access.',
      'stored in listing_location.payload.scores (jsonb_set) by api/routers/house.py house_scores_for(): on GET /api/listings/{id}/location, after POST /transit (which = points | all) and on every POST /api/scores/recompute. GET /api/listings reads coalesce(payload.scores.transport, payload.transport) and payload.scores.estimated.',
      'house.reach is in zone/analysis.py NOT_HASHED: editing it needs a score recompute only, not a new house analysis.',
    ],
  },
  'house.combined': {
    title: 'Home combined score', short: 'The weighted mean of the home\'s transport (with reach) and services scores, with the same parts as the zone\'s combined score. Estimated when transport is.',
    formula: 'combined = Σ partₖ · scoreₖ / Σ partₖ   (parts with a value)',
    config: ['config/zone.yaml → combined.parts'],
    engineer: ['zone/house.py house_scores(): computed with the reach-blended transport, stored in payload.scores.combined; payload.combined (no reach) stays for the zone comparison.'],
  },
  'house.walk': {
    title: 'Walking times', short: 'Walks along the street network from the address to the nearest target of each set, or to the place you chose (stairs are slower), in minutes and metres. Colours: green, yellow, red by duration. "Within 10 min" counts how many are close enough to give a choice.',
    config: ['config/zone.yaml → walk_colours', 'config/zone.yaml → speeds_mps', 'config/zone.yaml → house.cutoff_min'],
  },
  'house.estimate': {
    title: 'Travel estimate', short: 'Free, no API call: the walk from this home to each connectivity station of its zone plus the stored transit minutes from that station to your point; the cheapest station wins per time window, then the window-weighted mean. Without station data, the zone\'s own value.',
    formula: 'estimate = Σ wₜ · minₛ (walk(home → s) + transit(s → point, t)) / Σ wₜ',
    config: ['config/locations.yaml (points, trips, windows)', 'config/zone.yaml → centroids'],
  },
  'house.transit': {
    title: 'Transit routes', short: 'Two buttons ask ResRobot (Trafiklab) for public-transport itineraries from this home: one to your points, one to the nearest grocery, pharmacy, gym, park and vet. Each uses API calls, counted before you click; results are cached (about 100 m around the home) and reused. ResRobot gives each ride as its stops: the map draws it along the saved line through those stops, and the walks along the streets. The services\' routes are drawn only with the switch on (it turns on when you compute them); a service too near for transit shows its walk. Hover a route, here or on the map, to bring it to the front. Click a route\'s row (or the route on the map) to unfold it: each ride with its stops, times and direction, and the other departures around the same time, which you can step through; on the last one the arrow turns amber and offers to search for later ones (one API call, asked first), which then stay with the route; the map draws the one you pick, and the one marked scored is the one the scores use.',
    config: ['config/providers.yaml → cache.routing_ttl_days', 'config/providers.yaml → routing.resrobot.walk_only_m',
      'config/zone.yaml → house.services_depart', 'data/geo/transit (findhome geo fetch transit)'],
  },

  'house.routes': {
    title: 'Routes on the map', short: 'Walking paths from the house to the nearest target of each set, drawn in the set\'s colour and labelled with the minutes (green, yellow, red); transit legs of the computed itineraries in their line colours along the real track, walking legs dotted along the streets (a walk the street network cannot route is left out rather than drawn straight). Hover a route to bring it to the front with a glow.',
    config: ['config/zone.yaml → walk_colours'],
  },

  // ── Zone indices ──────────────────────────────────────────────────────────────────────
  'zone.transport': {
    title: 'Transport index', short: '0-100: how well you move from a typical home of the zone by public transport. Walking access to rail and bus, coverage, lines and departures within a short walk. Each component maps a measured value linearly between two thresholds; the components are weighted. Per time window, then the window-weighted average.',
    formula: 'transport = 100 · Σ wₖ · clamp((valueₖ − zeroₖ) / (fullₖ − zeroₖ)) / Σ wₖ',
    config: ['config/zone.yaml → indices.components', 'config/zone.yaml → indices.windows', 'config/zone.yaml → indices.access_min'],
    guide: 'guide/architecture/config_and_locations.md',
  },
  'zone.services': {
    title: 'Services index', short: '0-100: everyday services within walking distance of a typical home of the zone, without transit. Per service set, proximity (the median walk to the nearest) and choice (how many are within a short walk); then the sets\' weighted mean.',
    formula: 'setᵢ = proximity × (1 − c) + choice × c,  proximity = clamp((20 − walk) / (20 − 5)),  choice = clamp(count / 3)\nservices = 100 · Σ wᵢ · setᵢ / Σ wᵢ   (wᵢ: highest poi.yaml weight of the set\'s categories)',
    long: 'Walks follow the street network from every home of the zone (buildings weighted by floors) and take the home-weighted median. A set with nothing within the cut-off scores 0 for proximity. The vet counts with a lower weight; gyms include SATS.',
    config: ['config/zone.yaml → indices.services (sets, zero, full, choice)', 'config/poi.yaml → <category>.weight', 'config/zone.yaml → target_sets'],
    guide: 'guide/architecture/config_and_locations.md',
  },
  'zone.combined': {
    title: 'Combined score', short: '0-100: the weighted mean of the zone\'s indices, today transport and services half each. More parts (price, noise...) can be added in config.',
    formula: 'combined = Σ wₚ · partₚ / Σ wₚ   (parts with a value only)',
    config: ['config/zone.yaml → combined.parts'],
  },
  'zone.percentile': {
    title: 'Percentile', short: 'The zone\'s rank among all zones with a value: p70 means better than 70 % of zones. The map colours zones by percentile for contrast; the index itself is absolute.',
  },
  // ── Chat page (contact messages to landlords) ─────────────────────────────────────────
  'chat.page': {
    title: 'Chat', short: 'Write to a landlord about one listing. Simple message presents you and says you are interested, with no questions (landlords pass over a first message full of them); Find what to ask lists what to notice and ask, on request; Questions turns the ticked ones into a short follow-up; Full message puts everything in one. The chat box tunes any of them. The app never sends anything: you copy the message and send it yourself, then press Mark as sent.',
    config: ['config/contact.yaml (your details, personal)', '.agents/skills/find-home/prompts/contact/ (templates)'],
    long: 'Each turn is one run of Claude Code (claude -p) with no tools: the app puts the whole context in the prompt. The first turn of a conversation creates a Claude session; every later turn resumes it, so the earlier turns come from the prompt cache and are not paid again in full. More in Help → How the chat works (/help/chat).',
    guide: 'guide/architecture/chat.md',
    engineer: ['backend: findhome/chat/ (context.py, sections.py, prompts.py, schemas.py, service.py, repo.py), api/routers/chat.py (/api/chat).',
      'frontend: pages/chat/ (chat.store.ts polls GET /api/chat/conversations/{id} every second while a turn runs).'],
  },
  'bubble.chat-listing': {
    title: 'Listing', short: 'The listing the chat is about: search by id (L-…) or address. Opening the chat from a listing page or with w in Candidates loads it and opens its newest conversation; nothing is written until you press a function.',
    engineer: ['Route /chat/:shortId (?conversation=<id> opens that one); pages/chat/chat.ts reads it.'],
  },
  'bubble.chat-functions': {
    title: 'Functions', short: 'What the chat can do for the loaded listing, one listing at a time, on request. Batch runs over many listings come later.',
    engineer: ['GET /api/chat/functions (chat/service.py FUNCTIONS): a new function is a registry entry, one template in prompts/contact/ and one result component.'],
  },
  'chat.fn.alerts': {
    title: 'Find what to ask', short: 'A checklist from everything the app knows about the listing: missing information, ambiguities, contradictions (the rent in the text against the rent field), red flags (no pets, a preference for companies, a very short let), and your usual questions the ad already answers.',
    config: ['.agents/skills/find-home/prompts/contact/alerts.md', '.agents/skills/find-home/prompts/contact/alerts.schema.json'],
    engineer: ['Stored in chat_alerts; running it again replaces the alerts (the old turn keeps its output in chat_turns.output).'],
  },
  'chat.fn.intro': {
    title: 'Simple message', short: 'A short first message: who you are, that you are interested (with one detail from the ad that fits you) and that you would gladly come and see it if the landlord is interested in you. It asks nothing, and your pets only when Controls → Pets says to mention them. Then type changes in the chat box: each one is a new version.',
    config: ['.agents/skills/find-home/prompts/contact/intro.md'],
    engineer: ['A version with kind intro in chat_message_versions.'],
  },
  'chat.fn.questions': {
    title: 'Questions', short: 'A short follow-up that asks only the alerts you ticked (run Find what to ask first) and your usual questions, without presenting you again. Paste the landlord\'s reply in the chat box first: the message answers it and leaves out what it already answered. Pet questions are left out while Controls → Pets is off.',
    config: ['.agents/skills/find-home/prompts/contact/questions.md'],
    engineer: ['A version with kind questions; the ticked alerts are read from chat_alerts when the turn starts.'],
  },
  'chat.fn.message': {
    title: 'Full message', short: 'A first message with everything: your presentation, the alerts you ticked and your usual questions (and your pets, when Controls → Pets says so), in the language, tone and length of the controls. Then type changes in the chat box ("shorter", "don\'t ask about parking"): each one is a new version.',
    config: ['.agents/skills/find-home/prompts/contact/message.md', '.agents/skills/find-home/prompts/contact/refine.md'],
    engineer: ['Versions in chat_message_versions (only grow).'],
  },
  'bubble.chat-conversations': {
    title: 'Conversations', short: 'Every chat about this listing, newest first. New chat starts again with a new Claude session (the earlier turns are not sent).',
    engineer: ['chat_conversations (one session_id each), chat_turns, chat_alerts, chat_message_versions (migration 026_chat.sql).'],
  },
  'chat.alerts': {
    title: 'Alerts', short: 'Ticked alerts become the questions of Questions → (a short follow-up) or of the Full message; they are saved with the conversation. Missing, ambiguous and contradiction alerts start ticked; red flags and answered ones do not. ✎ edits the question: your wording is used. Settled facts (pets allowed, a fixed end date, utilities the ad says are included) are never asked again.',
    engineer: ['PATCH /api/chat/alerts/{id} {selected, question_edit}; settled facts: chat/context.py settled_facts().'],
  },
  'chat.message': {
    title: 'Message', short: 'The newest version, with its kind (simple, questions or full); ◂ ▸ steps through the versions, with the words each one added and removed. [Placeholders] are facts the model did not have: fill them, or add them to your details. Copy, Open on <site> (the ad in a new tab, open ads first), send it yourself, then Mark as sent: the listing\'s status becomes contacted.',
    engineer: ['POST /api/chat/conversations/{id}/sent → chat_conversations.sent_at, sent_version; status event "message v<n> sent (chat)".'],
  },
  'chat.thread': {
    title: 'Turns', short: 'Every turn of the conversation in order: what you asked, with the settings that changed, then what came back. Each turn shows its cost and links to its agent run; "cache lost" means the model changed, so that turn read the conversation again at full price.',
    engineer: ['A turn is an agent run of kind chat (Runs → filter chat); runs/<id>/prompt.md holds its prompt, runs/<id>/log.jsonl its output.'],
  },
  'chat.panel': {
    title: 'Controls and resources', short: 'The settings of the next turn, and what a prompt is made of: your details (from contact.yaml), your usual questions with the reason each is kept or skipped, the listing as the model sees it, and the template files.',
    config: ['config/contact.yaml'],
  },
  'chat.controls': {
    title: 'Controls', short: 'Language (the ad\'s by default), a copy in another language, tone (a preset plus your words), length (words, within the site\'s character limit), pets (mentioned or left out), the simple message\'s aim (standard or best tenant) and model. They start from your defaults and are remembered per conversation in this browser; each turn also stores the settings it used.',
    config: ['config/contact.yaml → defaults (languages, tones, lengths, model, mention_pets, pitch)'],
    engineer: ['localStorage fh.chat.controls.<conversation id>; chat_turns.controls (the source of truth per turn).'],
  },
  'chat.pets': {
    title: 'Pets', short: 'Left out: the message does not mention your pets or any animal, and the pet questions and pet alerts are not asked, so a landlord who could choose a tenant without animals does not pass over you before you start. Mentioned: the message presents them and asks whether they are OK when the listing does not settle it. Raise them later with a change in the chat box, or pick Mentioned.',
    config: ['config/contact.yaml → defaults.mention_pets (false when not set)'],
    engineer: ['controls.mention_pets; chat/prompts.py task_slots() drops pet questions and pet alerts; the pets setting line in intro.md, questions.md, message.md.'],
  },
  'chat.pitch': {
    title: 'Simple message', short: 'Standard: who you are and that you are interested. Best tenant: the message has one aim, that the landlord sees the tenant they want: your facts, plainly and without sales talk, one good thing about the home, and that it is well placed for your work (said for every home, whatever the real commute, so check it before sending). The home\'s drawbacks, your requirements, your budget and where you live now are left out. Pick one, then press Simple message; on a message already written, a change in the chat box applies it.',
    config: ['config/contact.yaml → defaults.pitch (false when not set)', '.agents/skills/find-home/prompts/contact/intro.md'],
    engineer: ['controls.pitch; the PITCH text in chat/service.py fills the pitch line of intro.md.'],
  },
  'chat.model': {
    title: 'Model', short: 'The model of the next turn: haiku (cheapest), sonnet, opus. Default per function from your details. Changing it in a conversation loses the prompt cache for that turn: the new model reads the conversation again at full price once.',
    config: ['config/contact.yaml → defaults.model'],
  },
  'chat.session': {
    title: 'Session and cost', short: 'One Claude session per conversation. Turn 1 sends the listing and your details; later turns resume the session and send only the change, so they read the rest from the prompt cache (it lasts about an hour). Each turn costs what its run reports; the conversation adds them up. There is no cost cap.',
    engineer: ['chat_conversations.session_id; launcher.start_turn(): --session-id on the first turn, --resume after; one combined --json-schema on every turn so the cache prefix never changes; runs in runs/chat/ (a fixed folder: --resume finds a session by its folder).'],
  },
  'chat.resources': {
    title: 'Your details', short: 'The sections of config/contact.yaml the prompt uses. Editing a card and saving it writes contact.yaml, for every listing; an edit that would make the file invalid is refused. A change for one listing only is asked in the chat box.',
    config: ['config/contact.yaml (personal, gitignored; example: config/contact.example.yaml)'],
    engineer: ['PUT /api/chat/listings/{id}/contact/{path} → the edited file checked, then the config writer (comments kept, hot reload).'],
  },
  'chat.questions': {
    title: 'Usual questions', short: 'Your questions from contact.yaml and what happens to each for this listing: always asked; skipped when the listing already settles it (the pet question when pets are allowed) or while Controls → Pets leaves the pets out; or asked unless the ad answers it (Find what to ask marks those answered or missing).',
    config: ['config/contact.yaml → usual_questions (when: always | not_stated | pets_not_confirmed)'],
  },
  'chat.context': {
    title: 'Listing context', short: 'The listing as the model sees it: facts, settled facts, the full description, the attributes, the pet status, the ad status per site, the known issues and the site. Read-only here: change the listing on its own page.',
    engineer: ['chat/context.py build_pack() and render_pack(): fixed section order, so the same listing gives the same prompt prefix.'],
  },
  'chat.prompts': {
    title: 'Prompts', short: 'The template files every turn uses, in the find-home skill (shared, reviewed in git, no personal data). Open prompt shows the exact text a turn sent: the first turn carries the listing and your details, later turns only the change unless one of them changed.',
    config: ['.agents/skills/find-home/prompts/contact/ (system.md, alerts.md, intro.md, questions.md, message.md, refine.md, *.schema.json)'],
    engineer: ['chat/prompts.py render(): FULL when the session has not seen the pack or the sections (hashes in chat_turns.seen), else DELTA; chat_turns.prompt holds the text.'],
  },
};

/** Look up an entry; unknown ids return null (fh-info then renders nothing). */
export function help(id: string | null | undefined): HelpEntry | null {
  return (id && HELP[id]) || null;
}
