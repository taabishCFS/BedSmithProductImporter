# CFS → The Bed Smith import tool: plan

_9 Dec 2026. A plan only; nothing has been built yet._

## In one line
The team picks a CFS brand. The tool fetches its products, turns them into Bed Smith products (sizes, bases, fabrics and details), shows a preview, then creates them in The Bed Smith as drafts, along with their collections and metafields.

## Based on the variant sync tool
The variant sync tool (`Shopify Custom Apps\variant-sync-tool`) already does most of this for Urban Deco in its **"Import new brand"** feature. The new tool copies its setup and reuses its proven parts:

| Part | Variant sync tool (Urban Deco) | New tool (Bed Smith) |
|---|---|---|
| Language and app | Node.js + Express, a stand-alone web page | Node.js + Express, but **opened inside Shopify admin** (an embedded app, shown in a frame in the admin) |
| Shopify connection | Partner Dashboard app, "Connect to Shopify" login | **A new Partner app for The Bed Smith** (its own key), installed on the store. No separate login: Shopify signs the team in |
| Hosting | Render | Its own Render service (e.g. `bedsmith-import`) |
| Shopify requests | `utils/shopifyGql.js` (waits and retries when Shopify is busy) | Copied as is |
| Getting CFS products | `shopifyPrdCsvExportByBrand.php?brand=<id>`: open the page, read the link, download the CSV, with "upload the file instead" as a backup | Copied as is. MA Living = brand **382** |
| CFS feed | `productVariantStockJsonCFS.php?brandId=<id>` (delivery time, stock) | Used for **delivery lead time** only (Bed Smith doesn't track stock) |
| Run log, Stop, Undo | `utils/undoLog.js`, run records, CSV log | Copied as is |
| Brand list | Saved in a shop metafield (survives Render restarts) | Same, in The Bed Smith |
| Collections | Main categories + range, never seasonal or sale names, created unpublished | **CFS ranges only**, from the ranges export (see Collections below) |
| Going live | Drafts → "Set selected to Active", collections → "Publish selected" | Same |

## Inside Shopify admin (embedded app)
The tool opens inside The Bed Smith's Shopify admin, under **Apps → Bed Smith Import**, rather than on its own website. What that changes compared with the variant sync tool:

- **App settings:** `embedded = true` in `shopify.app.toml`. The variant sync tool has `false`.
- **Login:** there's no "Connect to Shopify" button. When a staff member opens the app, Shopify passes it a short-lived proof of who they are. The server swaps that proof once for the store's permanent access key (Shopify calls this "token exchange") and keeps the key in Render's settings.
  - Only people with access to The Bed Smith admin can open the tool.
- **Shopify's helper script:** "App Bridge" is loaded on every page. It gives:
  - the app's menu in the admin sidebar (Import brand, Fabrics, Collections, Review, Runs)
  - Shopify-style pop-up messages and confirm boxes
  - links that open products and collections in the admin
- **Look and feel:** Shopify's own components (Polaris), so the tool looks like part of the admin: tables, buttons, banners, progress bars.
- **Security:** the server checks that every request comes from Shopify, and tells the browser the app may only be shown inside Shopify admin.
- **Long jobs** (creating hundreds of products) still run on the server with live progress, as in the variant sync tool. Closing the admin tab doesn't stop a running job, and the Runs page shows how it ended.
- **Installing:** in the Partner Dashboard, the app's distribution is set to **custom, for thebedsmith.uk only**. That gives an install link, and you install it once. It never goes on the Shopify App Store.
- **Permissions:**
  - products, files and publishing
  - metaobjects and metaobject definitions (fabrics and fabric ranges)
  - collections (online store navigation)
  - locations (read)

**Why a separate tool rather than adding Bed Smith to the existing one:**
- The existing tool is tied to one store (Urban Deco) through its login and settings.
- Its import has Urban Deco rules built in: the "Default" colour fix, colour sibling pages, Image Sync and stock rules.
- Keeping them apart means a mistake can never touch Urban Deco.

## What's new for The Bed Smith (the converter script rules)
This replaces Urban Deco's colour steps. It's today's `ma_living_convert.py`, rewritten in JavaScript:

1. **Sizes:** kept as CFS writes them (3ft Single … 6ft Queen Size).
2. **Bases and add-ons** become real options with their own price: Standard, End lift, Side lift, Electric, 2-drawer, 4-drawer, Manual, Adjustable.
   - Price = size price + add-on price.
   - An add-on price equal to the base price means free.
   - Fewer prices than sizes: the prices go to the first sizes in order, and the rest are free.
   - Nothing is left out. 3ft keeps both 2-drawer and 4-drawer where CFS lists both.
3. **Footend and winged headboard** become one "Extras" option, because Shopify allows only 3 options.
4. **Headboards:** Size × Fitting (Strutted / Floor standing).
5. **Fabrics are not variants:**
   - The tool creates or updates the brand's Fabric entries and its Fabric range.
   - It fills `details.fabric_range` on every product.
6. **Details** go into Bed Smith fields:
   - key points, measurements, materials and care, delivery lead time and assembly
   - type (Bed / Headboard) and tags (`type-bed`, `bed-divan`, `bed-ottoman`, `size-…`)
7. **Prices** are exactly as CFS gives them, with no markup.
8. **Stock** isn't tracked; products are made to order.
9. **SKUs** are built from the two CFS numbers, e.g. `UD-1285366-17512272-17513270` (size + add-on). Each variant can then be traced back to CFS, and a re-import updates the same variant instead of creating a new one.
   - **Change from the script:** the script currently uses text codes like `-ELECTR`. Switch it to the CFS numbers before tomorrow's import.

## The screens (the same flow as "Import new brand")
1. **Brand:** type the brand name or CFS ID. The tool finds it, downloads the export, and shows the product and variant counts.
2. **Preview** (nothing is written yet):
   - One row per product: sizes, bases, variant count, price range, photo count, and the collections it will join.
   - Warnings: no measurements, only 1 photo, already in the store, odd prices.
   - Click a row to see every variant and price, and every detail field.
   - Untick products you don't want. Download the plan as a CSV.
3. **Fabrics:** the brand's fabric list from CFS.
   - Shows which fabrics are new, already exist, or are missing a swatch photo.
   - Creates the Fabric entries and the Fabric range.
4. **Collections:** the brand's CFS ranges, from the ranges export. Created as smart collections (tag = range name), unpublished at first.
5. **Create products:**
   - Dry run first, then live.
   - Created as **draft**, with photos from the CFS links.
   - Added to their collections and published to the Online Store channel (still draft, so not visible).
   - Stop and Undo available.
6. **Review and go live:** tick each product as checked, then "Set selected to Active" and "Publish selected collections".
7. **Update an existing brand** (manual button):
   - Re-reads CFS and shows what's changed: new products, price changes, products CFS dropped, new fabrics, new delivery times.
   - You choose what to apply. Dropped products are set to draft and never deleted.

## Store setup needed first (on The Bed Smith)
- Fabric range metaobject definition (name + list of fabrics).
- Fabric family choices for the new brand's families (Kashmir, Soho, Velvet …).
- Store currency GBP and country UK.
- Product page code for fabric picking (Hidayat uploads it).

## Build order
1. **Tomorrow:** MA Living goes in with the converter script and Shopify's own product import. This proves the rules on real products.
2. **v1:** the app skeleton.
   - Embedded Partner app, installed on The Bed Smith, with the token-exchange login.
   - App Bridge menu and Polaris pages, hosted on Render.
   - Copied from the variant sync tool: the Shopify request helper, the CFS export fetch with the upload backup, and the run log with Undo.
3. **v2:** the Bed Smith converter in JavaScript, plus the preview screen. Tested against the MA Living file, so the results must match the script.
4. **v3:** create products (draft), fabrics and fabric range, collections, review and go live.
5. **v4:** "Update an existing brand", plus a metafields tool for filling or changing fields in bulk.

## Decisions so far
- The setup copies the variant sync tool.
- CFS data comes from the export page and the feed, with file upload as a backup.
- Prices are the same as CFS.
- No hand-edited fields yet, so the tool can update everything.
- Runs are manual only. The team uses it to upload new products, create collections and fill metafields.
- Photos: the export's photo links for now.
- Collections: CFS ranges become collections.
- Fabrics: added by hand once per brand for now; from CFS later.

## Collections = CFS ranges
Each CFS range becomes a Bed Smith collection, using the CFS **ranges export** (`ranges_export_<date>.csv`, one row per range, every brand). MA Living has 7 active ranges, and every one of its 72 products belongs to one:

| CFS range | Products |
|---|---|
| MA Living Bedframes Collection | 17 |
| MA Living Mix & Match Collection | 12 |
| MA Living Washington Collection | 12 |
| MA Living New York Collection | 12 |
| MA Living Chicago Collection | 12 |
| MA Living Signature Collection | 4 |
| MA Living Dalton Collection | 3 |

**Ranges export → collection:**

| Ranges export column | Bed Smith collection |
|---|---|
| `vTitle` | Title |
| `vRangeURL` | Handle (e.g. `ma-living-chicago-collection`) |
| `tDescription` | Description (as written) |
| `vImage` | Collection image: `https://images.choicefurnituresuperstore.co.uk/images/{iBrandId}/{vImage}`, e.g. `…/images/382/1796453378MA-Living-Chicago-Collection.jpg` |
| `tMetaTitle`, `vMetaDescription` | SEO title and description (left empty when CFS has none) |
| `iRangeId` | Collection metafield `cfs.range_id`, so a re-run finds the same collection instead of making a new one |
| `rangeStyle`, `rangeMaterial` | Optional collection metafields, for filters later |
| `eStatus` | Only **Active** ranges are imported |
| `iBrandId` / `Brand Name` | Which brand the range belongs to (MA Living = 382) |

**Which products go in:** a product joins the range named in its `Mapped Range Name`.
- Products already carry the range name as a tag (e.g. "MA Living Chicago Collection").
- So each range collection is a **smart collection with the rule "tag = range name"**. New products join automatically.

**Getting the ranges list:**
- The team **uploads the ranges export** in the app. It isn't fetched from CFS.
- The app shows the brand's ranges: new, already in the store, or inactive (skipped).
- You tick, dry run, then create. They're created unpublished, then "Publish selected collections".

**Store category collections** (beds, divan-beds, ottoman-beds and so on) are separate. Products join them through their type and tags (`type-bed`, `bed-divan`, `bed-ottoman`), so the import doesn't need to do anything for those.

## Photos
For now the import uses the photo links in the CFS export, in their order. The Image Sync gallery feed can be added later.

## Fabrics
- **For now:** added by hand once per brand. That means the Fabric entries with swatch photos, plus the brand's Fabric range.
  - The app has a **Fabrics** page showing every fabric name the brand's products use.
  - For each name it shows which already exist, which are missing, and which have no photo, so nothing gets forgotten.
  - The app fills `details.fabric_range` on every product.
- **Later:** fabrics come from CFS once there's a fabric feed (names, families, swatch photos). The same Fabrics page then creates and updates them automatically.

## Still to confirm
1. The range photo address is built from the brand ID and file name (pattern above), but it hasn't been tested yet. The app checks each image link before using it. A link that doesn't work gives a warning ("no collection photo"), and the collection is still created.
