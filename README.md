# Daniel & Alexa wedding dashboard

A private dashboard for the September 2027 Jerusalem wedding: an overview plus Timeline, Budget, Decisions and Vendors. Steve, Daniel and Alexa all work from the same records.

## How it is put together

- **The pages** are plain HTML, CSS and JavaScript in this folder (`index.html`, `app.css`, `app.js`). There is no build step.
- **The records and uploaded files** live in a private Vercel Blob store attached to the Vercel project. Nothing is stored in the browser except the name each person picks on their device.
- **Three small server functions** in `api/` sit between the pages and the storage:
  - `api/data.js` reads and saves records.
  - `api/upload.js` lets the browser send a file straight to private storage.
  - `api/file.js` serves an uploaded file back.
- **Access** is controlled by Vercel's Deployment Protection (the site password), the same as the other sites on this Vercel account. The functions have no login of their own, so the protection must stay switched on.

## Access

1. In Vercel, open the project, then Settings, then Deployment Protection.
2. Turn on Password Protection for all deployments and set a password.
3. Share the site address and the password with Steve and Alexa.

Anyone with the password can view and edit everything. The name shown next to an update is the one that person chose on their device; it is a label, not a login. To remove someone's access, change the password.

## Deploying

Every push to the `main` branch on GitHub deploys automatically through Vercel. The project needs one Blob store connected to it with private access; connecting it adds the storage credentials to the project automatically.

## How records are stored

Each save is written as its own small file under `data/ops/`, so two people saving at the same moment cannot overwrite each other. Every 20 or so saves, the function rolls them up into a full copy under `data/snap/`. The 15 most recent roll-ups are kept and double as backups. Uploaded files are under `files/` and are never deleted automatically, even when the attachment is removed from a record.

To restore an earlier state, delete the newer files in `data/snap/` and `data/ops/` from the Blob store in the Vercel dashboard.

## How the numbers work

- **Forecast** uses each budget line once: the contracted amount if there is one, otherwise the latest expected cost, otherwise the original estimate.
- **Vendor quotes** are not counted until a vendor is linked to a budget line.
- **Currencies**: amounts are in shekels by default. Settings holds one rate per currency, written as "1 USD = 3.333 ILS". The budget shows an estimated US dollar column using that rate. A line in a currency with no rate is left out of the totals and flagged.
- **Events**: each budget line belongs to an event (Wedding, Shabbat dinner, Beach party, or All events). The budget is grouped by event; the list is edited in Settings.
- **Unpriced lines** count as zero in the totals, and the totals say how many lines are not yet priced.
- **Sample records** are marked Sample and can be removed in one step from the banner.

## Changing things

- Workstreams, the wedding date, the reporting currency and exchange rates are edited in Settings on the site.
- The three names offered on first use are set in `DEFAULTS.people` near the top of `app.js`.
- `seed.json` holds the sample records behind the "Load sample records" button.
- `starter.json` holds real records entered on the couple's behalf (from the planner agreement and call notes). Each batch has an id and is applied once, the first time the site loads after it is added; after that the records belong to the site and edits are never overwritten. To add more, append a new batch with a new id.
