-- KYRA visits in Supabase (supabase/README.md). Paste all of this into the SQL editor once and Run.
-- One row per visitor; its id is also the name of its photos in the two buckets:
--   kyra-input/<id>.jpg     the photo after 3-2-1
--   kyra-tryon/<id>.<ext>   the first virtual try-on
-- Both buckets are private and row level security is on with no policies: only the backend's secret key
-- (which bypasses RLS) can read or write. Nothing is reachable with the public (anon/publishable) key.

create table if not exists public.kyra_visits (
  id                 uuid primary key,          -- the visit's session id; also the photos' file names
  nfc_id             text unique,                -- the 109-character id written on the Kyra tag (null: no tag)
  nfc_written_at     timestamptz,
  started_at         timestamptz,
  photo_at           timestamptz,
  ended_at           timestamptz,
  end_reason         text,                       -- ended_by_visitor, visitor_left, timeout, replaced
  completed          boolean,                    -- pressed "I'm done"
  mode               text,
  source             text,                       -- camera or upload
  gender             text,
  style              text,
  -- skin
  mst                smallint,                   -- Monk Skin Tone 1-10 (Kyra-EtoE)
  mst_confidence     real,
  mst_ita_degrees    real,
  undertone          text,                       -- warm, cool, neutral
  undertone_source   text,                       -- measured or fallback
  olive              boolean,
  skin_depth         text,
  skin_lab           jsonb,                      -- the measured skin colour (CIELAB)
  -- colour tone
  colour_tone        text,                       -- e.g. "warm / medium": what the palette was built for
  palette_source     text,                       -- reference, rules or ai
  palette            jsonb,                      -- the colours shown (name, hex, role, reason)
  neutrals           jsonb,
  -- fit
  height_cm          real,
  height_source      text,
  height_impression  text,
  build              text,
  measurements       jsonb,                      -- every body measurement, in cm
  fit_guidance       jsonb,
  analysis           jsonb,                      -- the Skin Tone and Fit Analysis screens' guides and levers
  -- outfits and try-on
  outfits            jsonb,                      -- every outfit shown, with its pieces
  try_ons            jsonb,                      -- every try-on asked for
  tried_on           jsonb,                      -- the first one (the photo in kyra-tryon)
  -- photos (paths in the buckets; same id as the row)
  input_photo        text,
  tryon_photo        text,
  -- everything else from the visit, as it was
  data               jsonb,
  saved_at           timestamptz not null default now()
);

create index if not exists kyra_visits_started_at on public.kyra_visits (started_at desc);

alter table public.kyra_visits enable row level security;

insert into storage.buckets (id, name, public)
values ('kyra-input', 'kyra-input', false), ('kyra-tryon', 'kyra-tryon', false)
on conflict (id) do nothing;
