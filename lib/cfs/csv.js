/** CSV reading for CFS files: UTF-8 or Windows-1252, with or without a BOM. */
const { parse } = require('csv-parse/sync');

function decode(buf) {
  if (typeof buf === 'string') return buf.replace(/^\uFEFF/, '');
  const utf8 = buf.toString('utf8');
  // U+FFFD means the bytes were not valid UTF-8: read them as Windows-1252 instead
  const text = utf8.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(buf) : utf8;
  return text.replace(/^\uFEFF/, '');
}

/**
 * -> { headers: [...], rows: [{header: value}] }  (blank-header columns are dropped, repeated headers keep the first)
 * Memory matters on a small server (a brand export is ~16,000 rows x 185 columns): each row is built while parsing,
 * holds only its non-empty cells, and reads "" for every other column through a shared prototype.
 */
function readCsv(buf) {
  const text = decode(buf);
  let headers = null, proto = null, keep = [];
  const rows = parse(text, {
    bom: true, relax_column_count: true, skip_empty_lines: true,
    on_record: rec => {
      if (!headers) {
        headers = rec.map(h => String(h).trim());
        proto = {};
        headers.forEach((h, i) => { if (h && !(h in proto)) { proto[h] = ''; keep.push([i, h]); } });
        return null;
      }
      const o = Object.create(proto);
      for (const [i, h] of keep) { const v = rec[i]; if (v) o[h] = v; }
      return o;
    },
  });
  return { headers: headers || [], rows };
}

module.exports = { readCsv, decode };
