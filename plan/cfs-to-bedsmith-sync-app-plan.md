# CFS → The Bed Smith import tool: app plan

_9 Dec 2026, cleaned up 22 Dec 2026. Claude Code is building the app. This file covers **the app itself**: setup, login, screens, hosting._

**How products, options, fabrics, photos and collections are imported is in `new-brand-import-plan.md`** (the BedSmithImporter root folder, and `claude/new-brand-import-plan.md` in the Claude project). If the two ever differ, that file wins.

## In one line
The team uploads a brand's CFS files. The tool turns them into Bed Smith products, shows a preview, then creates them in The Bed Smith as drafts, along with their fabrics, collections and metafields.

## Based on the variant sync tool
The variant sync tool (`Shopify Custom Apps\variant-sync-tool`) already does much of this for Urban Deco in its **"Import new brand"** feature. The new tool copies its setup and reuses its proven parts:

| Part | Variant sync tool (Urban Deco) | New tool (Bed Smith) |
|---|---|---|
| Language and app | Node.js + Express, a stand-alone web page | Node.js + Express, but **opened inside Shopify admin** (embedded app) |
| Shopify connection | Partner Dashboard app, "Connect to Shopify" login | **A new Partner app for The Bed Smith** (its own key). No separate login: Shopify signs the team in |
| Hosting | Render | Its own Render service (e.g. `bedsmith-import`) |
| Shopify requests | `utils/shopifyGql.js` (waits and retries when Shopify is busy) | Copied as is |
| CFS products | Downloads the export by brand, with upload as a backup | **The team uploads the CFS files.** Fetching the export by brand ID (`shopifyPrdCsvExportByBrand.php?brand=<id>`) can be added later as a shortcut |
| Run log, Stop, Undo | `utils/undoLog.js`, run records, CSV log | Copied, then extended to cover fabrics, sample variants, the Fabric range and collections |
| Saved settings | Shop metafield (survives Render restarts) | Same. Holds each brand's setup answers |
| Going live | Drafts → "Set selected to Active", collections → "Publish selected" | Same |

**Why a separate tool rather than adding Bed Smith to the existing one:**
- The existing tool is tied to one store (Urban Deco) through its login and settings.
- Its import has Urban Deco rules built in: the "Default" colour fix, colour sibling pages, Image Sync and stock rules.
- Keeping them apart means a mistake can never touch Urban Deco.

## Inside Shopify admin (embedded app)
The tool opens under **Apps → Bed Smith Import**.

- **App settings:** `embedded = true` in `shopify.app.toml`. The variant sync tool has `false`.
- **Login:** there's no "Connect to Shopify" button. When a staff member opens the app, Shopify passes it a short-lived proof of who they are. The server swaps that proof once for the store's permanent access key ("token exchange") and keeps the key in Render's settings.
  - Only people with access to The Bed Smith admin can open the tool.
- **App Bridge** (Shopify's helper script) is loaded on every page. It gives:
  - the app's menu in the admin sidebar (Import brand, Fabrics, Collections, Review, Runs)
  - Shopify-style pop-up messages and confirm boxes
  - links that open products and collections in the admin
- **Look and feel:** Shopify's own components (Polaris), so the tool looks like part of the admin.
- **Security:** the server checks that every request comes from Shopify, and tells the browser the app may only be shown inside Shopify admin.
- **Long jobs** run on the server with live progress. Closing the tab doesn't stop a running job, and the Runs page shows how it ended.
- **Installing:** in the Partner Dashboard, distribution is **custom, for thebedsmith.uk only**. It never goes on the Shopify App Store.
- **Permissions:**
  - products, files and publishing
  - metaobjects and metaobject definitions (fabrics and fabric ranges)
  - collections (online store navigation)
  - locations (read)

## The screens
1. **Import brand:** upload the CFS files. The tool shows which it recognised, and the product and choice counts.
2. **Brand setup:** what each group of choices becomes, the store names, and any size questions. Approved once per brand and saved.
3. **Fabrics:** every fabric the brand uses: new, already in the store, or missing a photo. The app fills in the photo, family, colour and colour group; the team confirms or corrects them. Photos can be added by hand here if the app can't get them.
4. **Preview** (nothing is written yet):
   - One row per product: options, variant count, price range, photo count, and the collections it will join.
   - Warnings, and the list of add-ons made free by the same-price rule.
   - Click a row to see every variant, price and detail field.
   - Untick products you don't want. Download the preview as a CSV.
5. **Create:** dry run first, then live, as drafts. Stop and Undo available.
6. **Collections:** the brand's CFS ranges with the count check. Created unpublished.
7. **Review and go live:** tick each product as checked, then "Set selected to Active" and "Publish selected collections".
8. **Update an existing brand** (manual button): upload fresh CFS files and see what changed: new products, prices, dropped products, new fabrics, delivery times. You choose what to apply. Dropped products become drafts and are never deleted.
9. **Runs:** every run, how it ended, and Undo.

## Already set up on The Bed Smith
- **Fabric** and **Fabric range** metaobject definitions, with storefront access.
- Fabric family accepts any name.
- All `details` and `mattress` product fields. Mattress type includes "Foam".
- MA Living, live: 72 products, 50 fabrics, 50 free samples, 7 collections.
- Currency GBP and timezone London. (Country is still India; see the move-to-live checklist.)

## Build order
1. **Swatch test:** check the app can read swatch photos from a CFS product page.
2. **v1, the skeleton:** embedded Partner app with the token-exchange login, App Bridge menu, Polaris pages, hosted on Render. Copy over the Shopify request helper and the run log.
3. **v2, reading and preview:** file upload, brand setup screen and preview. Nothing is written. **Must match the live MA Living products before moving on.**
4. **v3, creating:** fabrics, samples, Fabric range, products (drafts) and collections, with Undo for all of them. First real run: one Bed Monkey product of each type.
5. **v4:** "Update an existing brand", plus a tool for filling or changing metafields in bulk.

## Decisions so far
- The team uploads plain CFS files. Nobody prepares or edits a file for the app.
- Prices are the same as CFS. Stock isn't tracked.
- Photos come from the Shopify export's links.
- Fabrics are created by the app, and the team confirms them on screen.
- CFS ranges become collections, exactly as many as are active in CFS.
- No hand-edited fields yet, so the tool can update everything.
- Runs are manual only.
- The app never touches theme files.
