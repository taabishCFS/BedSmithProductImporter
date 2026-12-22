"""
Convert a supplier export (CFS/Urban Deco Shopify export, flattened options) into
clean products for The Bed Smith:

  Option1 = Size, Option2 = Base (beds) or Fitting (headboards), Option3 = Extras (only when needed)
  Variant price = size price + add-on price
  Fabric = NOT a variant. Product gets metafield details.fabric_range (e.g. "ma-living");
           the product page reads the fabric list from that range.

Usage: python ma_living_convert.py export.csv out_dir [handle ...]
Writes out_dir/products.json (for API upload), out_dir/shopify_import.csv (for Shopify's importer)
and out_dir/report.txt (anything that needs a human decision).
"""
import sys, re, json, csv, html, os
import pandas as pd

SIZE_MAP = {  # supplier size -> name used in the store (kept as the supplier writes it)
    "3ft single": "3ft Single",
    "4ft small double": "4ft Small Double",
    "4ft 6in double": "4ft 6in Double",
    "5ft king size": "5ft King Size",
    "6ft queen size": "6ft Queen Size",
}
SIZE_TAG = {"3ft Single": "size-single", "4ft Small Double": "size-small-double", "4ft 6in Double": "size-double",
            "5ft King Size": "size-king", "6ft Queen Size": "size-super-king"}

# supplier wording -> (option group, store wording). Group "base" = Option2, "extras" = combined Option3
ADDONS = {
    "without ottoman": ("base", "Standard base"),
    "with manual ottoman": ("base", "Manual ottoman"),
    "with end lift ottoman": ("base", "End lift ottoman"),
    "with side lift ottoman": ("base", "Side lift ottoman"),
    "with electric ottoman": ("base", "Electric ottoman"),
    "with adjustable": ("base", "Adjustable base"),
    "with 2 drawer": ("base", "2-drawer base"),
    "with 4 drawer": ("base", "4-drawer base"),
    "without matching footend": ("footend", None),
    "with matching footend": ("footend", "Matching footend"),
    "without winged headboard": ("winged", None),
    "with winged headboard": ("winged", "Winged headboard"),
    "strutted headboard": ("fitting", "Strutted"),
    "floor standing headboard": ("fitting", "Floor standing"),
}
SKIP_OPTIONS = set()  # nothing is left out
FABRIC_RANGE = {"MA Living": "ma-living"}


def money(x):
    return f"{float(x):.2f}"


def clean_dims(raw, size_rename):
    """'<strong>3ft Single</strong><br>W 93cm x D 190cm x H 138cm<br>...' -> 'Single = W 93cm × D 190cm × H 138cm'"""
    if not isinstance(raw, str):
        return ""
    txt = re.sub(r"<br\s*/?>", "\n", raw)
    txt = html.unescape(re.sub(r"<[^>]+>", "", txt))
    lines = [l.strip() for l in txt.splitlines() if l.strip()]
    out, name = [], None
    for l in lines:
        if l.lower() in SIZE_MAP:
            name = SIZE_MAP[l.lower()]
        elif name and re.search(r"\d", l):
            out.append(f"{name} = {l.replace(' x ', ' × ')}")
            name = None
    return "\n".join(out)  # sizes with no measurements are dropped (empty = hidden)


def convert(df, handles=None):
    df = df.copy()
    df["Handle"] = df["Handle"].ffill()
    products, report = [], []
    for handle, sub in df.groupby("Handle", sort=False):
        if handles and handle not in handles:
            continue
        head = sub[sub["Title"].notna()].iloc[0]
        vals = sub["Option2 Value"].tolist()
        prices = sub["Variant Price"].astype(float).tolist()
        skus = sub["Variant SKU"].tolist()

        # 1) sizes = leading rows whose value is a size
        sizes = []
        for v, p, s in zip(vals, prices, skus):
            if v.lower() in SIZE_MAP:
                sizes.append({"name": SIZE_MAP[v.lower()], "price": p, "sku": s})
        base_price = sizes[0]["price"]
        size_names = [x["name"] for x in sizes]

        # 2) add-on rows, grouped in order; rows map onto sizes in order
        groups = {}
        for v, p, s in zip(vals, prices, skus):
            key = v.lower()
            if key in SIZE_MAP:
                continue
            if key not in ADDONS:
                continue  # a fabric name -> not a variant
            g, label = ADDONS[key]
            groups.setdefault(g, {}).setdefault(label, []).append(p)

        def per_size(label, plist, group):
            """Return {size: add-on price}. A price equal to the first size price means 'no charge' (supplier quirk)."""
            n = len(plist)
            if n == len(sizes):
                idx = list(range(len(sizes)))
            elif label == "2-drawer base" and n == 1:
                idx = [0]  # 3ft only
            elif label == "4-drawer base" and n == len(sizes) - 1:
                idx = list(range(1, len(sizes)))  # every size except 3ft
            elif group == "fitting" and n == 1:
                idx = list(range(len(sizes)))  # one flat price for every size
                plist = plist * len(sizes)
            elif n < len(sizes):
                # fewer prices than sizes: prices go to the first sizes in order, the rest are free
                idx = list(range(len(sizes)))
                plist = plist + [base_price] * (len(sizes) - n)
                report.append(f"{handle}: '{label}' has {n} prices for {len(sizes)} sizes - first {n} sizes priced in order, the rest free")
            else:
                report.append(f"{handle}: '{label}' has {n} price rows for {len(sizes)} sizes - left out, needs checking")
                return {}
            out = {}
            for i, p in zip(idx, plist):
                out[sizes[i]["name"]] = 0.0 if abs(p - base_price) < 0.005 else p
            return out

        base = {}
        for label, pl in groups.get("base", {}).items():
            if label in SKIP_OPTIONS:
                report.append(f"{handle}: '{label}' skipped (incomplete supplier data)")
                continue
            m = per_size(label, pl, "base")
            if m:
                base[label] = m
        fitting = {}
        for label, pl in groups.get("fitting", {}).items():
            m = per_size(label, pl, "fitting")
            if m:
                fitting[label] = m
        # footend + winged headboard -> one "Extras" option (Shopify allows only 3 options)
        extras = None
        if "footend" in groups or "winged" in groups:
            fe = per_size("Matching footend", groups.get("footend", {}).get("Matching footend", []), "footend")
            wh = per_size("Winged headboard", groups.get("winged", {}).get("Winged headboard", []), "winged")
            extras = {"No extras": {s: 0.0 for s in size_names}}
            if fe:
                extras["Matching footend"] = fe
            if wh:
                extras["Winged headboard"] = wh
            if fe and wh:
                extras["Footend + winged headboard"] = {s: fe[s] + wh[s] for s in size_names if s in fe and s in wh}

        is_headboard = "headboard" in handle and "bed" not in handle
        is_divan = "divan" in handle

        # 3) build variants
        variants = []
        size_price = {x["name"]: x["price"] for x in sizes}
        size_sku = {x["name"]: x["sku"] for x in sizes}
        opt2_name = "Fitting" if fitting else ("Base" if base else None)
        opt2 = fitting or base
        for s in size_names:
            o2_items = [(k, v[s]) for k, v in opt2.items() if s in v] if opt2_name else [(None, 0.0)]
            for o2, p2 in o2_items:
                o3_items = [(k, v[s]) for k, v in extras.items() if s in v] if extras else [(None, 0.0)]
                for o3, p3 in o3_items:
                    opts = [("Size", s)]
                    if o2:
                        opts.append((opt2_name, o2))
                    if o3:
                        opts.append(("Extras", o3))
                    code = "-".join(re.sub(r"[^A-Z0-9]", "", x[1].upper())[:6] for x in opts[1:])
                    variants.append({
                        "options": opts,
                        "price": money(size_price[s] + p2 + p3),
                        "sku": size_sku[s] + (f"-{code}" if code else ""),
                    })

        # 4) product-level fields mapped to The Bed Smith metafields
        images = sub[sub["Image Src"].notna()].sort_values("Image Position")["Image Src"].tolist()
        bullets = [head.get(f"bulletpoint{i} (product.metafields.custom.bulletpoint{i})") for i in range(1, 7)]
        bullets = [str(b).strip() for b in bullets if isinstance(b, str) and b.strip()]
        lead = head.get("vNotificationTitle (product.metafields.custom.vnotificationtitle)")
        lead = str(lead).strip().replace("Weeks", "weeks").replace("-", "–") if isinstance(lead, str) else ""
        mat_lines = []
        if isinstance(head.get("material (product.metafields.custom.material)"), str):
            mat_lines.append(f"Material = {head['material (product.metafields.custom.material)']}")
        if isinstance(head.get("finish (product.metafields.custom.finish)"), str):
            mat_lines.append(f"Finish = {head['finish (product.metafields.custom.finish)']}")
        if isinstance(head.get("Care guide (product.metafields.descriptors.care_guide)"), str):
            mat_lines.append(f"Care = {head['Care guide (product.metafields.descriptors.care_guide)']}")
        assembly = head.get("assembly (product.metafields.custom.assembly)")
        delivery_note = f"Assembly = {assembly}, assembly required" if isinstance(assembly, str) else ""

        ptype = "Headboard" if is_headboard else "Bed"
        tags = [t.strip() for t in str(head["Tags"]).split(",") if t.strip()]
        tags += ["type-headboard" if is_headboard else "type-bed"]
        if is_divan:
            tags.append("bed-divan")
        if any("ottoman" in k.lower() for k in base):
            tags.append("bed-ottoman")
        tags += [SIZE_TAG[s] for s in size_names]

        mf = {
            ("details", "key_points", "list.single_line_text_field"): json.dumps(bullets) if bullets else "",
            ("details", "size_dimensions", "multi_line_text_field"): clean_dims(head.get("Dimension Details (product.metafields.custom.dimension_1)"), SIZE_MAP),
            ("details", "materials", "multi_line_text_field"): "\n".join(mat_lines),
            ("details", "delivery_lead_time", "single_line_text_field"): lead,
            ("details", "delivery_note", "multi_line_text_field"): delivery_note,
            ("details", "fabric_range", "single_line_text_field"): FABRIC_RANGE.get(head["Vendor"], ""),
        }
        products.append({
            "handle": handle,
            "title": head["Title"],
            "body": head["Body (HTML)"],
            "vendor": head["Vendor"],
            "productType": ptype,
            "tags": sorted(set(tags)),
            "seo": {"title": head.get("SEO Title"), "description": head.get("SEO Description")},
            "images": images,
            "options": [o for o in ["Size", opt2_name, "Extras" if extras else None] if o],
            "variants": variants,
            "metafields": [{"namespace": k[0], "key": k[1], "type": k[2], "value": v} for k, v in mf.items() if v],
        })
        if not mf[("details", "size_dimensions", "multi_line_text_field")]:
            report.append(f"{handle}: no measurements in supplier data - Dimensions tab will be hidden")
    return products, report


def write_csv(products, path):
    mf_cols = []
    for p in products:
        for m in p["metafields"]:
            c = f"{m['namespace']}.{m['key']} (product.metafields.{m['namespace']}.{m['key']})"
            if c not in mf_cols:
                mf_cols.append(c)
    cols = ["Handle", "Title", "Body (HTML)", "Vendor", "Type", "Tags", "Published",
            "Option1 Name", "Option1 Value", "Option2 Name", "Option2 Value", "Option3 Name", "Option3 Value",
            "Variant SKU", "Variant Inventory Tracker", "Variant Inventory Policy", "Variant Fulfillment Service",
            "Variant Price", "Variant Requires Shipping", "Variant Taxable", "Image Src", "Image Position",
            "SEO Title", "SEO Description", "Status"] + mf_cols
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for p in products:
            nrows = max(len(p["variants"]), len(p["images"]))
            for i in range(nrows):
                r = {"Handle": p["handle"]}
                if i == 0:
                    r.update({"Title": p["title"], "Body (HTML)": p["body"], "Vendor": p["vendor"], "Type": p["productType"],
                              "Tags": ", ".join(p["tags"]), "Published": "TRUE", "SEO Title": p["seo"]["title"],
                              "SEO Description": p["seo"]["description"], "Status": "active"})
                    for m in p["metafields"]:
                        v = m["value"]
                        if m["type"].startswith("list."):
                            v = "; ".join(json.loads(v))
                        r[f"{m['namespace']}.{m['key']} (product.metafields.{m['namespace']}.{m['key']})"] = v
                if i < len(p["variants"]):
                    v = p["variants"][i]
                    for n, (on, ov) in enumerate(v["options"], 1):
                        if i == 0:
                            r[f"Option{n} Name"] = on
                        r[f"Option{n} Value"] = ov
                    r.update({"Variant SKU": v["sku"], "Variant Inventory Tracker": "", "Variant Inventory Policy": "continue",
                              "Variant Fulfillment Service": "manual", "Variant Price": v["price"],
                              "Variant Requires Shipping": "TRUE", "Variant Taxable": "TRUE"})
                if i < len(p["images"]):
                    r["Image Src"] = p["images"][i]
                    r["Image Position"] = i + 1
                w.writerow(r)


if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    df = pd.read_csv(src, low_memory=False)
    products, report = convert(df, set(sys.argv[3:]) or None)
    json.dump(products, open(os.path.join(out, "products.json"), "w"), indent=1)
    write_csv(products, os.path.join(out, "shopify_import.csv"))
    open(os.path.join(out, "report.txt"), "w").write("\n".join(report))
    print(len(products), "products,", sum(len(p["variants"]) for p in products), "variants,", len(report), "notes")
