// Shapes returned by the find_home API (backend/src/findhome/api). Numeric DB columns arrive as numbers.
import { Derivation, DerivationRow } from './help';
export type PetStatus = 'yes' | 'no' | 'ask' | 'unknown' | 'conflict';
/** Who set the pet status: you, the agent's check, the site's own field, or the wording rules. */
export type PetSource = 'user' | 'agent' | 'site' | 'keywords';

/** A match of the search over every listing (GET /api/listings/search): enough for a suggestion. */
export interface ListingHit {
  short_id: string; title: string | null; address_raw: string | null; area: string | null; rent_sek: number | null; rooms_rok: number | null;
  size_m2: number | null; status: string; score: number | null; rejected_by: string[] | null; ad_open: boolean; photo: string | null;
}
export interface Listing {
  id: string;
  short_id: string;
  listing_kind: 'rent' | 'buy';
  title?: string | null;
  canonical_url?: string | null;
  address_raw?: string | null;
  area?: string | null;
  lat?: number | null;
  lon?: number | null;
  size_m2?: number | null;
  rooms_rok?: number | null;
  has_sovalkov?: boolean | null;
  floor?: number | null;
  has_elevator?: boolean | null;
  has_balcony?: boolean | null;
  furnished?: boolean | null;
  build_year?: number | null;
  /** pre_war, post_war, modern or new_build from build_year (computed by the API, domain/building.py) */
  building_age?: string | null;
  rent_sek?: number | null;
  deposit_sek?: number | null;
  contract_type?: string | null;
  contract_start?: string | null;
  contract_end?: string | null;
  pet_status: PetStatus;
  pet_evidence?: string | null;
  pet_source?: PetSource | null;
  pet_checked_at?: string | null;
  /** The site that first published the home (e.g. homeq for a HomeQ home found on Qasa). */
  origin_site?: string | null;
  /** Sites the home was found on (listing_sources). */
  found_on?: string[] | null;
  /** False when none of its sources is open any more (applications closed, let, removed, not found). */
  ad_open?: boolean;
  /** The ad status on each site it was found on. */
  ad_sources?: { site: string; status: AdStatus; checked_at?: string | null;
                  /** The rule of the last check ("listed by a scan", "Home.status", "410 + badge" …) and its method. */
                  rule?: string | null; check?: string | null;
                  /** When a scan first and last listed it on that site. */
                  first_seen?: string | null; last_seen?: string | null }[] | null;
  /** Codes of what the listing is missing (backend domain/issues.py; computed per request). */
  issue_codes?: string[];
  /** The latest confirmation (scan or status check) of an open or unchecked source. */
  ad_checked_at?: string | null;
  /** Still open, but not confirmed for agent.yaml ad_status.stale_after_days days: the ad may have closed. */
  ad_stale?: boolean;
  available_from?: string | null;
  /** You can move in now: the ad says "Nu" or its start date has passed (backend domain/move_in.py; computed per request). */
  move_in_now?: boolean;
  description_excerpt?: string | null;
  photo_urls: string[];
  floorplan_urls: string[];
  attributes?: Record<string, unknown> | null;
  /** Your latest feedback (lists: the Feedback column), or null. */
  feedback_last?: Feedback | null;
  /** Lists: the guess of your feedback when you gave none (backend domain/feedback_guess.py); null below 3 judged homes. */
  feedback_guess?: FeedbackGuess | null;
  /** Lists, without feedback: the tags the home's facts tick (tags.yaml auto_tags). */
  feedback_auto_tags?: string[];
  status: string;
  first_seen_at: string;
  last_changed_at: string;
  score?: number | null;
  rejected_by?: string[] | null;
  breakdown?: Record<string, ScorePart> | null;
  score_stale?: boolean;
  /** The zone the coordinates fall in (null outside every zone or without coordinates). */
  zone_id?: string | null;
  zone_name?: string | null;
  /** The home's transport and services scores (0-100) from its exact address; null until measured or outside the zones. */
  house_transport?: number | null;
  house_services?: number | null;
  /** The transport score uses estimated minutes to some of your points (Connectivity matrix, not a ResRobot trip). */
  house_estimated?: boolean;
}

export interface ScorePart { score: number | null; weight: number; why: string; estimated?: boolean; detail?: Derivation; }

export interface CommuteRow {
  point_id: string;
  direction: 'to_point' | 'from_point';
  day_type: string;
  window_label: string;
  window_weight: number;
  mode: string;
  provider: string;
  median_min: number | null;
  p90_min: number | null;
  worst_min: number | null;
  spread_min: number | null;
  samples: { slot: string; minutes: number | null; depart?: string | null; arrive?: string | null; estimate?: boolean }[];
}

export interface Feedback { id?: string; polarity: 'like' | 'dislike' | 'neutral'; tags: string[]; note?: string | null; actor: string; at: string; }
export interface Evaluation { summary: string; pros: string[]; cons: string[]; questions_for_landlord: string[]; extracted: Record<string, unknown>; at: string; }
export type AdStatus = 'open' | 'applications_closed' | 'rented' | 'removed' | 'not_found' | 'unknown';
export interface Source {
  site_slug: string; external_id: string; url?: string | null; source_method: string; first_seen_at: string; last_seen_at: string;
  scan_run_id?: string | null; first_scan_run_id?: string | null;
  ad_status?: AdStatus; status_checked_at?: string | null; status_evidence?: Record<string, unknown> | null;
}
/** A change of an ad's status on one site (scan, status job or you). */
export interface AdStatusEvent { at: string; from_status?: AdStatus | null; to_status: AdStatus; actor: string; evidence?: Record<string, unknown> | null; site_slug: string; }
export interface StatusEvent { from_status?: string | null; to_status: string; actor: string; note?: string | null; at: string; }
/** Another listing that may be the same home (backend domain/duplicates.py): never merged, only shown. */
export interface SuspectedDuplicate {
  short_id: string; title: string; status: string; origin_site: string | null; closed: boolean; sites: string[];
  rent_sek: number | null; size_m2: number | null; available_from: string | null;
  /** link: one ad's text links to the other; fields: different sites, same street, size, rent (and floor, rooms). */
  signal: 'link' | 'fields'; reasons: string[]; distance_m: number | null;
}

export interface ListingDetail {
  listing: Listing;
  score: { total: number | null; rejected_by: string[]; breakdown: Record<string, ScorePart> } | null;
  score_stale: boolean;
  commute: CommuteRow[];
  feedback: Feedback[];
  evaluations: Evaluation[];
  sources: Source[];
  events: StatusEvent[];
  ad_status_events?: AdStatusEvent[];
  /** What the listing is missing, with the class and a hint (backend domain/issues.py). */
  issues?: { code: string; label: string; cls: 'not_in_source' | 'check_extraction' | 'attention'; hint: string; detail?: string }[];
  suspected_duplicates?: SuspectedDuplicate[];
  /** Your likely feedback, from the homes you judged (backend domain/feedback_guess.py); null below 3 of them. */
  feedback_guess?: FeedbackGuess | null;
  /** Tags ticked from the listing's facts by tags.yaml auto_tags (balcony from has_balcony, …). */
  feedback_auto_tags?: string[];
  /** What the listing's facts decide per tag: true ticked, false ruled out (tags.yaml auto_tags). */
  feedback_decided?: Record<string, boolean>;
}
export interface FeedbackGuess {
  polarity: 'like' | 'dislike'; p_like: number; n: number; weight: number;
  tags: { key: string; p: number }[]; neighbours: { short_id: string; label: 'like' | 'dislike'; similarity: number }[];
  /** The listing page only: the chance of every open tag among the similar homes you tagged (orders the chips). */
  tag_p?: Record<string, number>;
}

export type SiteStatus = 'unverified' | 'active' | 'broken' | 'disabled';
export interface ScanMethodState { enabled: boolean; reason: string | null; }
export interface Site {
  slug: string; name: string; url: string; kinds: string[]; status: SiteStatus | string;
  /** scanned: the app or the agent scans it · origin: its homes arrive through an aggregator (platforms of another site). */
  role: 'scanned' | 'origin' | string;
  method?: string | null; auth?: string | null; notes?: string;
  brand?: { logo?: string | null; colour?: string | null; favicon?: string | null } | null;
  logo_url?: string | null;
  risk_note?: string | null;
  last_verified?: string | null;
  scan?: { script: ScanMethodState; browser: ScanMethodState & { default_pages: number; max_pages: number } } | null;
  /** Platform value on this aggregator → origin site slug. */
  platforms?: Record<string, string>;
  known_listings?: number; origin_listings?: number;
  last_scan_at?: string | null; last_error?: string | null;
  last_counts?: ScanCounts | null; last_scan_status?: string | null; last_scan_id?: string | null;
  /** The site has an update pipeline (active and scanned), and its latest run. */
  update?: boolean; last_pipeline?: PipelineRun | null;
}

export interface ScanCounts {
  seen?: number; new?: number; changed?: number; unchanged?: number; dup_cross_site?: number; filtered?: number; pages?: number;
  errors?: string[]; [k: string]: unknown;
}

export type Launcher = 'cli' | 'vscode';
export type AgentRunStatus = 'waiting' | 'running' | 'ok' | 'error' | 'timeout' | 'cancelled' | 'expired' | 'ended_no_handover';
export interface AgentRunResult {
  subtype?: string; is_error?: boolean; num_turns?: number; total_cost_usd?: number;
  permission_denials?: { tool_name?: string; tool_input?: unknown; [k: string]: unknown }[]; [k: string]: unknown;
}
export interface AgentRun {
  /** The agent's own verdict when it closed the run (findhome run close --outcome). */
  outcome?: 'ok' | 'partial' | 'failed' | null;
  id: string; profile: string; command: string; run_dir: string; started_by: string; started_at: string; finished_at?: string | null;
  status: AgentRunStatus | string; exit_code?: number | null; log_path?: string | null; summary?: string | null;
  launcher?: 'cli' | 'vscode' | 'manual' | 'desktop' | string | null;
  kind?: 'scan' | 'job' | 'onboarding' | 'evaluate' | 'other' | string | null;
  site_slug?: string | null; params?: Record<string, unknown> | null; session_id?: string | null; transcript_path?: string | null;
  cost_usd?: number | null; num_turns?: number | null; result?: AgentRunResult | null; duration_s?: number | null;
  scan_runs?: ScanRun[]; job_runs?: JobRun[];
  /** The agent's process as the watchdog last saw it (claude agents --json): gone means no live session. */
  liveness?: 'alive_busy' | 'alive_idle' | 'gone' | 'unknown' | null; pid?: number | null; session_name?: string | null;
  last_seen_at?: string | null; late_files?: number | null;
  /** Tokens per model (input, output, cache_read, cache_write_5m, cache_write_1h); live while running, exact at the end. */
  usage?: Record<string, Record<string, number>> | null;
  /** The cost is estimated from the price table (the run ended without a result event). */
  cost_estimated?: boolean | null;
  /** Browser scans: per result page, and the coverage against the site's counter (GET /api/agent-runs/{id}). */
  scan_report?: { sites: ScanReportSite[] } | null;
}
export interface ScanReportPage {
  page: number | string; cards?: number; new?: number; updated?: number; duplicates?: number; total?: number;
  last_page?: boolean; usage?: { tokens?: Record<string, Record<string, number>>; cost_estimate?: number } | null;
}
export interface ScanReportSite {
  site: string; pages: ScanReportPage[]; cards: number; total: number | null; coverage: number | null; new: number;
  duplicates: number; line: string; warning: string | null;
}
/** What Cancel did: stopped the agent and its children, found nothing running, or the run had already ended. */
export interface CancelResult { cancelled: boolean; status: 'stopped' | 'not_running' | 'already_finished'; killed: number; note?: string | null; }
export interface ScanRun {
  id: string; site_slug: string; method: string; trigger: string; dry_run?: boolean; started_at: string; finished_at?: string | null;
  status: string; counts: ScanCounts; error?: string | null; agent_run_id?: string | null; batch_id?: string | null;
  pages?: number | null; params?: Record<string, unknown> | null; duration_s?: number | null;
}
export interface ScanRunListing { short_id: string; title?: string | null; area?: string | null; origin_site?: string | null; pet_status: PetStatus; first_seen_at: string; found_here: boolean; }
export interface ScanRunDetail extends ScanRun { listings: ScanRunListing[]; }
export interface RunsTimeline { agent_runs: AgentRun[]; scan_runs: ScanRun[]; pipelines?: PipelineRun[]; }

// ── Update pipelines (one per site: scan → details → pets → status → analysis → routes → score) ─────────────
export type PipelineStepKey = 'scan' | 'details' | 'pets' | 'status' | 'analysis' | 'routes' | 'score';
export const PIPELINE_STEPS: PipelineStepKey[] = ['scan', 'details', 'pets', 'status', 'analysis', 'routes', 'score'];
/** A step's settings (site.yaml pipeline, over agent.yaml pipeline.defaults). */
export interface PipelineStepSettings {
  /** Set when the step is not part of this site's pipeline: why (it is never run, never saved). */
  na?: string;
  on?: boolean; method?: string; model?: string; pages?: number; n?: number; refresh_days?: number; min_score?: number; }
export type PipelineStepState = 'waiting' | 'off' | 'running' | 'done' | 'skipped' | 'failed' | 'cancelled' | 'not_run';
/** What a step of a pipeline run did. */
export interface PipelineStepRun {
  state: PipelineStepState; started_at?: string; finished_at?: string; counts?: Record<string, number>; note?: string; reason?: string;
  agent_run?: string; job_run?: string; scan_run?: string; cost_usd?: number; agent_status?: string; summary?: string;
}
export interface PipelineRun {
  id: string; site_slug: string; status: 'running' | 'ok' | 'partial' | 'failed' | 'cancelled'; trigger?: string; reason?: string | null;
  steps: Partial<Record<PipelineStepKey, PipelineStepRun>>; settings?: Partial<Record<PipelineStepKey, PipelineStepSettings>>;
  started_at: string; finished_at?: string | null; duration_s?: number | null;
}
/** POST /api/update-all: every active site's pipeline under one update id; sites already updating are skipped. */
export interface UpdateAll { update_id: string; pipelines: PipelineRun[]; skipped: { site: string; reason: string }[]; }
/** GET /api/sites/{slug}/pipeline: what the pipeline page edits. */
export interface SitePipeline {
  site: string; name: string; order: PipelineStepKey[];
  steps: Record<PipelineStepKey, PipelineStepSettings>; own: Partial<Record<PipelineStepKey, PipelineStepSettings>>;
  defaults: Record<PipelineStepKey, PipelineStepSettings>; methods: { scan: string[]; details: string[]; status: string[] };
  costs: Record<PipelineStepKey, string>; pages_max: number; last: PipelineRun | null;
}

export interface ProfileParam { type: string; required?: boolean; min?: number; max?: number; default?: unknown; site_needs?: string; from_site?: string; choices?: string[]; label?: string; }
export interface AgentProfile {
  name: string; label?: string | null; kind?: string | null; command: string; prompt_file: string | null;
  params?: Record<string, ProfileParam>; launchers?: Launcher[]; timeout_min: number;
}
/** POST /api/agent-runs: cli → running; vscode → waiting with the prefilled prompt and the vscode:// link to open. */
export interface AgentStart {
  id: string; run_dir?: string; profile: string; launcher: Launcher; params?: Record<string, unknown>; status: string;
  session_id?: string | null; prompt?: string; open_url?: string;
}

export interface JobSubset {
  sites?: string[]; origin_sites?: string[]; pet_status?: string[]; pet_source?: string[]; new_since?: string | null;
  passes_hard_filters?: boolean; order?: 'score_desc' | 'newest' | 'oldest'; short_ids?: string[];
  exclude_checked_within_days?: number | null; status?: string[];
  /** Listings with a source in one of these ad statuses (status jobs). */
  ad_status_in?: AdStatus[];
  /** Listings with a source the site's last completed scan did not list. */
  not_seen_since_last_scan?: boolean;
  /** Scoring at or above (routes_exact; unset: the routes threshold of agent.yaml). */
  min_score?: number | null;
  /** Some of the minutes to your points are still estimates. */
  reach_estimated?: boolean;
  /** A stored description to read (pet_text). */
  has_description?: boolean;
}
export interface JobSettings { subset: JobSubset; n: number; launcher?: Launcher; /** Agent jobs: model alias (haiku | sonnet | opus); the profile's default when unset. */ model?: string; }
export interface JobRunBrief { id: string; status: string; counts: Record<string, number>; started_at: string; finished_at?: string | null; agent_run_id?: string | null; }
export interface Job {
  key: string; type: string; label: string; settings: JobSettings; enabled: boolean; runs?: number; recent_errors?: number;
  last_run?: JobRunBrief | null; running?: number; kind: 'inapp' | 'agent'; description: string; max_n: number; profile?: string | null;
}
export interface JobRun {
  id: string; job_key: string; status: string; settings?: JobSettings; agent_run_id?: string | null; counts: Record<string, number>;
  error?: string | null; started_at: string; finished_at?: string | null; agent_status?: string | null; launcher?: string | null;
  cost_usd?: number | null; num_turns?: number | null; duration_s?: number | null; summary?: string | null;
}
export interface PetState { pet_status: PetStatus; pet_source?: PetSource | null; pet_evidence?: string | null; }
export interface JobItem {
  id: number; short_id: string; title?: string | null; area?: string | null; origin_site?: string | null; state: string;
  /** Pet jobs: the pet state; details jobs: the fields the item changed (column or attributes.<key>). */
  before?: (PetState & Record<string, unknown>) | null; after?: (PetState & Record<string, unknown>) | null;
  evidence?: string | null; page_url?: string | null;
  outcome?: 'changed' | 'unchanged' | 'conflict' | 'skipped' | 'error' | 'gone' | 'unread' | 'translated' | null;
  note?: string | null;
  current_pet?: PetStatus | null; current_source?: PetSource | null;
}
export interface JobRunDetail extends JobRun { items: JobItem[]; }
export interface JobPreview {
  count: number; n: number;
  /** routes_exact: the ResRobot calls this run's first n homes would spend (cached trips are free). */
  calls?: number;
  items: { short_id: string; title?: string | null; area?: string | null; origin_site?: string | null; pet_status: PetStatus; pet_source?: PetSource | null; score?: number | null }[];
}
/** POST /api/jobs/{key}/run: in-app jobs finish at once; agent jobs also start an agent run (vscode → open_url). */
export interface JobRunStart { run: JobRun; agent?: AgentStart; note?: string; }

export interface ConfigStatus { files: string[]; config_hash: string | null; errors: string[]; sites: string[]; }
export interface ConfigFile<T = any> { name: string; data: T; text: string; }

export interface TagsConfig {
  statuses: { default: string[]; by_kind?: Record<string, string[]> };
  terminal_statuses?: string[];
  tags: { positive: Record<string, { label: string }>; negative: Record<string, { label: string }> };
}

export interface Window { type: 'arrive_by' | 'depart_at'; from: string; to: string; weight?: number; step_min?: number; label?: string; }
export interface Trip { direction: 'to_point' | 'from_point' | 'both'; day_types: string[]; windows?: Window[]; use_default_grid?: boolean; modes?: string[]; }
export interface Point { id: string; category: string; label: string; address?: string; coords?: [number, number]; weight?: number; notes?: string; modes: string[]; trips: Trip[]; enabled?: boolean; }
export interface Category { label: string; default_weight: number; color?: string; icon?: string; }
export interface LocationsConfig { categories: Record<string, Category>; points: Point[]; }

export interface Health { status: string; db: boolean; db_error?: string | null; config_hash: string | null; config_errors: string[]; version: string; }
export interface AddressSuggestion { label: string; lat: number; lon: number; source: string; }

export interface AreaPiece {
  id: string; kind: 'zones' | 'shape' | 'eraser'; label?: string; weight?: number;
  source?: 'zones' | 'reach' | 'brush' | 'circle' | 'lasso' | 'polygon'; zones?: string[]; geometry?: any; visible?: boolean;
  reach?: AreaReach;
}
/** A reach piece's rule: zones within max_min minutes from a point (or 'weighted') in one travel period (absent: all). */
export interface AreaReach { from: string; max_min: number; window?: string; exclude_estimates?: boolean; }
export interface TravelPeriod { key: string; label: string; points: string[]; }
export interface ConnectivityMinutes {
  window: string | null; points: ConnectivityMatrix['points']; periods: TravelPeriod[]; zones: Record<string, ZoneMinutes>; zones_real: Record<string, ZoneMinutes>;
}
export interface AreaState {
  config_hash: string; buffer_m: number; pieces: AreaPiece[]; defined: boolean; outline: any | null;
  missing_zones: string[]; area_km2: number; listings: { inside: number; near: number; outside: number; unknown: number };
}
export interface AreaResult {
  inside: boolean | null; distance_m: number | null; depth_m?: number | null; score: number | null; best_piece: string | null;
  contributions: { piece: string; label: string; weight: number; distance_m: number; value: number }[];
  zone: { id: string; name: string; district: string; kommun: string } | null;
}

export interface GeoFeature { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] } | null; properties: Record<string, any>; }
export interface GeoCollection { type: 'FeatureCollection'; features: GeoFeature[]; }

export interface PoiCategory { key: string; label: string; icon: string | null; color: string | null; max_walk_min: number | null; fetched: boolean; }
export interface PoiHit {
  id: string; name: string; brand?: string | null; lat: number; lon: number; straight_m: number;
  minutes: number; distance_m: number | null; est: boolean;
}
export interface ProbeLeg {
  mode: string; line?: string | null; name?: string | null; direction?: string | null; minutes: number | null; distance_m?: number | null;
  color?: string | null;
  from: { name: string; lat: number; lon: number; time: string | null }; to: { name: string; lat: number; lon: number; time: string | null };
  path: [number, number][];
  /** Transit: drawn along the saved line; walk: along the streets. False: only the stops (or the two ends) are known. */
  on_track?: boolean; on_street?: boolean;
}
/** One departure of a trip: ResRobot answers several around the slot's time. */
export interface TripOption { minutes: number | null; depart?: string | null; arrive?: string | null; transfers?: number | null; legs: ProbeLeg[]; }
export interface ProbeTrip {
  point_id: string; label: string; category: string; direction: 'to_point' | 'from_point'; day_type: string; slot: string; kind: string;
  minutes: number | null; depart?: string | null; arrive?: string | null; transfers?: number | null; legs: ProbeLeg[];
  est: boolean; cached?: boolean; error?: string;
  /** Every departure of ResRobot's answer in time order (when it gave more than one); `chosen`: the one the slot asks for,
   *  whose minutes the scores use. Routes cached before the options were kept have none. */
  options?: TripOption[]; chosen?: number;
  /** How many departures the answer had (1: no options); absent on a walk and on routes cached before they were kept. */
  departures?: number; walk_only?: boolean;
}
/** POST .../transit/later: a route's departures with the later ones appended; `added`: 0 when there are none. */
export interface LaterDepartures { point_id: string; added: number; departures: number; options?: TripOption[] | null; chosen?: number | null; }
export interface TransitMode { mode: string; label: string; color: string; count: number; }
export interface TransitMeta { built: boolean; source?: 'gtfs' | 'osm'; built_at?: string; stations?: number; modes: TransitMode[]; }
export interface TransitLine { mode: string; ref: string; colour: string | null; length_km: number; stations: string[]; }
export type ConnectivityScope = 'missing' | 'estimates' | 'failed' | 'stale' | 'all';
export interface ConnectivityJob {
  running: boolean; state: 'idle' | 'running' | 'paused' | 'done' | 'stopped'; inputs_hash: string | null; scope: string[];
  policy: string; estimating: boolean; total: number; done: number; calls: number; cached: number; estimated: number;
  skipped: number; failed: number; errors: number; last_error: string | null; pause_reason: string | null;
  failed_coords: { zone_id: string; lat: number; lon: number; code: string }[];
  provider: string | null; eta_s: number | null; stopped: 'budget' | 'cancelled' | 'decision' | 'error' | null;
}
export type RouteStatus = 'cached' | 'stale' | 'estimated' | 'failed' | 'missing' | 'pending';
export type RouteCounts = Record<RouteStatus, number> & { planned: number; evaluated: number };
export interface ConnectivityRoute {
  zone_id: string; zone: string; district: string; point_id: string; point: string; direction: string; day_type: string;
  window_label: string; status: RouteStatus; minutes: number | null; provider: string | null; error: string | null;
  fetched_at: string | null; lat: number; lon: number;
}
export interface ConnectivityRoutes { total: number; offset: number; limit: number; items: ConnectivityRoute[]; }
export interface ConnectivityPlan {
  scope: string[]; provider: string; calls: number; calls_over_budget: number; cached: number; failed_skipped: number;
  estimates: number; skipped: number; eta_s: number | null; max_calls: number;
}
export interface ConnectivityMatrix {
  inputs_hash: string; covered: number; zone_count: number; failed_zones: string[]; stale_rows: number; counts: RouteCounts;
  job: ConnectivityJob;
  points: { id: string; label: string; color: string | null; icon: string | null; weight: number }[];
  zones: Record<string, ZoneMinutes>;
  zones_real: Record<string, ZoneMinutes>;          // the same without estimates ("exclude estimates")
}
export interface ZoneMinutes { by_point: Record<string, number>; weighted: number | null; estimate: boolean; }
export interface ZoneCommute {
  zone: { id: string; name: string; district: string; kommun: string }; origin: [number, number];
  rows: { point_id: string; direction: string; day_type: string; window_label: string; window_weight: number; provider: string;
    minutes: number | null; estimate: boolean; status: string; error: string | null }[];
}
export interface ZoneRef { id: string; name: string; district?: string; }
export interface ZoneFacts {
  zone: { id: string; name: string; district: string; kommun: string; area_km2: number | null };
  outline: any; neighbours: ZoneRef[]; stops_by_mode: Record<string, number>; lines: number;
  poi: Record<string, number>; timetable: 'gtfs' | 'osm' | null; target_sets: Record<string, string>;
}
export interface HeatSummary {
  targets: number; median_s: number | null; p90_s: number | null; share_le_5min: number; share_le_10min: number; share_reached: number;
}
export interface ZoneHeatmap {
  zone_id: string; zone_ids: string[]; mode: 'walk' | 'bike'; sets: string[]; neighbours: boolean; bins_min: number[];
  cutoff_min: number; summary: Record<string, HeatSummary>; homes: number; homes_source: 'buildings' | 'network';
  segments: GeoCollection; cached: boolean;
}
export interface ZoneLine {
  id: string; mode: string; ref: string | null; name: string | null; colour: string; stops: string[];
  departures: number[] | null; peak_per_hour: number | null;
}
export interface ZoneLines { zone_id: string; day_kind: string; source: string; ref_date: string | null; lines: ZoneLine[]; nearby_lines: ZoneLine[]; }
export interface ZoneIndexWindow { transport: number | null; combined: number | null; components: Record<string, number | null>; }
export type IndexKey = 'transport' | 'services' | 'combined';
export interface ServiceDetail { label: string; walk_min: number | null; choice: number | null; weight: number; score: number | null; }
export interface DensityUnits { count: number; per_1000_homes: number | null; per_km2: number | null; }
export interface ZoneIndices {
  zone_id: string; transport: number | null; services: number | null; combined: number | null;
  windows: Record<string, ZoneIndexWindow>; cached: boolean;
  derivation: Record<IndexKey, Derivation>;
  services_detail: Record<string, ServiceDetail>;
  choice_within_min: number;
  density: { home_units: number; area_km2: number | null; sets: Record<string, DensityUnits> };
  measured: { rail_access_min: number | null; bus_access_min: number | null; coverage: number | null;
    lines: Record<string, number | null>; frequency: Record<string, number | null>; services_min: Record<string, number | null>;
    services_choice: Record<string, number | null>; reachable_stops: number | null; modes: string[]; homes: number };
}
export interface IndexValue { value: number | null; percentile: number | null; }
export type DensityUnit = keyof DensityUnits;
export interface IndicesMap {
  version: string; window: string | null; windows: string[]; density_sets: string[]; count: number; zone_count: number;
  zones: Record<string, Record<IndexKey, IndexValue> & { density?: Record<string, Record<DensityUnit, IndexValue>> }>;
}
export interface ZoneCentroid { key: string; group: string; name: string; lat: number; lon: number; lines_w: number; share_within_walk: number; stops?: number; }
export interface ZonePattern {
  point_id: string; direction: string; day_type: string; window_label: string;
  payload: { minutes: number | null; reached: number; median?: number | null; walk_median?: number | null; transit_median?: number | null;
    groups?: Record<string, number>; modes?: Record<string, number>; winners?: Record<string, number> };
}
export interface ZoneCentroids { zone_id: string; walk_min: number; range_m: number; coverage: Record<string, number>; homes: number; centroids: ZoneCentroid[]; patterns: ZonePattern[]; }

// ── House analysis (GET /api/listings/:id/location, POST .../transit) ─────────────────────────────────────────
/** A service or stop within reach of a home; id (OpenStreetMap), category and hours for services only. */
export interface HousePlace {
  id: string | null; name: string; category: string | null; hours: string | null; lat: number; lon: number; minutes: number;
}
/** A place you excluded for every home; `in_data` false: its id is no longer in the OpenStreetMap data. */
export interface ExcludedPlace { poi_id: string; category: string; name: string | null; lat: number; lon: number; excluded_at: string; in_data: boolean; }
export interface HouseWalk {
  set: string; minutes: number | null; metres: number | null; target: string | null;
  target_lonlat: [number, number] | null; path: [number, number][]; count_within: number;
  /** The targets within reach, nearest first (the house map). */
  nearby?: HousePlace[];
  /** The place walked to; `chosen`: your choice for this home, not simply the nearest. */
  target_id?: string | null; chosen?: boolean;
  /** The places within reach you excluded. */
  excluded?: HousePlace[];
  /** Sets of several categories (gyms): the closest SATS, the closest other gym. */
  by_category?: { category: string; label: string; place: HousePlace | null }[];
}
export interface HouseEstimate {
  point_id: string; label: string; minutes: number | null; source: 'stations' | 'zone' | null;
  station?: string; walk_min?: number; windows?: number;
}
export type Tone = 'good' | 'neutral' | 'bad';
export interface Insight { text: string; tone: Tone; set?: string; point_id?: string; compare?: string; }
export interface WalkColours { green: number; yellow: number; }
/** A point's row of the reach: its minutes, where they come from and its 0-1 score. */
export interface ReachRow extends DerivationRow { source: string | null; estimate: boolean; }
/** The home's scores with reach (backend zone/house.py house_scores). */
export interface HouseScores {
  transport: number | null; transport_access: number | null; reach: number | null; reach_rows: ReachRow[];
  services: number | null; combined: number | null; combined_parts: Record<string, number>; estimated: boolean;
  reach_cfg: { weight: number; good_min: number; bad_min: number }; derivation: Derivation;
}
export interface HouseLocation {
  lat: number; lon: number; cached: boolean;
  listing: { short_id: string; lat: number; lon: number };
  zone: { id: string; name: string; district: string; kommun: string; neighbours: string[] };
  snapped: boolean; snap_m: number | null;
  sets?: string[]; walks: Record<string, HouseWalk>; set_labels: Record<string, string>;
  transport: number | null; services: number | null; combined: number | null;
  /** Transport with reach, and the combined from it; the plain `transport` above is the access part. */
  scores?: HouseScores;
  windows: Record<string, ZoneIndexWindow>; derivation: Record<IndexKey, Derivation>;
  services_detail: Record<string, ServiceDetail>;
  stops: { reachable_stops: number | null; modes: string[]; lines?: Record<string, number | null>; frequency?: Record<string, number | null> };
  choice_within_min: number; cutoff_min: number; walk_colours: WalkColours;
  station_walks: Record<string, number>;
  stations: Record<string, { name: string | null; group: string | null; lat: number; lon: number }>;
  estimates: HouseEstimate[];
  /** The routes threshold: a home scoring at or above it gets exact routes; `due` while it still has estimates. */
  routes?: { min_score: number; score: number | null; due: boolean };
  zone_index: (Pick<ZoneIndices, 'transport' | 'services' | 'combined' | 'services_detail' | 'derivation' | 'density' | 'choice_within_min' | 'measured'>
    & { percentiles: Record<IndexKey, number | null> }) | null;
  insights: { sets: Insight[]; points: Insight[] };
}
/** A transit dry run: `calls` not cached; `single`: cached with their own departure only (Compute asks them again). */
export interface TransitPlan { which?: string; destinations: number; calls: number; cached: number; single?: number; ttl_days: number; provider: string; }
export interface HouseTrip extends Omit<ProbeTrip, 'kind'> {
  kind: 'point' | 'service'; when_is: string; walk_min?: number | null; beats_walk?: boolean;
}
export interface TransitResult extends TransitPlan { trips: HouseTrip[]; }

// ── Listing statistics per zone (GET /api/zone/stats) ───────────────────────────────────────────────────────
export interface StatQuartiles { median: number; p25: number; p75: number; n: number; }
export interface ZoneListingStats { n: number; per_km2: number | null; rent?: StatQuartiles; rent_per_m2?: StatQuartiles; size?: StatQuartiles; rooms?: StatQuartiles; }
export interface ZoneStats { listings: number; in_zones: number; min_n: number; zone_count: number; zones: Record<string, ZoneListingStats>; points: [number, number][]; }

/** Which listings a Recompute covers: new (no score or analysis yet), active (not rejected), all. */
export type RecomputeScope = 'new' | 'active' | 'all';
/** A Recompute's dry run (POST /api/scores/recompute {scope, dry: true}): what it would do, nothing written. */
export interface RecomputePlan { scope: RecomputeScope; listings: number; geocode: number; analyses: number; seconds: number; resrobot: number; }
/** Background recompute (POST /api/scores/recompute {background: true, scope}): coordinates, house analyses, then scores. */
export interface RecomputeStatus {
  running: boolean; phase: 'starting' | 'geocoding' | 'analysing' | 'scoring' | 'done' | null; done: number; total: number; scope?: RecomputeScope | null;
  analysed: number; failed: number; error?: string | null; started_at?: string | null; finished_at?: string | null;
  result?: { scored: number; rejected: number; geocoded: number; analysed: number; failed: number; config_hash: string } | null;
}

// ── Chat page (GET|POST /api/chat/...; guide/architecture/chat.md) ──────────────────────────────────────────────
export type ChatFunctionKey = 'alerts' | 'intro' | 'questions' | 'message' | 'refine';
/** The functions that write a new message version (a change, `refine`, keeps the kind of the version it changed). */
export type MessageKind = 'intro' | 'questions' | 'message';
export type ChatModel = 'haiku' | 'sonnet' | 'opus';
export type AlertKind = 'missing' | 'ambiguous' | 'contradiction' | 'red_flag' | 'answered';
export interface ChatFunction { key: Exclude<ChatFunctionKey, 'refine'>; label: string; help: string; schema: string; description: string; }
/** A turn's controls; missing keys fall back to contact.yaml `defaults`. */
export interface ChatControls {
  language?: string; translation?: string | null; tone?: string; tone_text?: string; length?: string; model?: ChatModel;
  /** false: the message leaves the pets out (and the pet questions), to raise them later */
  mention_pets?: boolean;
  /** true: the simple message aims at being the tenant the landlord wants ("Best tenant") */
  pitch?: boolean;
}
export interface ChatTurn {
  id: string; conversation_id: string; seq: number; function: ChatFunctionKey; user_text: string | null;
  controls: ChatControls & { described?: Record<string, string> }; seen: Record<string, string>; full_prompt: boolean;
  cache_lost: boolean; agent_run_id: string | null; status: 'running' | 'ok' | 'error'; error: string | null;
  output: { raw?: string | null; structured_output?: unknown; session_started?: boolean } | Record<string, unknown> | null;
  cost_usd: number | string | null; created_at: string; finished_at: string | null;
}
export interface ChatAlert {
  id: string; turn_id: string; position: number; kind: AlertKind; topic: string | null; text: string; evidence: string | null;
  question: string | null; question_edit: string | null; usual_question_id: string | null; selected: boolean;
}
export interface MessageVersion {
  id: string; turn_id: string; version: number; language: string; body: string; translation: string | null;
  translation_language: string | null; placeholders: string[]; asked: string[]; note: string | null; created_at: string;
  kind: MessageKind;
}
export interface Conversation {
  id: string; listing_id: string; short_id: string; session_id: string; model: ChatModel | null; sent_at: string | null;
  sent_version: number | null; cost_usd: number | string; created_at: string; updated_at: string;
  turns: ChatTurn[]; alerts: ChatAlert[]; versions: MessageVersion[]; running: ChatTurn | null;
}
export interface ConversationSummary {
  id: string; created_at: string; updated_at: string; sent_at: string | null; sent_version: number | null;
  cost_usd: number | string; model: ChatModel | null; versions: number; turns: number;
}
export interface ChatSection { path: string; label: string; /** its value in contact.yaml */ value: unknown; /** value as YAML */ yaml: string; }
export interface ChatQuestion { id: string; topic: string; when: string; text: string; keep: boolean | 'model'; reason: string; }
export interface ContactDefaults {
  language?: string; languages?: string[]; translation?: string | null; tone: string; tones: Record<string, string>;
  length: string; lengths: Record<string, [number, number]>; model: { alerts: ChatModel; message: ChatModel }; mention_pets?: boolean; pitch?: boolean;
}
export interface ChatResources {
  short_id: string; listing_id: string; contact_file: string; sections: ChatSection[]; defaults: ContactDefaults;
  questions: ChatQuestion[]; templates: { name: string; path: string }[];
  pack: { language: string; origin_site: string | null; details_checked_at: string | null; rendered: string; parts: Record<string, string>;
          settled: { fact: string; source: string; quote: string }[]; title: string; facts: Record<string, unknown>;
          /** the listing's ads on their sites, with their ad status (null: never checked) */
          ad_status?: { site: string; status: string | null; checked: string | null; url: string | null }[] };
}
export interface TurnPrompt {
  id: string; function: ChatFunctionKey; full_prompt: boolean; prompt: string; system_prompt_file: string; system_prompt: string;
  agent_run_id: string | null;
}
