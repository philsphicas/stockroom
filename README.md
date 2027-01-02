# Stockroom

Stockroom tracks **only the units on the stockroom shelves**. A shared request list records what to bring home. Shopping suggestions account for those requests and purchases that haven't reached the shelves yet.

## Run locally

Use Node.js 22.19+ or a current LTS release and npm. From the repository root:

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787) in the browser you want to use first. Choose **Start local household**, then **Load sample items** for 30 fictional products and nine requests, or **Add item** to start empty. The first browser becomes the local owner. Use the same hostname each time; `localhost` and `127.0.0.1` have separate browser storage.

For a separate populated layout trial, run `npm run trial` and open [http://127.0.0.1:8788](http://127.0.0.1:8788). Choose **Start local household** once. The trial uses a separate build, enrollment cookie and local storage under `.wrangler/trial`. It loads the sample only in a new database.

The command builds the React app, applies local D1 migrations and runs the Worker and assets with Wrangler on loopback. Private JPEGs are stored separately in D1. A local R2 binding lets older previews read existing photos. No cloud account is needed. Data persists in the ignored `.wrangler/` directory. Restart the command after frontend changes. Close other Stockroom tabs and reopen to activate a new offline build.

If upgrading an existing loopback demo, run `npx wrangler d1 execute stockroom --local --command "SELECT id,name FROM active_devices"` after migration. Choose your own browser and run `npx wrangler d1 execute stockroom --local --command "INSERT OR IGNORE INTO admin_devices SELECT id FROM active_devices WHERE id='YOUR-LOCAL-ID'"`. For the trial add `--persist-to .wrangler/trial` to both commands. Never use this shortcut remotely.

### Set up a device

On the administrator’s phone, open Stockroom in the browser that opens camera links and choose **Admin sign-in**. Cloudflare verifies the administrator. On an already connected browser, use **Household access → Admin sign-in**. Use this only on an administrator’s own device.

Open Stockroom on the device you want to connect. On iPhone, add it to the Home Screen first and launch it from there. Scan its QR with the administrator’s phone camera. If prompted, sign in as admin to return to the approval. Compare the six characters, enter a device name and tap **Approve**. Stockroom opens automatically on the new device. Codes refresh after ten minutes; rescan if the code changes.

Up to 16 setups can be pending on one network and 32 across the household. A browser requesting a new code replaces its previous one. For deployment checks, use `GET /api/state` without cookies instead of opening the setup screen, which reserves a slot.

All devices have the same inventory, request and shopping controls. Only admins can approve, rename or remove other devices. Use **Household access → Remove this device** to disconnect the current browser, including its other tabs. Sync pending changes first. This does not sign you out of Cloudflare.

The loopback demo works in separate browser profiles on one computer. A real phone or kitchen screen needs a shared HTTPS origin. Do not expose the local server or enable `LOCAL_DEMO` on a public service.

## Try a trip

1. Tap **Paper towels** to request two rolls. Tap again to edit, add a note or cancel. **Undo** reverses your browser's latest available change, provided later work hasn't superseded it. Press `/` to search by name, alias or code.
2. In **Requests** beside the grid, choose **I took 2 rolls** only after picking them up. This deducts both rolls from stock and fulfills the request. Choose **Quantity** for a partial pickup. On a phone, tap the request count in the header to open the list. **Not found** can record a confirmed zero or flag an uncertain count for checking without changing the physical count. Scroll down the request list for verification and unrequested retrievals.
3. Open **Shopping** from the header. Close it to return to the same place in the grid. With four rolls, two requested, a reorder point of three and a target of twelve, the projected reserve is two both before and after retrieval, so the preferred store suggests one twelve-pack.
4. Add it to the cart. Only **Confirm checkout** records a purchase. The reserve becomes fourteen, but only two rolls are on the shelf. **Put all away** raises stock to fourteen. Alternatively, split a purchase between requests, other home use and the shelf. Only the shelf portion increases stock.

To start over without recording a pickup, choose **Cancel** beside one request or **Clear requests** and confirm. Clearing affects only open requests, never counts or purchases. If another browser changes the list before the clear syncs, nothing is cleared and you can review the updated list. Tap the pending count to inspect unsent actions.

Projected reserve is physical units minus requests plus unallocated purchases. At or below the reorder point, suggestions round up to whole packs to reach the target. Alternate stores share the same stock. Partial top-ups above the reorder point are optional for the current shopping session. The cart is local to the browser; confirmed purchases are shared. Unknown or uncertain counts require verification rather than an automatic order.

## Stockroom and Catalog

**Stockroom** shows tracked products, including empty shelves. **Catalog** lists all products alphabetically, including archived ones. Search looks across categories at product names, aliases, descriptions, groups and codes, not stores or shelf notes. Clear the search to return to your category. Tap **Track** to add a product to Stockroom without leaving the list. Tracking does not record a count or assume you have the product.

Choose **Untrack** in Catalog to keep the product’s count and settings but stop suggestions. Resolve requests, remove the product from the cart and put away purchases first.

**Count type** accepts exact counts, minimums, estimates, plenty, low, in stock, out or unknown. You can pick up an uncounted product without inventing a count. A pickup reduces a numeric estimate or minimum without making it exact. When the estimate or minimum is exhausted, or only a qualitative status was known, the remainder is unknown, not zero. Putting away a purchase with no numeric starting count establishes a minimum. A minimum above the reorder point after requests and purchases is enough to rule out a reorder. **I'm not sure** flags an existing observation for verification rather than replacing it. **Put all away** leaves flagged purchases on the list and names the products to verify.

To make products interchangeable, give them the same **Interchangeable group** and smallest counting unit. Keep one reorder rule in the group. Shopping pools tracked stock, requests and unshelved purchases only for that group; multiple rules or an uncertain count prevent automatic suggestions. Each variant retains its own photo, packaging and stock. Choose **Use substitute** on a request and confirm which product you actually took.

Use **Add item** to enter a Costco URL or item number, choose a photo, or read a barcode from a picture. The app checks for matches in the household, not an external catalog. Confirm the code and package size yourself. UPC/EAN and Costco numbers are independent strings. You can save a photo alone and finish the details later.

Start with the package you buy and choose **Subdivide unit**. Leave **Package** as item, set **Smaller unit** to carton and **Contains** to 6. The defaults request cartons and buy whole items. A saved count of 9 stays 9 cartons (1 item and 3 loose cartons), not 9 packages. Subdivide again for more levels: an item can contain 5 packs, each containing 6 rolls.

Review the saved count, request quantity, reorder settings and alternate pack sizes in the new units before confirming. If the old count actually represented whole packages, recount after saving. Sync pending work, remove the item from the cart, resolve requests and put away purchases first. Changes sent later using the old units require review.

You can also start with the smallest unit and choose **+ Add larger unit**. To count a tracked product, tap its pencil and choose **Count**. With six rolls per pack and five packs per case, enter one full case, two additional packs and three loose rolls for 45 rolls. Enter zero for an empty shelf or select **Unknown** if you haven’t counted it.

Choose **Refrigerator** or **Freezer** in an item's category to separate cold storage from pantry goods. Changing categories does not change counts or shopping rules.

Leave **Reorder at** and **Target** blank to disable automatic suggestions. Those items appear in Shopping when requested or searched for. To hide an item without losing its photo or count, open its pencil and choose **Archive item**. Resolve requests and put away purchases first. Use **Archived** at the end of the shelf filters to restore it, even after Undo expires.

## Offline use and recovery

Wait for **Saved offline** and **0 pending** before disconnecting. Stockroom caches the app and tracked products’ photos. Catalog-only photos load as you browse and may be unavailable offline. IndexedDB stores the most recent household state, queued actions and pending JPEGs. The app retries on open, focus, reconnect and every 20 seconds while visible. Device enrollment and access management need a connection. A disconnected device cannot see other shoppers' changes or be remotely wiped. Use trusted browser profiles and avoid private browsing for persistent use.

**Preparing offline access** is normal while photos are cached. If the cache fails, tap the warning to retry. Updates activate across tabs automatically. Each tab waits for open forms and local saves before refreshing. If an older version still asks for an update, finish your edits and reload that page online. The updated app reads the existing pending queue.

Each action has a stable ID. D1 records the event and updates the household snapshot in one conditional SQLite statement. Retries return current state without applying the action twice. An offline retrieval still deducts units after cancellation but never closes a replacement request. Newer counts or insufficient stock leave a visible conflict. Review the original action, reconcile the physical count and any remaining request, then dismiss it. Do not clear browser data while changes are pending.

If your enrollment expires but browser storage survives, pair again. Changes from the old enrollment appear under **Review conflict** and are not replayed automatically. Check the current inventory and re-enter only missing work before dismissing them.

**Household access → Export inventory & photos** downloads a ZIP of the current lists, settings and attached JPEGs. It is not a database backup or automatic restore. Keep exports, browser data, QR codes and local Wrangler state private. D1 retains the event history; the shared snapshot keeps up to 25 reversible changes within a 400 KB undo budget. Large changes can shorten that history. Checkout and bulk put-away handle up to 200 lines per batch. Superseded photos are not automatically removed.

## Private catalog import

After deploying the updated app, sync all browsers, finish carts and export the household first. On a full member device, choose **Catalog → Import catalog** and select one private JSON file and its referenced JPEGs together. Check the local summary before **Apply import**. A changed household revision requires a fresh preview. The import is not an undoable action. The static sample site cannot import files.

Use a JSON array with one record per product. Supply a `name` and either a `costco` digit string (keep leading zeros) or `costco: ""` and a stable `sourceId`. Optional fields are `category`, `spec`, `lastPurchase` (`YYYY-MM-DD`), `receipts` (number of distinct receipts, not units), `shelf` (short observation), and `photoFile` (selected JPEG filename, at most 512,000 bytes) or `photo` (existing D1 photo UUID). Do not include transaction records, stock or credentials.

New products start in Catalog only. To identify an untouched legacy placeholder, include `placeholderVersion` from the original import or enrichment, **not** a newly read item version. Omit it for manually created products. Matched placeholders move to Catalog only unless they have shelf evidence; `catalogOnly: true` explicitly includes those too. Counts, edits, rules, open work, archived items and prior tracking decisions are protected. Reapplying the same file does not duplicate products or photos. Corrected import metadata can update source-managed fields, not household overrides. Ambiguous matches are rejected. Keep private files and exports out of the repository.

An administrator replacing the entire inventory outside the app must first back up D1, then atomically replace the household data, events and photos with fresh identifiers, increment the existing revision and assign a new UUID to `data.catalogId`. Leave device and access tables intact. Unlike an import, this deliberately invalidates old carts and discards unsynced edits from the previous catalog. Close older tabs and reopen online to receive the new catalog without signing in again.

## Private deployment

Use a dedicated Worker and a new D1 database. Keep their configuration in ignored `.wrangler/production.json`, not the local `wrangler.jsonc`. Set `main` to `../worker.ts`, `assets.directory` to `../dist`, `assets.run_worker_first` to `["/api/*"]`, and use the local compatibility date. Bind the new database as `DB` with `migrations_dir` set to `../migrations`. Omit R2 and all local flags. Build with `npm run build`, apply `npx wrangler d1 migrations apply DB --remote --config .wrangler/production.json`, then run `npx wrangler deploy --config .wrangler/production.json`.

### Admin sign-in

Before deployment, back up D1 and apply migrations through `0006_admin.sql`. Use a separate self-hosted Cloudflare Access application for each hostname, protecting only `your-host/api/email`. Configure one Allow policy with one explicit administrator email, no bypass or service tokens. Set the same address and the application's issuer and audience privately in D1, never in source or build inputs:

```sql
INSERT INTO email_login (origin,issuer,audience) VALUES ('https://your-host','https://your-team.cloudflareaccess.com','your-application-AUD')
  ON CONFLICT(origin) DO UPDATE SET issuer=excluded.issuer, audience=excluded.audience;
INSERT INTO admin_identity (origin,email) VALUES ('https://your-host','admin@example.invalid')
  ON CONFLICT(origin) DO UPDATE SET email=excluded.email;
SELECT origin FROM email_login JOIN admin_identity USING(origin) WHERE origin='https://your-host';
```

Use exact origins without trailing slashes. Stockroom checks the signed token, issuer, audience, expiry and email before granting admin access. No device is automatically promoted by migration. If the admin changes, update both the policy and private identity and revoke the old admin devices. If all devices are lost, use **Admin sign-in** again. Changing hosts requires separate setup. Active browsers renew their one-year enrollment at most once per day.

### Cloudflare Workers Builds

Connect two Workers to the same GitHub repository under **Settings → Builds**, both with root `/` and production branch `main`. Keep **Enable Preview Builds** off on the household Worker. Turn it on only on a separate, static sample Worker. Use Worker Previews, not `wrangler versions upload`.

| Worker | Build command | Deploy command | Preview command |
| --- | --- | --- | --- |
| Household | `npm test && npm run build` | `npm run deploy:production` | Disabled |
| Samples | `npm run build:preview` | `npx wrangler deploy --config wrangler.preview.jsonc --name "$STOCKROOM_WORKER"` | `npx wrangler preview --config wrangler.preview.jsonc --worker-name "$STOCKROOM_WORKER" --ignore-base-config` |

Set `STOCKROOM_WORKER` to the respective Worker name in each build, including the sample preview settings. Set `STOCKROOM_DATABASE_ID` to the existing D1 UUID **only in the household production build**. Use a separate sample build token without D1 or storage permissions. Keep preview variables, secrets and bindings otherwise empty. Only allow trusted branches in the connected repository to build; never run untrusted fork code with deployment credentials. Enable `workers.dev` Preview URLs only on the sample Worker. Manage production custom domains separately.

The production command requires a Workers Builds run on `main`, a compiled app and explicit configuration. It does not migrate or seed the database. An initial README-only checkout cannot deploy. By default, non-production pushes build a static sample app without the Worker API, household enrollment or photo uploads. Static preview changes stay in that browser on that preview origin.

#### Private branch previews

Use only for a trusted branch with a reviewed head. Anyone who can change the branch code can change how its copy is handled. Never expose the household database, its identifiers, or provisioning credentials to a preview. Do not reuse the hostname for another audience: browsers retain offline data.

1. Outside Builds, create a new D1 database for this branch and apply the reviewed migrations to it. Configure a separate Access application at the exact preview hostname’s `/api/email` with only the admin email. Populate `email_login` and `admin_identity` as above. Run `CREATE TABLE preview_site (origin TEXT PRIMARY KEY REFERENCES email_login(origin), ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1)));` and insert just the approved origin, leaving `ready` at zero.
2. On the separate preview Worker, scope a trigger to that single branch. Set `STOCKROOM_PREVIEW_BRANCH` to the exact branch and `STOCKROOM_PREVIEW_DB` to its new database UUID as a masked build variable. Use `npm run build:private-preview` and `npx wrangler preview --config .wrangler/private-preview.json --worker-name "$STOCKROOM_WORKER" --ignore-base-config`. Do not set these variables on the base configuration. The build binds only `PREVIEW_DB` and performs no data operations.
3. Verify the deployed hostname, Access challenge, empty database and blocked login, invitation, pairing and data routes before copying anything. From a trusted operator environment, transfer only `household.data.items` and the JPEGs those items reference directly into the empty preview. Keep requests, purchases, extras, undo, event history and devices empty. Compare counts, items and photo bytes before setting `ready=1` for that origin. Do not log records, upload them as assets or run the transfer from branch code.
4. Subsequent pushes reuse that database. Apply any later schema migrations separately to the preview database. Never refresh the snapshot automatically or write it back to the household. Retire the branch trigger, Access app, preview and database separately when no longer needed.

## Checks

```sh
npm test
npx playwright install webkit
npm run test:browser
npm run build:preview && STATIC_PREVIEW=1 npx playwright test preview.spec.ts
```

The browser check builds the app and runs isolated Wrangler storage on port 8795. It exercises desktop and touch-sized WebKit views, device approval and admin permissions, offline reloads, retries, conflicts, checkout, split allocation and cached photos. It does not replace testing camera capture, pinned-page sessions and sleep/wake on actual devices.
