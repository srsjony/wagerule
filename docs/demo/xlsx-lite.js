/**
 * xlsx-lite — read the first worksheet of an .xlsx file in the browser.
 *
 * An .xlsx is a zip of XML parts. This reads the zip central directory,
 * inflates the two parts we need (sharedStrings + first sheet) with the
 * browser's built-in DecompressionStream, and returns a matrix of cell values.
 * No dependencies, no network.
 */

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function findEocd(view) {
  const min = Math.max(0, view.byteLength - 65557);
  for (let i = view.byteLength - 22; i >= min; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  return -1;
}

function readEntries(buf) {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const eocd = findEocd(view);
  if (eocd < 0) throw new Error('Not a valid .xlsx file (no zip directory).');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map();

  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(offset, true) !== CD_SIG) break;
    const method = view.getUint16(offset + 10, true);
    const compSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    entries.set(name, { method, compSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, view, bytes };
}

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress .xlsx. Use Chrome, Edge, Firefox or Safari 16.4+.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data]).stream().pipeThrough(ds);
  const out = await new Response(stream).arrayBuffer();
  return new Uint8Array(out);
}

async function readEntry(zip, name) {
  const e = zip.entries.get(name);
  if (!e) return null;
  const { view, bytes } = zip;
  if (view.getUint32(e.localOffset, true) !== LFH_SIG) throw new Error('Corrupt zip entry: ' + name);
  const nameLen = view.getUint16(e.localOffset + 26, true);
  const extraLen = view.getUint16(e.localOffset + 28, true);
  const start = e.localOffset + 30 + nameLen + extraLen;
  const raw = bytes.subarray(start, start + e.compSize);
  if (e.method === 0) return new TextDecoder().decode(raw);
  if (e.method === 8) return new TextDecoder().decode(await inflateRaw(raw));
  throw new Error('Unsupported zip compression method ' + e.method);
}

function colIndex(ref) {
  const m = /^([A-Z]+)/.exec(ref || '');
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function textOf(node) {
  // concatenate every <t> descendant (handles rich text runs)
  let out = '';
  node.querySelectorAll('t').forEach((t) => { out += t.textContent || ''; });
  return out;
}

/** Parse sharedStrings.xml into an array of strings. */
function parseSharedStrings(xml) {
  if (!xml) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out = [];
  doc.querySelectorAll('si').forEach((si) => out.push(textOf(si)));
  return out;
}

/** Parse a worksheet XML into a matrix of values. */
function parseSheet(xml, shared) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const rows = [];
  doc.querySelectorAll('sheetData > row').forEach((rowEl) => {
    const r = Number(rowEl.getAttribute('r') || rows.length + 1) - 1;
    const row = rows[r] || [];
    rowEl.querySelectorAll('c').forEach((c) => {
      const ref = c.getAttribute('r') || '';
      const col = colIndex(ref);
      const t = c.getAttribute('t');
      let value = '';
      if (t === 's') {
        const v = c.querySelector('v');
        value = v ? (shared[Number(v.textContent)] ?? '') : '';
      } else if (t === 'inlineStr') {
        value = textOf(c);
      } else if (t === 'str') {
        const v = c.querySelector('v');
        value = v ? v.textContent : '';
      } else if (t === 'b') {
        const v = c.querySelector('v');
        value = v ? v.textContent === '1' : '';
      } else {
        const v = c.querySelector('v');
        value = v ? v.textContent : '';
      }
      if (col >= 0) row[col] = value;
    });
    rows[r] = row;
  });
  // fill sparse holes so every row is a dense array (rows.map skips holes)
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    out.push(r ? Array.from(r, (c) => (c === undefined ? '' : c)) : []);
  }
  return out;
}

/** Read an .xlsx ArrayBuffer into a matrix of cell values (first worksheet). */
export async function readXlsx(arrayBuffer) {
  const zip = readEntries(arrayBuffer);
  const sharedXml = await readEntry(zip, 'xl/sharedStrings.xml');
  const shared = parseSharedStrings(sharedXml);

  let sheetName = 'xl/worksheets/sheet1.xml';
  if (!zip.entries.has(sheetName)) {
    const found = [...zip.entries.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
    if (!found.length) throw new Error('No worksheet found in this .xlsx file.');
    sheetName = found[0];
  }
  const sheetXml = await readEntry(zip, sheetName);
  return parseSheet(sheetXml, shared);
}
