# Bed Smith Import

Embedded Shopify app (Apps > Bed Smith Import) that imports CFS brands into thebedsmith.uk as drafts.
Plans: `new-brand-import-plan.md` (how products are imported, wins on any difference) and `cfs-to-bedsmith-sync-app-plan.md` (the app itself).

## Status
- v1 skeleton: embedded login (ID token + expiring token exchange), App Bridge menu, Polaris pages, Shopify request helper, run log.
- v2 reading and preview (nothing is written to the store): upload CFS files (recognised by their columns), brand setup with size questions and store names (saved per brand in a shop metafield), preview with warnings, collections count check, plan CSV.
- v3 creating: dry run (reads the store and the CFS page, writes nothing), then create (fabrics + sample variants + Fabric range, draft products, unpublished collections), then "Make drafts active" and "Publish collections" buttons, all with a run log and Undo (Runs page). A live run is only allowed after a dry run with the same scope.
- v4 update an existing brand (Update brand page): compares fresh CFS files with the store and lists new products, prices, new variants, SKUs, titles/descriptions/SEO, tags, details, new fabrics and collections, and products CFS dropped. You tick what to apply. Handles never change; dropped products only become drafts; removed variants and changed option names are reported, not applied. Every run is undoable.
- Fabrics (swatch/colour editing), Collections and Review pages are placeholders. Fabric colour and colour group are left empty for now.

## How a brand is read (lib/cfs)
`csv` (UTF-8 / Windows-1252) > `recognise` > `exportReader` + `optionsFile` > `engine` (groups, size matching, variants, SKUs) > `fields` (type, tags, details) > `ranges` (collections check). No brand's choices, sizes or prices are in the code.

## One-time setup (needs the store owner)
1. Partner Dashboard > Apps > Create app > "Bed Smith Import". Distribution: **Custom**, for thebedsmith.uk only.
2. Put its Client ID in `shopify.app.toml` (`client_id`) and set `application_url` / `redirect_urls` to the Render address.
3. Render: create the service from `render.yaml`, then set `SHOPIFY_API_KEY` and `SHOPIFY_API_SECRET` (never commit them).
4. `shopify app deploy` (pushes the permissions and URLs), then open the install link once for thebedsmith.uk.
5. Open Apps > Bed Smith Import. The Import page should say "Connected to ..." with no missing permissions.

## Run locally
`cp .env.example .env`, fill it in, `npm install`, `npm start`. Pages only log in when opened from Shopify admin (the ID token comes from App Bridge), so use `shopify app dev` for a tunnel.

## Tests
`npm test`. No Shopify account needed.
