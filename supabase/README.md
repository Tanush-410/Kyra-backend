# Visits in Supabase

Every visit is saved in Supabase when it ends, so nothing depends on the Jetson's disk.

- **I'm done:** everything about the visit.
- **Leaving early** (Exit, the bin, walking away, time-out): whatever the visit reached, even just the
  photo and its id. A visit that ends before its photo isn't saved.

One id per visitor (the visit's session id, a UUID) is used everywhere:

| Where | What |
|---|---|
| table `kyra_visits`, row `id` | MST, undertone, colour tone and palette, every fit measurement (`measurements`, cm), height, build, the fit guidance, the outfits shown, the try-ons, timings, and everything again in `data` |
| bucket `kyra-input`, file `<id>.jpg` | The photo taken after 3-2-1 (on the Jetson, the original, uncropped) |
| bucket `kyra-tryon`, file `<id>.png` | The **first** virtual try-on (a second try-on doesn't replace it) |
| column `nfc_id` (+ `nfc_written_at`) | The 109-character id written on the visitor's Kyra tag, once the tag is written and checked |

The secret key stays in the Jetson's `backend/.env`; the kiosk never sees it. Both buckets are private, and
the table has row level security on with no policies, so nothing is readable with the public key.

If the internet drops, saves wait in memory and are retried (2 s, 5 s, 15 s … up to every 5 min) until Supabase
takes them. Stopping the backend gives them 10 s more; anything still waiting after that is lost (and logged).

## Set up (once)

1. Create the project at supabase.com (Free plan is enough: about 2,000 visits fit in its 1 GB of storage).
2. **SQL Editor** → New query → paste all of [`schema.sql`](schema.sql) → **Run**. It creates the table and the
   two private buckets.
3. **Project Settings → API Keys**: copy the **Project URL** and a **Secret key** (`sb_secret_…`; the legacy
   `service_role` key also works). Never the publishable / anon key.
4. On the Jetson, add to `backend/.env` (type the key there; don't paste it in a chat):
   ```
   SUPABASE_URL=https://<project>.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_...
   ```
5. Restart (`./jetson/stop-kyra.sh && ./jetson/start-kyra.sh start`). The backend log should say
   `Supabase connected: visits are saved when they end`:
   ```
   grep -h "Supabase" backend/.runtime/logs/kyra-$(date +%F).log | tail -3
   ```
6. Do a visit. In Supabase: **Table Editor → kyra_visits** has the row, **Storage** has its photos. The
   metrics show what's still waiting: `"supabase":{"saving":true,"waiting":0}`.

## Good to know

- **Free projects pause after a week without use.** Open the project in the dashboard the day before each event.
- Free plan limits: 500 MB database, 1 GB storage, 50 MB per file. A visit is about 0.5 MB of photos.
- To look at a visit's photos: Storage → `kyra-input` / `kyra-tryon` → the file named with the row's `id`.
- To find the visit behind a tag: `select * from kyra_visits where nfc_id = '<the id after /c/>';`
