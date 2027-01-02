# Screen recording with MEGA S4

Trackora can record the main screen of every employee for the whole clocked-in session. It is **off** until an
organization is listed in `RECORDING_ORG_SLUGS`.

## How it works
1. The Windows app asks the server every 10 seconds whether it may record. The server says yes only if recording is on
   for the organization, the employee accepted the current monitoring policy, is clocked in and is not on a break.
2. A red **Recording** badge stays on screen. If it cannot be shown, nothing is captured.
3. The app makes 5-minute MP4 segments (5 pictures per second, no sound) and encrypts each with its own key.
4. It uploads them **directly to MEGA S4**, so the video does not pass through the Trackora server. MEGA only ever holds
   encrypted files; the MEGA website cannot play them.
5. Administrators play them in the dashboard under **Screen Recordings**. Each opening and deletion is logged in
   `recording_access_events`.

A break, clock-out or sign-out in the app stops recording at once. If a break or clock-out is made on the web, the
segment running at that moment (up to 5 minutes) is thrown away. Without internet, segments wait encrypted on the PC (at
most 1 GB and 7 days).

## Setup
1. In MEGA, open **Object storage**, create a bucket (for example `trackora-recordings`) and an access key. Keep the
   bucket private.
   **Shortcut on Windows:** `powershell -ExecutionPolicy Bypass -File scripts\setup-recording-storage.ps1` asks for the
   keys (hidden), tests a real upload, and copies the Railway variables to the clipboard. Then go on with step 3.
2. Put these in `backend/.env` (or the Railway variables). Use the endpoint and region shown for your bucket:

       S3_ENDPOINT_URL=https://s3.ap-tokyo-1.megas4.com
       S3_REGION=ap-tokyo-1
       S3_ACCESS_KEY_ID=...
       S3_SECRET_ACCESS_KEY=...
       S3_SCREENSHOT_BUCKET=trackora-screenshots
       SCREENSHOT_ENCRYPTION_KEY=...        # python -m app.storage_tool gen-key   (keep a safe copy!)
       RECORDING_ORG_SLUGS=your-org-slug
       RECORDING_RETENTION_DAYS=7
       RECORDING_MAX_STORAGE_GB=...         # a little below the storage of your MEGA plan

   If `SCREENSHOT_ENCRYPTION_KEY` is already set, keep the existing value.
3. Update and check:

       pip install -r requirements.txt
       alembic upgrade head
       python -m app.storage_tool check

4. Build and install the new Windows app. On one PC first run `Trackora.exe --recording-selftest`: it records 5 seconds,
   sends nothing, and tells you where the test video is. Windows "N" editions need the Media Feature Pack.
5. Run `python -m app.storage_tool purge` once a day (cron). Expired recordings are also deleted whenever a new segment
   arrives, but without the daily run nothing is deleted while nobody works.

Every employee is asked to accept the new policy text the next time the app checks; until then **neither recording nor
activity tracking runs for them**.

## Storage needed
At 300 kbit/s one hour is about 135 MB, so an 8-hour day is about 1.1 GB per person (real screens are often less).

| Employees | One work day | 5 work days (7-day retention) | 22 work days (30-day retention) |
|---|---|---|---|
| 51 | 55 GB | 275 GB | 1.2 TB |
| 100 | 108 GB | 540 GB | 2.4 TB |
| 200 | 216 GB | 1.1 TB | 4.8 TB |

Each PC uploads about 0.3 Mbit/s all day; 200 PCs in one office need about 60 Mbit/s of upload.

When `RECORDING_MAX_STORAGE_GB` is reached, new recording stops (status `STORAGE_FULL`) until older recordings expire.

## Before switching it on
The policy wording in `backend/app/core/monitoring_policy.py` is a draft. Have it, the retention period and the use of a
storage provider outside your country reviewed by your legal adviser.
