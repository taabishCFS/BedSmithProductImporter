# New brand import plan (The Bed Smith)

_22 Dec 2026. For Claude Code. This is the main plan for importing any CFS brand into thebedsmith.uk. The live MA Living products are the model; Bed Monkey (CFS brand 384) is the first new brand and the test case. This file covers how products, fabrics and collections are imported. `cfs-to-bedsmith-sync-app-plan.md` covers the app itself (setup, screens, hosting). If they ever differ, follow this file._

## The goal
Any CFS brand goes in the way MA Living did: **Size is the first and main option**, paid choices are the next options, fabrics are a separate free choice, details fill the store's fields, and everything starts as a draft.

**Never write one brand's bases, sizes, fabrics or prices into the code.** Read them from the files.

**Only use files the team already has.** They are the plain CFS exports, uploaded exactly as downloaded. The app must never need a file that someone has to make, edit, rename or fill in. Anything the exports don't say is worked out by the app or asked on screen, once per brand.

## 1. Files the team uploads

| File | Needed? | Used for |
|---|---|---|
| **Shopify export** for the brand (`shopify_export-<brand>-<id>-….csv`) | **Yes** | Everything about the products: sizes, choices, prices, fabrics, descriptions, photos, SKUs, range name |
| **Ranges export** (`ranges_export_<date>.csv`) | **Yes, for collections** | Collection names, web addresses and photos |
| **CFS options file** (e.g. `Divan Beds 1 Options.csv`, `BedFrames rauch type 2.csv`) | Optional, any number | Which size each add-on price belongs to. Saves the team a few questions |
| CFS Product, Variant and Gallery files | Not needed | The Shopify export already has all of this, gallery photos included. If uploaded, say "not needed" and carry on. Never show an error |

**Rules for uploads**
- One upload box that takes several files at once.
- **Recognise each file by its columns, never its name.** Names vary: "Divan Beds 1 Options", "BedFrames rauch type 2", "BedFrames Varient". An options file has `iProAttrParentId`, `headerTxt` and `iProAttrId`.
- Read the brand from the export (`Vendor`, and the ID in the file name if it's there) and find its ranges by `Brand Name`.
- An options file usually covers only part of a brand (17 of 72 MA Living products, 25 of 147 Bed Monkey). That's normal, not an error.
- Join options to products on `iProduct Id` = `Internal Product ID`. **Never join by name**: the MA Living Variant file calls "Athina Beige Fabric Bed…" "Athina Button-Tufted Upholstered Bed Frame".
- Files may be UTF-8 or Windows-1252.

## 2. How to read the Shopify export
The export puts every choice in one list under "Size" (`Option2`): sizes, bases, headboards, then fabrics. Ignore `Option1` (Color).

1. **Sizes** are the first rows, each at its full price.
2. **Paid add-ons** come next. Each row holds only the extra cost, normally one row per size in size order.
3. **Free choices are not £0.** They show the first size's price (e.g. £179.99). An add-on or fabric priced the same as the first size is **free**. Never apply this to the size rows. If the options file has a price for it, use that instead. **The preview must list every add-on that was made free by this rule** (choice, size, price shown in the export), so the team can spot a real add-on that happens to cost the same as the first size. Fabrics can be shown as one line: "54 fabrics, all free".
4. The last number in `Variant SKU` is the CFS ID of that row. For size rows, it's the size ID that the options file's `iProAttrParentId` points to.

### Matching add-on prices to sizes
Try these in order:

1. **An options file covers the product:** match by `iProAttrParentId` (a comma list, sometimes with spaces).
2. **An options file covers another product of the brand with the same sizes, choices and prices:** use that match. This settles the 4-drawer base for all 47 Bed Monkey divans.
3. **Same number of prices as sizes:** use them in size order.
4. **One price, and it's free:** applies to every size.
5. **Anything else: ask on the setup screen** with tick boxes. "4-drawer base has 4 prices for 5 sizes. Which sizes is it sold in?" The ticks must equal the number of prices, or be any number when there is only one price. Ask once per choice, size list and number of prices (4 questions for all of MA Living), show which ranges it covers so the team can split one out, then remember it.

Never guess in step 5. A single price can mean one size or all of them: in MA Living, "2 Drawer" (£110) is 3ft only, but "Floor Standing Headboard" (£88) is every size.

No price for a size means it isn't sold in that size: don't create that variant.

## 3. Turning choices into options
1. **Size** is always option 1. Keep the CFS names: 3ft Single, 4ft Small Double, 4ft 6in Double, 5ft King Size, 6ft Queen Size.
2. Any group with a paid choice becomes an option (Base, Headboard, Fitting, Extras). Its free choices stay in it at +£0.
3. A fabric group that is all free is **not** an option. It goes in the brand's Fabric range (section 5). If any fabric has a price, stop and ask.
4. Shopify allows 3 options. If a brand has more paid groups, suggest combining two (as with MA Living "Extras") and ask.
5. Variant price = size price + each chosen add-on. Same prices as CFS, no markup.
6. Don't add a "Standard base" unless the brand's data has one.

### Brand setup screen (one check per brand)
Before the preview, show each group found, what it will become, the store name for each choice, and any size questions from section 2. Group names come from the options file (`headerTxt`). Without one, work them out: a free "without…" or "Strutted" choice starts a new group, and fabrics are the long run of free choices at the end. The team can change it and approves it. Save it per brand. On later runs, ask only if CFS has added something new.

Suggested names, so brands match:

| CFS name | Store name |
|---|---|
| without Ottoman | Standard base |
| with Manual Ottoman | Manual ottoman |
| with Adjustable | Adjustable base |
| Divan Base with 2 Drawer / 4 Drawer, with 2 Drawer / 4 Drawer | 2-drawer base / 4-drawer base |
| Side Ottoman Base, with Side Lift Ottoman | Side lift ottoman |
| with End Lift Ottoman, Bottom Ottoman Base | End lift ottoman (Bottom: confirm with supplier) |
| Electric Ottoman Base, with Electric Ottoman | Electric ottoman |
| Floating Base | Floating base |
| Strutted / Floor Standing / Wing Floor Standing | Strutted / Floor standing / Winged floor standing |
| Matching Footend and Winged Headboard (two groups) | One "Extras" option: No extras / Matching footend / Winged headboard / Footend + winged headboard |

## 4. Product fields

| Store field | From |
|---|---|
| Title, handle, description, vendor | Export, unchanged |
| SEO title and description | Export |
| Product type | Bed / Headboard / Mattress |
| Photos | `Image Src`, in `Image Position` order. Check each link loads |
| SKU | `UD-<product ID>-<size ID>-<add-on ID>…`, using the add-on ID for that size. E.g. `UD-1285877-17525638-17525985-17526008` |
| Stock | Not tracked (the export says "track, 0 in stock", which would show everything as sold out) |
| `details.fabric_range` | Brand handle, e.g. `bed-monkey`. Leave empty on mattresses |
| `details.key_points` | `bulletpoint1–6`, **one list item each** |
| `details.size_dimensions` | `Dimension Details`, one line per size: `3ft Single = W 90cm × D 190cm`. If it has only size names, leave it empty |
| `details.materials` | Lines: Material / Finish / Care |
| `details.delivery_lead_time` | `vNotificationTitle`: "2-3 Weeks" → "2–3 weeks" |
| `details.delivery_note` | "Assembly = Flat packed, assembly required" or "Assembly = Arrives assembled", based on `assembly required` |

Empty means empty: never write placeholder text.

**Tags:** keep the export's tags (they include the range name) and add:

| Tag | When |
|---|---|
| `type-bed` / `type-headboard` / `type-mattress` | Always, one of them |
| `size-single`, `size-small-double`, `size-double`, `size-king`, `size-super-king` | For each size the product has (6ft Queen Size = `size-super-king`) |
| `bed-divan` | Divan beds |
| `bed-ottoman` | Beds with any ottoman base |
| `mattress-pocket-sprung`, `mattress-memory-foam`, `mattress-foam`, `mattress-hybrid`, `mattress-open-coil` | Mattresses, by type |

**Optional, team to approve:** the store's Upholstered, Wingback, Buttoned and Panelled Beds collections are empty because nothing has their tags (`style-upholstered`, `style-wingback`, `style-buttoned`, `style-panelled`). The app could suggest these from the title and material. Use them on **beds only**, or headboards would appear in bed collections.

## 5. Fabrics (once per brand, before the products)
1. Create a **Fabric** entry per fabric: handle `<brand>-<name>`, name exactly as CFS writes it (orders must match the supplier), family, colour, colour group, swatch photo. Leave `description` empty: CFS has none, all 50 MA Living fabrics are empty, and the fabric picker copes with it.
2. Create the brand's **Fabric range** entry (handle = brand handle) listing them all.
3. Add each fabric as a variant on the existing **Free fabric sample** product (handle `fabric-sample`): £0, not tracked, SKU `SAMPLE-<NAME>`. Then link it in the fabric's `sample_variant`. All 50 MA Living fabrics have this. **Only add variants; never rebuild this product.** It has 50 variants now and 104 after Bed Monkey. Shopify's limit is 2,048: warn above 1,800.
4. If two brands share a fabric name, stop and ask: names on the sample product must be unique.
5. **Swatch photos: the app gets them itself.** They aren't in the exports, but every CFS product page shows all the brand's swatches, each photo labelled with the fabric name. Open one product page per brand (find it through the CFS search, because page addresses don't always match the product name) and read the links. Test this early. If the app can't reach the page, the team adds the missing photos on the Fabrics page.
6. **Family, colour and colour group: the app suggests, the team confirms** on the Fabrics page. Colour comes from the swatch photo. Family is the word shared by several fabrics, not always the first ("Dove Carina Linen" = Carina).

## 6. Mattresses (new product type)
- Option: Size only. No fabric range.
- `mattress.firmness`: Soft = 3, Medium = 5, Firm = 8. From `comfort` in the export. The team can adjust each one on screen. Show a note when the description disagrees, e.g. CFS says Medium but the text says firm.
- `mattress.type`: Pocket sprung, Memory foam, **Foam** (added to the store 22 Dec 2026), Hybrid, Natural, Open coil. Suggest it from `Mapped Categories`: Hybrid Mattresses, then Foam Mattress, then Pocket Spring Mattress. If none fits (e.g. Orthopedic Mattress only), ask.
- `mattress.features`, `cooling`, `low_motion`: suggest from the text, and the team confirms. Never fill `sleep_positions`, `suitable_beds` or `feel_by_weight` by guessing.

## 7. Collections (required for every brand)
Creating the collections is part of the import, not an optional extra. **The store must end up with exactly the brand's active CFS ranges: none missing, none added.** MA Living is the model: 7 active ranges in CFS, 7 collections in the store.

**From the ranges export** (`ranges_export_<date>.csv`), take rows where `iBrandId` = the brand and `eStatus` = `Active`. Skip every other status (Inactive, Display, Trade). The file covers all brands (6,015 ranges), so always filter by brand first.

| Collection | From |
|---|---|
| Title | `vTitle`, unchanged |
| Handle | `vRangeURL`, unchanged. Never build it from the title: "Bed Monkey 3 PC Floor Standing Headboards" is `bed-monkey-3pc-floor-standing-headboards` |
| Products | Automatic, with one rule: product tag = `vTitle`. New products then join by themselves |
| Description | `tDescription`. Empty in CFS = empty in the store |
| SEO title and description | `tMetaTitle`, `vMetaDescription`. Treat a value of only spaces as empty |
| Photo | `https://images.choicefurnituresuperstore.co.uk/images/{brandId}/{size}-{vImage}`. Try sizes 4 and 3 and use the larger one that loads. Encode characters such as `&` in the file name. Alt text = title |
| `cfs.range_id` metafield | `iRangeId` |
| Sales channel | Online Store. Unpublished until the team approves, then published |

**Finding existing ones:** by `cfs.range_id`, then by handle. The 7 MA Living collections have no `cfs.range_id` yet: match them by handle and add it. Never create a second copy.

**Count check.** Show this before creating and again after. If anything differs, stop and say which range:
1. Active ranges in CFS = collections in the store for that brand.
2. Every product's `Mapped Range Name` is one of those ranges, and is also in the product's tags.
3. Products in each collection = products with that range in the Shopify export (drafts count).

A range with no products: show it and ask. A product whose range is missing or inactive: warn, and don't make up a collection.

**Bed Monkey must give exactly these 6:**

| CFS range ID | Collection | Handle | Products |
|---|---|---|---|
| 14308 | Bed Monkey Fabric Bed | `bed-monkey-fabric-bed` | 5 |
| 14311 | Bed Monkey Divan Bed | `bed-monkey-divan-bed` | 47 |
| 14313 | Bed Monkey Floor Standing Headboards | `bed-monkey-floor-standing-headboards` | 35 |
| 14314 | Bed Monkey Floor Standing Wingback Headboards | `bed-monkey-floor-standing-wingback-headboards` | 24 |
| 14318 | Bed Monkey 3 PC Floor Standing Headboards | `bed-monkey-3pc-floor-standing-headboards` | 6 |
| 14320 | Bed Monkey Mattress | `bed-monkey-mattress` | 30 |
| | **Total** | | **147** |

**MA Living, already in the store (use as the check):** Bedframes 17, Mix & Match 12, Washington 12, New York 12, Chicago 12, Signature 4, Dalton 3 = 72 products.

**Category collections** (All Beds, Divan Beds, 5ft King Size Beds and so on) are separate and fill themselves from the tags. Don't create, edit or count them here.

## 8. Order of work for each brand
_Before building the rest, test reading swatch photos from a CFS product page (section 5). It's the most fragile part._

1. Upload the CFS files. Show which were recognised, and the product and choice counts.
2. Brand setup screen: the team approves the options and names, and answers any size questions.
3. Fabrics page: the team checks photos, families and colours. Nothing is written yet.
4. Preview with warnings. Nothing is written yet.
5. Dry run, then the first live run: the brand's fabrics, samples and Fabric range, then **one product of each type** as a draft. The team checks them in the store.
6. Create the rest as **drafts**, then collections (unpublished).
7. The team reviews, then sets products active and publishes collections.

**Running it again** must update, never duplicate: find existing products by the CFS product ID in the SKU (`UD-<id>-`), and variants by SKU, then by option names. (6 MA Living headboards still have old text SKUs such as `UD-1285377-17512929-STRUTT`.) Dropped products become drafts and are never deleted. Keep Stop, Undo and the run log.

**Undo** covers everything a run did, not just products. The run log records each thing as it's created, so Undo also works after a run that failed halfway.
- It removes only what **that run created**, in this order: products, collections, the Fabric range entry, sample variants on Free fabric sample, then Fabric entries.
- It puts back the old values of anything the run updated.
- It never touches anything that was there before. MA Living's 50 fabrics and 50 sample variants must still be there, and still linked.
- If a fabric or sample from that run is now used by something else (another product, or an order), keep it and tell the team.
- Show the list and ask for a yes before removing anything.

**Warnings in the preview:** no measurements, only one photo, broken photo link, a bigger size with a cheaper add-on, a title that includes something also sold as an add-on ("Winged"), missing price rows, add-ons made free by the same-price rule, already in the store.

**Theme:** the importer never touches theme files.

## 9. Bed Monkey (brand 384)
147 products, **2,563 variants**.

| Range | Products | Options | Variants each | Price range |
|---|---|---|---|---|
| Bed Monkey Divan Bed | 47 | Size (4) × Base (6) × Headboard (2) | 46 | £245.99–£1,477.99 |
| Bed Monkey Fabric Bed | 5 | Size (3) × Headboard (2) | 6 | £769.99–£1,266.99 |
| Bed Monkey Floor Standing Headboards | 35 | Size (4) | 4 | £179.99–£349.99 |
| Bed Monkey Floor Standing Wingback Headboards | 24 | Size (4) | 4 | £309.99–£529.99 |
| Bed Monkey 3 PC Floor Standing Headboards | 6 | Size (3) | 3 | £509.99–£859.99 |
| Bed Monkey Mattress | 30 | Size (3 or 4) | 3 or 4 | £179.99–£1,149.99 |

Add-on prices for divans:

| | 3ft | 4ft 6in | 5ft | 6ft |
|---|---|---|---|---|
| 2-drawer | £66 | £66 | £66 | £66 |
| 4-drawer | **not sold** | £132 | £132 | £132 |
| Side lift / End lift | £220 | £264 | £330 | £396 |
| Electric | £770 | £814 | £880 | £946 |
| Floating | £88 | £110 | £110 | £66 |
| Winged headboard | £132 | £132 | £121 | £132 |

- The options file covers 25 of the 47 divans. The other 22 have the same choices and prices, so step 2 of the size matching covers them (Hannah checked on the CFS site: correct).
- **The only size question for this brand:** the winged headboard on fabric beds has one price (£187) for three sizes. Answer: all three (Penrynn checked on the CFS site).
- There's no standard base. A base must be chosen.
- 54 fabrics, the same on all 117 beds and headboards.
- 112 products have only one photo. The 59 standard and wingback headboards have no measurements. The six ranges have no description.

**Ask the supplier (use the CFS prices until they answer):**
1. Is the 6ft floating base really +£66?
2. Is the 5ft winged headboard really +£121?
3. Four beds already say "Winged Headboard" in the title: Bella, Bellagio, Wycombe, Savoy (fabric bed). Should they offer the paid wing?
4. Does "Bottom Ottoman" mean end lift?

## 10. It's done when
**MA Living is the main test**, because the right answer is already live in the store. Run it as a preview only:
- [ ] Using just the files in the team's `MA living` folder, it gives **72 products and 1,866 variants**, with every option, size and price the same as the live store. (These rules were tested this way on 22 Dec 2026: 72 of 72 matched, with the size questions below answered.)
- [ ] It asks these size questions and no others: Side lift (4ft 6in and 5ft), 2-drawer (3ft), 4-drawer in New York and Chicago (every size except 3ft), Floor standing headboard (all sizes).
- [ ] With the ranges export, it finds the 7 existing collections and creates none.

**Bed Monkey**, using just the files in the team's `Bed Monkey` folder and the ranges export:
- [ ] 147 products, 2,563 variants, 54 fabrics, 6 collections, with the counts and price ranges in sections 7 and 9.
- [ ] No fabric adds to a price. The cheapest Amelia divan is £245.99 and the dearest is £1,477.99.
- [ ] No 3ft divan offers the 4-drawer base.

**Any brand:**
- [ ] It works with the Shopify export and ranges export alone, by asking more size questions.
- [ ] Renaming the files changes nothing. Uploading the Product, Variant or Gallery files does no harm.
- [ ] A made-up brand with a new group name ("Select Legs") works without a code change.
- [ ] Running the same brand twice creates nothing new.
- [ ] Undo after a full run, and after a run stopped halfway, leaves no products, collections, fabrics or sample variants behind from that run. Free fabric sample is back to its original 50 variants, all still linked.
- [ ] The preview lists every add-on made free by the same-price rule.

**MA Living fixes to make with the app's update feature, after approval:**
- All 72 products have their two key points joined into one ("…finish; Flat packed"). They should be separate.
- 6 headboards say "Assembled, assembly required", which contradicts itself.
