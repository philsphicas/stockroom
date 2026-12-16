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

### Add another browser

**Full access:** Choose **Sign in with passkey or email** when Cloudflare Access is configured. Use a saved passkey or an email PIN. To create a passkey, choose **Sign in with a passkey → Don't have a passkey? Set one up** on the Access page and follow the prompts. Existing Stockroom enrollments keep working.

Already signed in? Choose **Household access → Set up a passkey → Refresh Cloudflare sign-in**. This signs you out of all Cloudflare Access applications but keeps this Stockroom browser enrolled. Choose **Open Cloudflare**, then the passkey setup option **before entering your email**. You can also choose **Manage passkeys** on the login page. Cloudflare manages the keys. Stockroom returns directly to inventory without adding a device or confirming whether you saved a passkey. If Cloudflare skips the chooser, start again from **Household access → Set up a passkey**.

On a trusted personal browser, the system passkey prompt may offer to use a nearby phone. Choose that option, scan the browser's QR code with the phone holding the passkey and confirm on the phone. Keep Bluetooth on and the devices nearby. This requires browser and operating system support and gives the **browser full access**, even if the passkey stays on the phone.

**Requests-only displays or unsupported browsers:** Choose **Show Stockroom approval QR code** instead. This is a Stockroom link, not a passkey prompt. Scan it with a full member's phone, sign in there if needed, and compare the two six-character codes. Approve **Requests only** for a shared HomeView or **Full access** for a trusted member. The new device signs in automatically. The QR expires in ten minutes. Never approve a QR sent to you or shown on an unfamiliar screen.

Up to four sign-ins can wait for approval from one public IPv4 address or IPv6 /64, with 32 pending overall. If you reach the limit, cancel an unused code or wait ten minutes. Pending records store a hash of the network address, not the address itself.

**Invitation:** On an enrolled member's browser, open **Household access → Add device** (gear beside Add item). The QR defaults to **Full access**, including stock, shopping and device management. For a shared display, select **Requests only** before scanning. Changing permissions replaces the previous code. Request-only displays have larger tiles and request controls; the Worker rejects stock, shopping and administrative changes. Scan with iPhone Camera, tap the link and choose **Join household** within 15 minutes, or open **Have an invitation code?** and enter it manually. The QR is generated locally. Keep it private. Each code works once. Devices are named automatically; use **Rename** or **Revoke** in Household access.

Private browsing can lose enrollment and unsynced changes. On iPhone, open the site in a regular Safari tab, choose **Share → Add to Home Screen**, enable **Open as Web App** if offered, and sign in from the icon. Without email recovery, keep at least one full-access browser enrolled.

### Log out

Choose **Household access → Log out**, or **Log out** beside search on a requests-only display. Connect and sync pending changes first. Logging out ends Stockroom access for this browser, including its other tabs, and cancels its unused invitations. Other Stockroom browsers remain enrolled. On a configured HTTPS origin, Stockroom then [logs you out of all Cloudflare Access applications](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/#log-out-as-a-user) and returns to the signed-out screen. You can sign in again immediately. Without email recovery, enroll another full member before logging out of the last full-access browser.

The loopback preview cannot be opened from another physical device. A real phone or pinned display needs a shared HTTPS origin. This repository has a local-only database placeholder, no production bootstrap and no deployment configuration for a real household. Do not expose the local preview or enable `LOCAL_DEMO` on a public service.

## Try a trip

1. Tap **Paper towels** to request two rolls. Tap again to edit, add a note or cancel. **Undo** reverses your browser's latest available change, provided later work hasn't superseded it. Press `/` to search by name, alias or code.
2. In **Requests** beside the grid, choose **I took 2 rolls** only after picking them up. This deducts both rolls from stock and fulfills the request. Choose **Quantity** for a partial pickup. On a phone, tap the request count in the header to open the list. **Not found** can record a confirmed zero or flag an uncertain count for checking without changing the physical count. Scroll down the request list for verification and unrequested retrievals.
3. Open **Shopping** from the header. Close it to return to the same place in the grid. With four rolls, two requested, a reorder point of three and a target of twelve, the projected reserve is two both before and after retrieval, so the preferred store suggests one twelve-pack.
4. Add it to the cart. Only **Confirm checkout** records a purchase. The reserve becomes fourteen, but only two rolls are on the shelf. **Put all away** raises stock to fourteen. Alternatively, split a purchase between requests, other home use and the shelf. Only the shelf portion increases stock.

To start over without recording a pickup, choose **Cancel** beside one request or **Clear requests** and confirm. Both members and displays can do this. Clearing affects only open requests, never counts or purchases. If another browser changes the list before the clear syncs, nothing is cleared and you can review the updated list. Tap the pending count to inspect unsent actions.

Projected reserve is physical units minus requests plus unallocated purchases. At or below the reorder point, suggestions round up to whole packs to reach the target. Alternate stores share the same stock. Partial top-ups above the reorder point are optional for the current shopping session. The cart is local to the browser; confirmed purchases are shared. Unknown or uncertain counts require verification rather than an automatic order.

## Stockroom, Catalog and Review

**Stockroom** shows tracked products, including empty shelves. **Catalog** searches all products, including archived ones. **Review** starts with undecided products that have shelf evidence or a purchase in the past six months, excluding the refrigerator and freezer. Shelf evidence comes first. **Show all undecided** includes older, cold and deferred products. A receipt or photograph is never a stock count.

Choose **We have this** to record presence without a number, **We're out of this** to confirm zero, **Don't track this** to keep the product only in Catalog, or **Not sure** to defer. Use **Undo** to reverse a choice, or change tracking later in Catalog. Removing a product from tracking keeps its count and settings but stops suggestions. Resolve requests and purchases first. Requests-only displays see tracked products and cannot change these decisions.

**Count type** accepts exact counts, minimums, estimates, plenty, low, in stock, out or unknown. A pickup reduces a numeric estimate or minimum without making it exact. When the estimate or minimum is exhausted, or only a qualitative status was known, the remainder is unknown, not zero. Putting away a purchase with no numeric starting count establishes a minimum. **I'm not sure** flags an existing observation for verification rather than replacing it.

To make products interchangeable, give them the same **Interchangeable group** and smallest counting unit. Keep one reorder rule in the group. Shopping pools tracked stock, requests and unshelved purchases only for that group; multiple rules or an uncertain count prevent automatic suggestions. Each variant retains its own photo, packaging and stock. Choose **Use substitute** on a request and confirm which product you actually took.

Use **Add item** to enter a Costco URL or item number, choose a photo, or read a barcode from a picture. The app checks for matches in the household, not an external catalog. Confirm the code and package size yourself. UPC/EAN and Costco numbers are independent strings. You can save a photo alone and finish the details later.

Start with the package you buy and choose **Subdivide unit**. Leave **Package** as item, set **Smaller unit** to carton and **Contains** to 6. The defaults request cartons and buy whole items. A saved count of 9 stays 9 cartons (1 item and 3 loose cartons), not 9 packages. Subdivide again for more levels: an item can contain 5 packs, each containing 6 rolls.

Review the saved count, request quantity, reorder settings and alternate pack sizes in the new units before confirming. If the old count actually represented whole packages, recount after saving. Sync pending work, remove the item from the cart, resolve requests and put away purchases first. Changes sent later using the old units require review.

You can also start with the smallest unit and choose **+ Add larger unit**. **Initial inventory** (**Count** on phones) shows only uncounted items. With six rolls per pack and five packs per case, enter one full case, two additional packs and three loose rolls for 45 rolls. **Count zero** records an empty shelf; **Skip** leaves the count unknown.

Choose **Refrigerator** or **Freezer** in an item's category to separate cold storage from pantry goods. Changing categories does not change counts or shopping rules.

Leave **Reorder at** and **Target** blank to disable automatic suggestions. Those items appear in Shopping when requested or searched for. To hide an item without losing its photo or count, open its pencil and choose **Archive item**. Resolve requests and put away purchases first. Use **Archived** at the end of the shelf filters to restore it, even after Undo expires.

## Offline use and recovery

Wait for **Saved offline** and **0 pending** before disconnecting. The service worker caches the app and resized photos. IndexedDB stores the most recent household state, queued actions and pending JPEGs. The app retries on open, focus, reconnect and every 20 seconds while visible. Device enrollment and access management need a connection. A disconnected device cannot see other shoppers' changes or be remotely wiped. Use trusted browser profiles and avoid private browsing for persistent use.

**Preparing offline access** is normal while photos are cached. If the cache fails, tap the warning to retry. If an older app asks for an update, close all Stockroom tabs and reopen online without clearing site data. The updated app reads the existing pending queue.

Each action has a stable ID. D1 records the event and updates the household snapshot in one conditional SQLite statement. Retries return current state without applying the action twice. An offline retrieval still deducts units after cancellation but never closes a replacement request. Newer counts or insufficient stock leave a visible conflict. Review the original action, reconcile the physical count and any remaining request, then dismiss it. Do not clear browser data while changes are pending.

If your enrollment expires but browser storage survives, pair again with full access. Changes from the old enrollment appear under **Review conflict** and are not replayed automatically. Check the current inventory and re-enter only missing work before dismissing them.

**Household access → Export inventory & photos** downloads a ZIP of the current lists, settings and attached JPEGs. It is not a database backup or automatic restore. Keep exports, browser data, invitations and local Wrangler state private. D1 retains the event history; the shared snapshot keeps up to 25 reversible changes within a 400 KB undo budget. Large changes can shorten that history. Checkout and bulk put-away handle up to 200 lines per batch. Superseded photos are not automatically removed.

## Private catalog import

After deploying the updated app, sync all browsers, finish carts and export the household first. On a full member device, choose **Catalog → Import catalog** and select one private JSON file and its referenced JPEGs together. Check the local summary before **Apply import**. A changed household revision requires a fresh preview. The import is not an undoable action. The static sample site cannot import files.

Use a JSON array with one record per product. Supply a `name` and either a `costco` digit string (keep leading zeros) or `costco: ""` and a stable `sourceId`. Optional fields are `category`, `spec`, `lastPurchase` (`YYYY-MM-DD`), `receipts` (number of distinct receipts, not units), `shelf` (short observation), and `photoFile` (selected JPEG filename, at most 512,000 bytes) or `photo` (existing D1 photo UUID). Do not include transaction records, stock or credentials.

New products enter Review unless `catalogOnly: true`. To move a legacy imported placeholder into Review or Catalog only, include `placeholderVersion` from the original import or enrichment, **not** a newly read item version. Omit it for manually created products. Counts, edits, rules, open work, archived items and prior review decisions are protected. Reapplying the same file does not duplicate products or photos. Corrected import metadata can update source-managed fields, not household overrides. Ambiguous matches are rejected. Keep private files and exports out of the repository.

## Private deployment

Use a dedicated Worker and a new D1 database. Keep their configuration in ignored `.wrangler/production.json`, not the local `wrangler.jsonc`. Set `main` to `../worker.ts`, `assets.directory` to `../dist`, `assets.run_worker_first` to `["/api/*"]`, and use the local compatibility date. Bind the new database as `DB` with `migrations_dir` set to `../migrations`. Omit R2 and all local flags. Build with `npm run build`, apply `npx wrangler d1 migrations apply DB --remote --config .wrangler/production.json`, then run `npx wrangler deploy --config .wrangler/production.json`.

For the first browser only, run `node scripts/invite-owner.mjs | pbcopy` on a trusted Mac signed into Wrangler. Paste into **One-time invitation code** on the deployed site and choose **Join household** within 15 minutes. Only the code digest is sent to D1. The command refuses to issue another code while an invitation is active or a browser is enrolled. Use **Household access** for subsequent browsers.

**Before merging or deploying this update**, apply D1 migrations through `0005_pairing_quota.sql`. The migrations keep the original devices table and pairing inserts compatible with the previous Worker. Existing browsers renew on their first authenticated state refresh after deployment; their existing cookie deadlines still apply until then. Let outstanding invitations from the previous Worker expire (15 minutes) before relying on issuer revocation. New invitations are revoked with their issuer; already enrolled browsers remain independent.

**Operator recovery:** First try email sign-in or another full browser. If all full browsers are inaccessible and email is unavailable, the database operator must verify the household and back up D1 before continuing. In the private D1 console for that household, revoke all browser access by clearing `pairing` and then `devices` (delete rows, not tables). This signs out every browser and cancels outstanding invitations. Do not clear the household, events, photos, or browser storage. Confirm the devices list is empty, then run the first-browser procedure above. Re-enroll the other browsers and reconcile pending work from their previous enrollments.

Enrollment, offline actions and cached data are specific to each hostname. When adding a custom domain, keep the previous address working. Sync pending changes there, create an invitation and enter its code on the new site. The QR opens the hostname that issued it.

### Optional passkey and email sign-in

The existing `0003_sign_in.sql` configuration supports both methods. In Cloudflare Zero Trust, use a **Self-hosted** Access application protecting only `your-host/api/email`, not the whole site or `/api/*`. Enable [Passkeys](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/passkeys/) and **One-time PIN**, use a short Access session (15 minutes), and add a single **Allow** policy with **Include → Emails** listing individual full members. Do not allow a whole email domain, bypass rules or service tokens. Cloudflare handles both methods; Stockroom receives the same signed identity and creates a revocable browser enrollment.

In the private D1 console, set `INSERT INTO email_login (origin,issuer,audience) VALUES ('https://your-host','https://your-team.cloudflareaccess.com','your-application-AUD');` using the exact origin and issuer without trailing slashes. The Worker verifies the signed identity, issuer, application audience and expiry. Access is the sole email allowlist. Do not reuse the application for any other purpose or put member addresses in source, build variables or previews.

To change who can sign in, edit that application's **Policies → Allow → Include → Emails** and save. Adding a member needs no deploy. When removing someone, also revoke their Access session and use **Household access → Revoke** for their enrolled browsers. Active browsers renew their one-year cookie and server deadline on a successful state refresh at most once per day. Revocation takes effect on the next connection; it cannot erase existing offline copies.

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

1. Outside Builds, create a new D1 database for this branch and apply the reviewed migrations to it. Configure a separate Access application at the exact preview hostname’s `/api/email` with passkeys, email PIN and only the approved individual emails. Add that origin and its own issuer and audience to the new database's `email_login` as above. Run `CREATE TABLE preview_site (origin TEXT PRIMARY KEY REFERENCES email_login(origin), ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1)));` and insert just the approved origin, leaving `ready` at zero.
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

The browser check builds the app and runs isolated Wrangler storage on port 8795. It exercises desktop and touch-sized WebKit views, display permissions, offline reloads, retries, conflicts, checkout, split allocation and cached photos. It does not replace testing camera capture, pinned-page sessions and sleep/wake on actual devices.
