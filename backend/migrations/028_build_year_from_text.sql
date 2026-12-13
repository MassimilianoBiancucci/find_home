-- The build year an ad states only in words ("Fastigheten är byggd år 1954", "Byggår: 1954", "built in 1962"),
-- for the listings stored before ingest read it (domain/normalize.py build_year_from_text, the same pattern): the
-- year, and the sentence that states it in attributes.build_year_quote. A renovation year is never taken.
WITH found AS (
    SELECT id, regexp_match(description_excerpt,
        '([^.]{0,120}\y(?:(?:byggd|byggda|byggt|byggdes|uppförd|uppfört|uppfördes|färdigställd|färdigställt|färdigställdes|nybyggd|nybyggt)\s+(?:år\s+|under\s+|i\s+)?|(?:byggår|byggåret|byggnadsår|byggnadsåret)\s*:?\s*|(?:built|constructed|completed)\s+(?:in\s+)?)(1[89]\d{2}|20\d{2})\y[^.]{0,120}\.?)',
        'i') AS m
    FROM listings
    WHERE build_year IS NULL AND description_excerpt IS NOT NULL
)
UPDATE listings l
SET build_year = f.m[2]::int,
    attributes = COALESCE(l.attributes, '{}'::jsonb) || jsonb_build_object('build_year_quote', btrim(f.m[1]))
FROM found f
WHERE l.id = f.id AND f.m IS NOT NULL
  AND f.m[2]::int BETWEEN 1800 AND extract(year FROM now())::int + 3;
