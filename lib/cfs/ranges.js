/**
 * Ranges export -> the brand's active ranges, and the count check against the products (plan section 7).
 * Only rows where iBrandId = the brand and eStatus = Active count; the file covers every CFS brand.
 */
function brandRanges({ rows }, { brandId, vendor }) {
  const mine = rows.filter(r => (brandId && String(r.iBrandId) === String(brandId)) || (!brandId && vendor && r['Brand Name'] === vendor));
  const active = mine.filter(r => String(r.eStatus).trim() === 'Active');
  return {
    active: active.map(r => ({ id: r.iRangeId, title: r.vTitle, handle: r.vRangeURL, image: r.vImage, brandId: r.iBrandId,
    description: String(r.tDescription || '').trim(), metaTitle: String(r.tMetaTitle || '').trim(), metaDescription: String(r.vMetaDescription || '').trim() })),
    skipped: mine.filter(r => String(r.eStatus).trim() !== 'Active').map(r => ({ id: r.iRangeId, title: r.vTitle, status: r.eStatus })),
  };
}

/** products: [{ handle, range, tags }] */
function rangeCheck(ranges, products) {
  const byTitle = new Map(ranges.active.map(r => [r.title, { ...r, products: 0 }]));
  const problems = [];
  for (const p of products) {
    const r = byTitle.get(p.range);
    if (!p.range) problems.push(`${p.handle}: no range name in the export`);
    else if (!r) problems.push(`${p.handle}: range "${p.range}" is missing or not active in the ranges export`);
    else {
      r.products++;
      if (!p.tags.includes(p.range)) problems.push(`${p.handle}: range "${p.range}" is not in the product's tags`);
    }
  }
  const rows = [...byTitle.values()];
  for (const r of rows) if (!r.products) problems.push(`Range "${r.title}" has no products: ask the team`);
  return { ranges: rows, problems, total: rows.reduce((a, r) => a + r.products, 0) };
}

module.exports = { brandRanges, rangeCheck };
