-- Your corrections of the nearby services: places left out for every home, and the place you picked for one home and
-- target set instead of its nearest. poi_id is the OpenStreetMap id in data/geo/poi (n…, w…, r…); name and position
-- are kept to recognise an entry whose id is no longer in the data.
CREATE TABLE service_exclusions (
    poi_id      text PRIMARY KEY,
    category    text NOT NULL,
    name        text,
    lat         double precision NOT NULL,
    lon         double precision NOT NULL,
    excluded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE service_choices (
    listing_id  uuid NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    set_id      text NOT NULL,
    poi_id      text NOT NULL,
    chosen_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (listing_id, set_id)
);
CREATE INDEX service_choices_poi ON service_choices (poi_id);
