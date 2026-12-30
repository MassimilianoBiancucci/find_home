-- Move-in "now" for the listings stored before the scanners recorded it (domain/move_in.py reads the words).
-- Qasa: a search card without a start date is one its page shows as "Nu".
UPDATE listings l
SET attributes = COALESCE(l.attributes, '{}'::jsonb)
    || jsonb_build_object('move_in_raw', 'Nu → ' || COALESCE(l.contract_end::text, 'Tillsvidare'))
WHERE l.available_from IS NULL AND NOT COALESCE(l.attributes, '{}'::jsonb) ? 'move_in_raw'
  AND EXISTS (SELECT 1 FROM listing_sources s WHERE s.listing_id = l.id AND s.site_slug = 'qasa');

-- Samtrygg: the card's own start wording, where only the whole period was kept.
UPDATE listings l
SET attributes = l.attributes || jsonb_build_object('move_in_raw', btrim(split_part(l.attributes->>'period_raw', ' – ', 1)))
WHERE l.origin_site = 'samtrygg' AND NOT l.attributes ? 'move_in_raw' AND l.attributes->>'period_raw' LIKE '% – %';

-- Samtrygg: a start without a year ("4 dec – 4 dec 2027") was given the end's year, one too late: the site leaves
-- the year out for the next such day after the card was seen.
UPDATE listings l
SET available_from = (l.available_from - interval '1 year')::date,
    contract_start = CASE WHEN l.contract_start = l.available_from
                          THEN (l.contract_start - interval '1 year')::date ELSE l.contract_start END
WHERE l.origin_site = 'samtrygg' AND l.attributes->>'period_raw' !~* '^\s*\d+\s+\S+\s+\d{4}'
  AND l.available_from - interval '1 year' >= l.first_seen_at::date - 1;
