/**
 * Recognise each uploaded CFS file by its columns, never by its name.
 *   shopify-export : the brand's products (the main file)
 *   ranges-export  : every CFS range (collections)
 *   options        : CFS options file (which size each add-on price belongs to)
 *   not-needed     : CFS Product / Variant / Gallery files (the Shopify export already has it all)
 *   unknown        : anything else
 */
const has = (headers, ...cols) => cols.every(c => headers.includes(c));

function recogniseFile(headers) {
  if (has(headers, 'Handle', 'Option2 Value', 'Variant SKU', 'Variant Price')) return 'shopify-export';
  if (has(headers, 'iRangeId', 'vTitle', 'vRangeURL')) return 'ranges-export';
  if (has(headers, 'iProAttrParentId', 'headerTxt', 'iProAttrId')) return 'options';
  if (has(headers, 'iBrand Id', 'RangeID') || has(headers, 'iProduct Id', 'Option', 'Price') || has(headers, 'ProductId', 'Image') || has(headers, 'Product Id', 'Shopify SKU', 'Range Id', 'Sale Price')) return 'not-needed';   // last one: the "Froogle Products" feed
  return 'unknown';
}

const LABEL = {
  'shopify-export': 'Shopify export (products)',
  'ranges-export': 'Ranges export (collections)',
  options: 'CFS options file',
  'not-needed': 'Not needed (the Shopify export already has this)',
  unknown: 'Not recognised',
};

module.exports = { recogniseFile, LABEL };
