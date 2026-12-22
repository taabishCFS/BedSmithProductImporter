/** CSV reading for CFS files: UTF-8 or Windows-1252, with or without a BOM. */
const { parse } = require('csv-parse/sync');

function decode(buf) {
  if (typeof buf === 'string') return buf.replace(/^\uFEFF/, '');
  const utf8 = buf.toString('utf8');
  // U+FFFD means the bytes were not valid UTF-8: read them as Windows-1252 instead
  const text = utf8.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(buf) : utf8;
  return text.replace(/^\uFEFF/, '');
}

/** -> { headers: [...], rows: [{header: value}] }  (blank-header columns are dropped, repeated headers keep the first) */
function readCsv(buf) {
  const text = decode(buf);
  const records = parse(text, { bom: true, relax_column_count: true, skip_empty_lines: true });
  if (!records.length) return { headers: [], rows: [] };
  const headers = records[0].map(h => String(h).trim());
  const rows = records.slice(1).map(rec => {
    const o = {};
    headers.forEach((h, i) => { if (h && !(h in o)) o[h] = rec[i] === undefined ? '' : rec[i]; });
    return o;
  });
  return { headers, rows };
}

module.exports = { readCsv, decode };
