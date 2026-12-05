/* BizLens deterministic analytics and import core. Browser + Node compatible. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BizLensCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const REQUIRED = ['date', 'product_name', 'quantity', 'unit_price'];
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const text = v => String(v == null ? '' : v).trim();
  const finite = (v, label, {min = 0, allowNull = false} = {}) => {
    if ((v === null || v === undefined || v === '') && allowNull) return null;
    if (v === null || v === undefined || v === '') throw new Error(`${label} is required.`);
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) throw new Error(`${label} must be a finite number greater than or equal to ${min}.`);
    return n;
  };
  function makeId(prefix = 'TX') {
    const uuid = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    return `${prefix}-${uuid}`;
  }
  function validateDate(value) {
    const d = text(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('date must use the YYYY-MM-DD format.');
    const [y, m, day] = d.split('-').map(Number);
    const check = new Date(Date.UTC(y, m - 1, day));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== day) throw new Error('date is not a valid calendar date.');
    return d;
  }
  function validateTransaction(raw, label = 'Transaction') {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label}: expected a transaction object.`);
    const date = validateDate(raw.date);
    const product_name = text(raw.product_name);
    if (!product_name) throw new Error(`${label}: product_name is required.`);
    if (product_name.length > 100) throw new Error(`${label}: product_name must be 100 characters or fewer.`);
    const quantity = finite(raw.quantity, `${label}: quantity`, {min: Number.MIN_VALUE});
    const returned_units = raw.returned_units === '' || raw.returned_units == null ? 0 : finite(raw.returned_units, `${label}: returned_units`);
    if (returned_units > quantity) throw new Error(`${label}: returned_units cannot exceed quantity.`);
    const unit_price = finite(raw.unit_price, `${label}: unit_price`);
    const unit_cost = finite(raw.unit_cost, `${label}: unit_cost`, {allowNull: true});
    const product_id = text(raw.product_id);
    const master_product_id = text(raw.master_product_id);
    const transaction_id = text(raw.transaction_id) || makeId('TX');
    if (transaction_id.length > 120) throw new Error(`${label}: transaction_id must be 120 characters or fewer.`);
    if (product_id.length > 60) throw new Error(`${label}: product_id must be 60 characters or fewer.`);
    if (master_product_id.length > 60) throw new Error(`${label}: master_product_id must be 60 characters or fewer.`);
    return {
      transaction_id, date, product_id, product_name,
      category: text(raw.category) || 'Uncategorised',
      region: text(raw.region) || 'Unspecified',
      quantity, returned_units, unit_price, unit_cost,
      ...(master_product_id ? {master_product_id} : {}),
      ...(raw.is_demo ? {is_demo: true} : {})
    };
  }
  function validateStoredTransactions(rows) {
    const valid = []; let invalidCount = 0;
    rows.forEach((row, i) => { try { valid.push(validateTransaction(row, `Saved row ${i + 1}`)); } catch (_) { invalidCount++; } });
    return {valid, invalidCount};
  }
  function parseCSV(input, options = {}) {
    const source = String(input ?? '').replace(/^\uFEFF/, '');
    if (!source.trim()) throw new Error('The CSV file is empty.');
    const rows = []; let row = [], field = '', quoted = false, closedQuote = false;
    for (let i = 0; i < source.length; i++) {
      const c = source[i], next = source[i + 1];
      if (quoted) {
        if (c === '"' && next === '"') { field += '"'; i++; }
        else if (c === '"') { quoted = false; closedQuote = true; }
        else field += c;
        continue;
      }
      if (closedQuote && c !== ',' && c !== '\n' && c !== '\r' && c !== ' ' && c !== '\t') throw new Error(`Malformed CSV: unexpected character after a closing quote near character ${i + 1}.`);
      if (c === '"') {
        if (field.length) throw new Error(`Malformed CSV: quote inside an unquoted field near character ${i + 1}.`);
        quoted = true; closedQuote = false;
      } else if (c === ',') { row.push(field.trim()); field = ''; closedQuote = false; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && next === '\n') i++;
        row.push(field.trim()); field = ''; closedQuote = false;
        if (row.some(v => v !== '')) rows.push(row);
        row = [];
      } else { field += c; if (c !== ' ' && c !== '\t') closedQuote = false; }
    }
    if (quoted) throw new Error('Malformed CSV: an opening quote was never closed.');
    if (field.length || row.length) { row.push(field.trim()); if (row.some(v => v !== '')) rows.push(row); }
    if (rows.length < 2) throw new Error('CSV must contain a header row and at least one transaction row.');
    const headers = rows.shift().map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
    if (headers.some(h => !h)) throw new Error('CSV contains an empty column header.');
    const seen = new Set();
    for (const h of headers) { if (seen.has(h)) throw new Error(`CSV contains duplicate column header: ${h}.`); seen.add(h); }
    const parsedRows = rows.map((values, index) => {
      if (values.length !== headers.length) throw new Error(`CSV row ${index + 2} has ${values.length} fields; expected ${headers.length}.`);
      return {sourceRow: index + 2, values: Object.fromEntries(headers.map((h, i) => [h, values[i]]))};
    });
    if (options.document) return {headers, rows: parsedRows};
    const missing = REQUIRED.filter(h => !seen.has(h));
    if (missing.length) throw new Error(`CSV is missing required column(s): ${missing.join(', ')}.`);
    return parsedRows.map(r => r.values);
  }
  function validateTransactions(rawRows) {
    if (!Array.isArray(rawRows) || !rawRows.length) throw new Error('No transaction rows found.');
    return rawRows.map((r, i) => {
      const get = (...keys) => { for (const k of keys) if (own(r, k) && r[k] !== '') return r[k]; return ''; };
      const mapped = {
        transaction_id: get('transaction_id', 'id'),
        date: get('date', 'transaction_date'),
        product_id: get('product_id', 'sku'),
        product_name: get('product_name', 'product', 'item'),
        category: get('category'), region: get('region', 'location'),
        quantity: get('quantity', 'qty'),
        returned_units: get('returned_units', 'returns') || 0,
        unit_price: get('unit_price', 'selling_price', 'price'),
        unit_cost: get('unit_cost', 'cost_per_unit', 'cost')
      };
      try { return validateTransaction(mapped, `Row ${i + 2}`); }
      catch (e) { throw new Error(e.message); }
    });
  }

  const HEADER_ALIASES = {
    transaction_id: ['transaction_id','transaction id','id','order_id','invoice_id'],
    date: ['date','transaction_date','transaction date','sale_date','order_date'],
    product_id: ['product_id','product id','sku','item_code','item id'],
    product_name: ['product_name','product name','product','item','item_name'],
    category: ['category','product_category','product category'],
    region: ['region','location','sales_region','city','state'],
    quantity: ['quantity','qty','units','units_sold','sold_quantity'],
    returned_units: ['returned_units','returned units','returns','return_qty','quantity_returned'],
    unit_price: ['unit_price','unit price','selling_price','selling price','price','sale_price'],
    unit_cost: ['unit_cost','unit cost','cost_per_unit','cost per unit','cost']
  };
  const IMPORT_FIELDS = ['transaction_id','date','product_id','product_name','category','region','quantity','returned_units','unit_price','unit_cost'];
  function normalizeHeader(value) { return text(value).toLowerCase().replace(/[-]+/g, '_').replace(/[^a-z0-9_ ]/g, '').replace(/\s+/g, '_'); }
  function suggestColumnMapping(headers) {
    const mapping = {}; const used = new Set(); const ambiguous = [];
    for (const field of IMPORT_FIELDS) {
      const aliases = new Set(HEADER_ALIASES[field].map(normalizeHeader));
      const matches = headers.map((h, i) => ({h, i})).filter(x => aliases.has(normalizeHeader(x.h)));
      if (matches.length === 1 && !used.has(matches[0].i)) { mapping[field] = matches[0].h; used.add(matches[0].i); }
      else if (matches.length > 1) ambiguous.push({field, headers: matches.map(x => x.h)});
    }
    return {mapping, ambiguous};
  }
  function parseCSVDocument(input) { return parseCSV(input, {document: true}); }
  function xmlDecode(value) {
    return String(value || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function xmlText(xml) {
    return [...String(xml || '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m => xmlDecode(m[1])).join('');
  }
  function columnIndex(reference) {
    const letters = String(reference || '').match(/^[A-Z]+/i)?.[0] || '';
    let n = 0; for (const c of letters.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
    return Math.max(0, n - 1);
  }
  async function unzipXlsx(buffer) {
    const bytes = new Uint8Array(buffer), view = new DataView(buffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('This is not a valid .xlsx ZIP container.');
    const count = view.getUint16(eocd + 10, true), centralOffset = view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder(), files = new Map(); let offset = centralOffset, totalUncompressed = 0;
    for (let n = 0; n < count; n++) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('The Excel file has a damaged ZIP directory.');
      const method = view.getUint16(offset + 10, true), compressedSize = view.getUint32(offset + 20, true), uncompressedSize = view.getUint32(offset + 24, true);
      const nameLength = view.getUint16(offset + 28, true), extraLength = view.getUint16(offset + 30, true), commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true), name = decoder.decode(bytes.slice(offset + 46, offset + 46 + nameLength));
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > 25 * 1024 * 1024) throw new Error('The expanded Excel workbook is larger than the 25 MB safety limit. Split the workbook into smaller files.');
      if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(`The Excel file contains an invalid entry: ${name}.`);
      const localNameLength = view.getUint16(localOffset + 26, true), localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      let content;
      if (method === 0) content = compressed;
      else if (method === 8) {
        let decompressed = null;
        if (typeof DecompressionStream !== 'undefined') {
          try {
            const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
            decompressed = new Uint8Array(await new Response(stream).arrayBuffer());
          } catch (err) {
            if (!(typeof require === 'function' && err && err.code === 'ERR_INVALID_ARG_VALUE')) throw err;
          }
        }
        if (!decompressed) {
          if (typeof require === 'function') {
            decompressed = new Uint8Array(require('zlib').inflateRawSync(compressed, {maxOutputLength: 25 * 1024 * 1024}));
          } else {
            throw new Error('This browser cannot decompress Excel files. Please use a recent Chrome, Edge or Firefox version.');
          }
        }
        content = decompressed;
      } else throw new Error(`Unsupported Excel compression method (${method}). Save the workbook as a standard .xlsx file.`);
      files.set(name, decoder.decode(content));
      offset += 46 + nameLength + extraLength + commentLength;
    }
    return files;
  }
  function attr(tag, name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return tag.match(new RegExp('(?:^|\\s)' + escaped + '="([^"]*)"'))?.[1] || '';
  }
  function resolveZipPath(base, target) {
    const parts = (target.startsWith('/') ? target.slice(1) : `${base}/${target}`).split('/'), out = [];
    for (const part of parts) { if (!part || part === '.') continue; if (part === '..') out.pop(); else out.push(part); }
    return out.join('/');
  }
  function excelSerialDate(value) {
    const n = Number(value); if (!Number.isFinite(n) || n < 1 || n > 2958465) return value;
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}-${String(date.getUTCDate()).padStart(2,'0')}`;
  }
  async function parseXLSXDocument(buffer) {
    if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) throw new Error('The Excel file is empty or unreadable.');
    const files = await unzipXlsx(buffer);
    const workbook = files.get('xl/workbook.xml'), rels = files.get('xl/_rels/workbook.xml.rels');
    if (!workbook || !rels) throw new Error('The Excel workbook structure is incomplete.');
    const firstSheet = workbook.match(/<(?:\w+:)?sheet\b[^>]*\/?\s*>/);
    if (!firstSheet) throw new Error('No worksheet was found in this Excel workbook.');
    const relationshipId = attr(firstSheet[0], 'r:id');
    const relationship = [...rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*\/?\s*>/g)].find(m => attr(m[0], 'Id') === relationshipId);
    if (!relationship) throw new Error('Could not locate the first worksheet in this Excel workbook.');
    const sheetPath = resolveZipPath('xl', attr(relationship[0], 'Target'));
    const sheet = files.get(sheetPath);
    if (!sheet) throw new Error('The first worksheet could not be read.');
    const sharedXml = files.get('xl/sharedStrings.xml') || '';
    const shared = [...sharedXml.matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(m => xmlText(m[1]));
    const matrix = [];
    for (const rowMatch of sheet.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const rowTag = `<row ${rowMatch[1]}>`, rowNumber = Number(attr(rowTag, 'r')) || matrix.length + 1, cells = [];
      for (const cellMatch of rowMatch[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const tag = `<c ${cellMatch[1]}>`, ref = attr(tag, 'r'), type = attr(tag, 't'), body = cellMatch[2] || '';
        const v = body.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1] ?? '';
        let value = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? xmlText(body) : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : xmlDecode(v);
        cells[columnIndex(ref)] = value;
      }
      matrix.push({rowNumber, cells});
    }
    const headerEntry = matrix.find(r => r.cells.some(v => String(v ?? '').trim() !== ''));
    if (!headerEntry) throw new Error('The first worksheet has no header row.');
    const headers = headerEntry.cells.map(v => String(v ?? '').trim());
    while (headers.length && !headers[headers.length - 1]) headers.pop();
    if (!headers.length || headers.some(h => !h)) throw new Error('Excel contains an empty column header. Remove blank columns from the header row.');
    const normalized = headers.map(normalizeHeader);
    const seen = new Set();
    for (const h of normalized) { if (seen.has(h)) throw new Error(`Excel contains duplicate column header: ${h}.`); seen.add(h); }
    const dateIndexes = new Set(headers.map((h,i) => HEADER_ALIASES.date.map(normalizeHeader).includes(normalizeHeader(h)) ? i : -1).filter(i => i >= 0));
    const rows = [];
    for (const entry of matrix.filter(r => r.rowNumber > headerEntry.rowNumber && r.cells.some(v => String(v ?? '').trim() !== ''))) {
      if (entry.cells.length > headers.length && entry.cells.slice(headers.length).some(v => String(v ?? '').trim() !== '')) throw new Error(`Excel row ${entry.rowNumber} has data beyond the header columns.`);
      const values = {};
      headers.forEach((h,i) => { let value = entry.cells[i] ?? ''; if (dateIndexes.has(i) && /^\d+(?:\.\d+)?$/.test(String(value))) value = excelSerialDate(value); values[h] = String(value).trim(); });
      rows.push({sourceRow: entry.rowNumber, values});
    }
    if (!rows.length) throw new Error('The first worksheet must contain a header row and at least one transaction row.');
    return {headers, rows, totalRows: rows.length, sourceType: 'xlsx', worksheet: xmlDecode(attr(firstSheet[0], 'name')) || 'First worksheet'};
  }
  function previewImport(document, mapping, existing = [], mode = 'append') {
    if (!document || !Array.isArray(document.headers) || !Array.isArray(document.rows)) throw new Error('Invalid import document.');
    const selected = {}; const used = new Map();
    for (const field of IMPORT_FIELDS) {
      const header = mapping[field];
      if (header) {
        if (!document.headers.includes(header)) throw new Error(`Mapped column “${header}” does not exist.`);
        if (used.has(header)) throw new Error(`Column “${header}” is mapped to both ${used.get(header)} and ${field}.`);
        used.set(header, field); selected[field] = header;
      }
    }
    const missing = REQUIRED.filter(f => !selected[f]);
    if (missing.length) throw new Error(`Map the required field(s): ${missing.join(', ')}.`);
    const accepted = [], rejected = [];
    for (const row of document.rows) {
      const raw = {}; for (const field of IMPORT_FIELDS) { raw[field] = selected[field] ? row.values[selected[field]] : ''; if (field === 'date' && document.sourceType === 'xlsx' && /^\d+(?:\.\d+)?$/.test(String(raw[field]))) raw[field] = excelSerialDate(raw[field]); }
      try { accepted.push({...validateTransaction(raw, `CSV row ${row.sourceRow}`), _sourceRow: row.sourceRow}); }
      catch (e) { rejected.push({sourceRow: row.sourceRow, values: row.values, errors: [e.message]}); }
    }
    const duplicatePool = mode === 'replace' ? [] : existing;
    const duplicates = findDuplicates(duplicatePool, accepted);
    const duplicateSet = new Set(duplicates.map(d => d.incomingIndex));
    const unique = accepted.filter((_, i) => !duplicateSet.has(i));
    return {accepted: unique.map(({_sourceRow, ...t}) => t), validRows: accepted, rejected, duplicates, duplicateRows: duplicates.map(d => accepted[d.incomingIndex]._sourceRow), totalRows: document.rows.length, mapping: {...selected}};
  }
  function roundCurrency(value) {
    return Math.round((Number(value) + Number.EPSILON) * 10000) / 10000;
  }
  function txMetrics(t) {
    const quantity = Number(t.quantity), returned = Number(t.returned_units || 0), price = Number(t.unit_price);
    const net = roundCurrency(quantity - returned);
    const hasCost = t.unit_cost !== null && t.unit_cost !== undefined && t.unit_cost !== '' && Number.isFinite(Number(t.unit_cost));
    const revenue = roundCurrency(net * price);
    const cost = hasCost ? roundCurrency(net * Number(t.unit_cost)) : null;
    return {net, revenue, cost, profit: hasCost ? roundCurrency(revenue - cost) : null, hasCost, returned};
  }
  function productGroup(t, products = []) {
    const masterId = text(t.master_product_id);
    if (masterId) {
      const master = Array.isArray(products) ? products.find(p => p.id === masterId) : null;
      return {
        id: `master:${masterId}`,
        label: master ? master.name : (text(t.product_name) || masterId),
        masterProductId: masterId,
        category: master ? master.category : null,
        isMasterLinked: true
      };
    }
    const id = text(t.product_id).toLocaleLowerCase();
    const name = text(t.product_name);
    return {
      id: id ? `sku:${id}` : `name:${name.toLocaleLowerCase()}`,
      label: name || id || 'Unnamed product',
      masterProductId: null,
      category: null,
      isMasterLinked: false
    };
  }
  function aggregate(records, keyFn) {
    const map = new Map();
    for (const t of records) {
      const raw = keyFn(t);
      const id = raw && typeof raw === 'object' ? raw.id : String(raw || 'Uncategorised');
      const label = raw && typeof raw === 'object' ? raw.label : id;
      if (!map.has(id)) map.set(id, {id, key: label, masterProductId: raw?.masterProductId || null, masterCategory: raw?.category || null, isMasterLinked: Boolean(raw?.isMasterLinked), quantity: 0, returned: 0, net: 0, revenue: 0, cost: 0, profit: 0, costCount: 0, records: 0});
      const a = map.get(id), m = txMetrics(t);
      a.quantity += Number(t.quantity); a.returned += m.returned; a.net += m.net; a.revenue += m.revenue; a.records++;
      if (m.hasCost) { a.cost += m.cost; a.profit += m.profit; a.costCount++; }
    }
    return [...map.values()].map(a => {
      const hasProfit = a.costCount === a.records && a.records > 0;
      return {...a, quantity: roundCurrency(a.quantity), returned: roundCurrency(a.returned), net: roundCurrency(a.net), revenue: roundCurrency(a.revenue), cost: roundCurrency(a.cost), profit: hasProfit ? roundCurrency(a.profit) : null, margin: hasProfit && a.revenue ? a.profit / a.revenue * 100 : null, returnRate: a.quantity ? a.returned / a.quantity * 100 : 0, hasProfit};
    });
  }
  function totalMetrics(records, products = []) {
    let revenue = 0, cost = 0, profitCount = 0, units = 0, qty = 0, returns = 0, unresolvedRecords = 0;
    for (const t of records) {
      const m = txMetrics(t);
      revenue += m.revenue; units += m.net; qty += Number(t.quantity); returns += m.returned;
      if (m.hasCost) { cost += m.cost; profitCount++; }
      if (!text(t.master_product_id)) unresolvedRecords++;
    }
    const allCostsPresent = records.length > 0 && profitCount === records.length;
    const rRev = roundCurrency(revenue), rCost = roundCurrency(cost), rProfit = allCostsPresent ? roundCurrency(rRev - rCost) : null; return {revenue: rRev, cost: rCost, profit: rProfit, units: roundCurrency(units), qty: roundCurrency(qty), returns: roundCurrency(returns), margin: allCostsPresent && rRev ? (rRev - rCost) / rRev * 100 : null, products: new Set(records.map(t => productGroup(t, products).id)).size, records: records.length, costCount: profitCount, unresolvedRecords};
  }
  function fingerprint(t) {
    const product = productGroup(t).id;
    return [text(t.date), product, Number(t.quantity), Number(t.returned_units || 0), Number(t.unit_price), t.unit_cost == null || t.unit_cost === '' ? 'no-cost' : Number(t.unit_cost), text(t.category).toLowerCase(), text(t.region).toLowerCase()].join('|');
  }
  function findDuplicates(existing, incoming) {
    const ids = new Set(existing.map(t => text(t.transaction_id)).filter(Boolean));
    const fingerprints = new Set(existing.map(fingerprint));
    const duplicates = [];
    incoming.forEach((t, incomingIndex) => {
      const id = text(t.transaction_id), fp = fingerprint(t);
      if ((id && ids.has(id)) || fingerprints.has(fp)) duplicates.push({incomingIndex, transaction_id: id, reason: id && ids.has(id) ? 'transaction_id' : 'matching_record'});
      else { if (id) ids.add(id); fingerprints.add(fp); }
    });
    return duplicates;
  }
  function loadWorkspaceState(v2Raw, v1Raw) {
    const emptyWorkspace = () => ({schemaVersion: 2, transactions: [], products: [], aliases: [], importHistory: []});
    if (v2Raw !== null && v2Raw !== undefined) {
      try {
        const parsed = JSON.parse(v2Raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.schemaVersion !== 2 || !Array.isArray(parsed.transactions)) {
          throw new Error('Stored workspace format is invalid.');
        }
        const checked = validateStoredTransactions(parsed.transactions);
        const rawProducts = Array.isArray(parsed.products) ? parsed.products : [];
        const validProducts = [];
        let invalidCatalogCount = 0;
        for (const p of rawProducts) {
          try { validProducts.push(validateProduct(p, 'Saved product')); } catch (_) { invalidCatalogCount++; }
        }
        const rawAliases = Array.isArray(parsed.aliases) ? parsed.aliases : [];
        const validAliases = rawAliases.filter(a => a && typeof a === 'object' && text(a.id) && text(a.product_id) && text(a.alias));
        invalidCatalogCount += (rawAliases.length - validAliases.length);
        const totalInvalid = checked.invalidCount + invalidCatalogCount;
        const warning = totalInvalid ? `${totalInvalid} invalid stored record(s) were excluded from calculations. The original raw data will be backed up before any save.` : '';
        return {
          state: 'saved',
          workspace: {
            schemaVersion: 2,
            transactions: checked.valid,
            products: validProducts,
            aliases: validAliases,
            importHistory: Array.isArray(parsed.importHistory) ? parsed.importHistory : []
          },
          warning,
          rawBackup: totalInvalid ? v2Raw : null,
          migratedFromV1: false
        };
      } catch (e) {
        return {
          state: 'error',
          workspace: emptyWorkspace(),
          warning: `Saved BizLens data could not be read (${e.message}). Demo data was not loaded and the stored value was not overwritten. Export/recover the browser data before continuing.`,
          rawBackup: null,
          migratedFromV1: false
        };
      }
    }
    if (v1Raw !== null && v1Raw !== undefined) {
      try {
        const parsed = JSON.parse(v1Raw);
        if (!Array.isArray(parsed)) throw new Error('Stored data is not a transaction list.');
        const checked = validateStoredTransactions(parsed);
        const warning = checked.invalidCount ? `${checked.invalidCount} invalid stored record(s) were excluded from calculations. The original raw data will be backed up before any save.` : '';
        return {
          state: 'saved',
          workspace: {schemaVersion: 2, transactions: checked.valid, products: [], aliases: [], importHistory: []},
          warning,
          rawBackup: checked.invalidCount ? v1Raw : null,
          migratedFromV1: true
        };
      } catch (e) {
        return {
          state: 'error',
          workspace: emptyWorkspace(),
          warning: `Saved BizLens data could not be read (${e.message}). Demo data was not loaded and the stored value was not overwritten. Export/recover the browser data before continuing.`,
          rawBackup: null,
          migratedFromV1: false
        };
      }
    }
    return {state: 'demo', workspace: {schemaVersion: 2, transactions: null, products: [], aliases: [], importHistory: []}, warning: '', rawBackup: null, migratedFromV1: false};
  }
  function normalizeAliasText(value) {
    return text(value).toLowerCase().replace(/\s+/g, ' ');
  }
  function validateProduct(raw, label = 'Product', nowIso = new Date().toISOString()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label}: expected a product object.`);
    const id = text(raw.id) || makeId('PRD');
    if (id.length > 60) throw new Error(`${label}: id must be 60 characters or fewer.`);
    const name = text(raw.name);
    if (!name) throw new Error(`${label}: name is required.`);
    if (name.length > 100) throw new Error(`${label}: name must be 100 characters or fewer.`);
    const skuRaw = text(raw.sku);
    if (skuRaw.length > 60) throw new Error(`${label}: sku must be 60 characters or fewer.`);
    const sku = skuRaw || null;
    const category = text(raw.category) || 'Uncategorised';
    if (category.length > 60) throw new Error(`${label}: category must be 60 characters or fewer.`);
    const unit_of_measure = text(raw.unit_of_measure) || 'unit';
    if (unit_of_measure.length > 30) throw new Error(`${label}: unit_of_measure must be 30 characters or fewer.`);
    const active = raw.active === undefined ? true : Boolean(raw.active);
    const created_at = text(raw.created_at) || nowIso;
    const updated_at = text(raw.updated_at) || nowIso;
    return {id, name, sku, category, unit_of_measure, active, created_at, updated_at};
  }
  function assertUniqueProductKeys(products, candidate, ignoreId = null) {
    if (products.some(p => p.id === candidate.id && p.id !== ignoreId)) {
      throw new Error(`Product ID "${candidate.id}" already exists.`);
    }
    if (candidate.sku) {
      const targetSku = candidate.sku.toLowerCase();
      const clash = products.find(p => p.id !== ignoreId && p.sku && text(p.sku).toLowerCase() === targetSku);
      if (clash) throw new Error(`SKU "${candidate.sku}" is already assigned to "${clash.name}".`);
    }
  }
  function createProduct(products = [], raw, nowIso = new Date().toISOString()) {
    const list = Array.isArray(products) ? products : [];
    const product = validateProduct({...raw, created_at: raw?.created_at || nowIso, updated_at: nowIso}, 'Product', nowIso);
    assertUniqueProductKeys(list, product);
    return {product, products: [...list, product]};
  }
  function updateProduct(products = [], id, patch = {}, nowIso = new Date().toISOString()) {
    const list = Array.isArray(products) ? products : [];
    const targetId = text(id);
    const index = list.findIndex(p => p.id === targetId);
    if (index < 0) throw new Error(`Product "${targetId}" was not found.`);
    const existing = list[index];
    const updated = validateProduct({
      ...existing,
      ...patch,
      id: existing.id,
      created_at: existing.created_at,
      updated_at: nowIso
    }, 'Product', nowIso);
    assertUniqueProductKeys(list, updated, existing.id);
    const next = list.slice();
    next[index] = updated;
    return {product: updated, products: next};
  }
  function setProductActive(products = [], id, active, nowIso = new Date().toISOString()) {
    return updateProduct(products, id, {active: Boolean(active)}, nowIso);
  }
  function deactivateProduct(products = [], id, nowIso = new Date().toISOString()) {
    return setProductActive(products, id, false, nowIso);
  }
  function addProductAlias(products = [], aliases = [], productId, aliasText, nowIso = new Date().toISOString()) {
    const prodList = Array.isArray(products) ? products : [];
    const aliasList = Array.isArray(aliases) ? aliases : [];
    const targetId = text(productId);
    const product = prodList.find(p => p.id === targetId);
    if (!product) throw new Error(`Product "${targetId}" was not found.`);
    const alias = text(aliasText);
    if (!alias) throw new Error('Alias text is required.');
    if (alias.length > 100) throw new Error('Alias must be 100 characters or fewer.');
    const normalized = normalizeAliasText(alias);
    if (aliasList.some(a => a.product_id === targetId && normalizeAliasText(a.alias) === normalized)) {
      throw new Error(`Alias "${alias}" is already linked to "${product.name}".`);
    }
    const entry = {id: makeId('ALS'), product_id: targetId, alias, normalized_alias: normalized, created_at: nowIso};
    const nextAliases = [...aliasList, entry];
    const conflicts = nextAliases.filter(a => normalizeAliasText(a.alias) === normalized && a.product_id !== targetId);
    return {alias: entry, aliases: nextAliases, ambiguous: conflicts.length > 0, conflictingProductIds: [...new Set(conflicts.map(c => c.product_id))]};
  }
  function removeProductAlias(aliases = [], aliasId) {
    const aliasList = Array.isArray(aliases) ? aliases : [];
    const targetId = text(aliasId);
    const next = aliasList.filter(a => a.id !== targetId);
    if (next.length === aliasList.length) throw new Error(`Alias "${targetId}" was not found.`);
    return next;
  }
  function findAliasConflicts(aliases = []) {
    const byNorm = new Map();
    for (const a of (Array.isArray(aliases) ? aliases : [])) {
      const norm = normalizeAliasText(a.alias || a.normalized_alias);
      if (!norm) continue;
      if (!byNorm.has(norm)) byNorm.set(norm, new Set());
      byNorm.get(norm).add(a.product_id);
    }
    const conflicts = [];
    for (const [normalized_alias, productIds] of byNorm.entries()) {
      if (productIds.size > 1) conflicts.push({normalized_alias, productIds: [...productIds]});
    }
    return conflicts;
  }
  function matchProductCandidates(products = [], aliases = [], {sku = '', name = ''} = {}) {
    const prodList = Array.isArray(products) ? products : [];
    const aliasList = Array.isArray(aliases) ? aliases : [];
    const normSku = text(sku).toLowerCase();
    const normName = normalizeAliasText(name);
    if (normSku) {
      const skuMatches = prodList.filter(p => p.sku && text(p.sku).toLowerCase() === normSku);
      if (skuMatches.length === 1) {
        return {status: skuMatches[0].active ? 'matched' : 'review', matchedBy: 'sku', candidates: skuMatches};
      }
    }
    if (normName) {
      const directMatches = prodList.filter(p => normalizeAliasText(p.name) === normName);
      const aliasProductIds = new Set(aliasList.filter(a => normalizeAliasText(a.alias) === normName).map(a => a.product_id));
      const seen = new Set(directMatches.map(p => p.id));
      const candidates = [...directMatches];
      for (const p of prodList) {
        if (aliasProductIds.has(p.id) && !seen.has(p.id)) { candidates.push(p); seen.add(p.id); }
      }
      if (candidates.length === 1) {
        return {status: candidates[0].active ? 'matched' : 'review', matchedBy: directMatches.length ? 'name' : 'alias', candidates};
      }
      if (candidates.length > 1) {
        return {status: 'ambiguous', matchedBy: 'name_or_alias', candidates};
      }
    }
    return {status: 'unmatched', matchedBy: null, candidates: []};
  }
  function reconcileImportProducts(acceptedTransactions = [], products = [], aliases = []) {
    const txs = Array.isArray(acceptedTransactions) ? acceptedTransactions : [];
    const groupsMap = new Map();
    txs.forEach((t, idx) => {
      const sku = text(t.product_id);
      const name = text(t.product_name);
      const key = sku ? `sku:${sku.toLowerCase()}` : `name:${normalizeAliasText(name)}`;
      if (!groupsMap.has(key)) {
        const match = matchProductCandidates(products, aliases, {sku, name});
        groupsMap.set(key, {
          key,
          sku: sku || null,
          product_name: name,
          category: text(t.category) || 'Uncategorised',
          count: 0,
          indices: [],
          status: match.status,
          matchedBy: match.matchedBy,
          candidates: match.candidates,
          suggestedProductId: match.status === 'matched' && match.candidates[0] ? match.candidates[0].id : null
        });
      }
      const g = groupsMap.get(key);
      g.count++;
      g.indices.push(idx);
    });
    const groups = [...groupsMap.values()];
    const summary = {
      totalGroups: groups.length,
      matched: groups.filter(g => g.status === 'matched').length,
      needsReview: groups.filter(g => g.status === 'review').length,
      ambiguous: groups.filter(g => g.status === 'ambiguous').length,
      unmatched: groups.filter(g => g.status === 'unmatched').length
    };
    return {groups, summary};
  }
  function applyProductReconciliation(acceptedTransactions = [], groups = [], decisions = {}, products = [], aliases = [], nowIso = new Date().toISOString()) {
    const txs = (Array.isArray(acceptedTransactions) ? acceptedTransactions : []).map(t => ({...t}));
    let nextProducts = Array.isArray(products) ? products.slice() : [];
    let nextAliases = Array.isArray(aliases) ? aliases.slice() : [];
    let linked = 0, created = 0, unresolved = 0;
    const indexToMaster = new Map();

    for (const g of (Array.isArray(groups) ? groups : [])) {
      const decision = decisions && decisions[g.key]
        ? decisions[g.key]
        : (g.status === 'matched' && g.suggestedProductId ? {type: 'link', productId: g.suggestedProductId} : {type: 'unresolved'});

      let masterId = null;
      if (decision.type === 'link' && text(decision.productId)) {
        const target = nextProducts.find(p => p.id === text(decision.productId));
        if (!target) throw new Error(`Selected product "${decision.productId}" was not found in Product Master.`);
        masterId = target.id;
        linked += g.indices.length;
        if (decision.addAlias && normalizeAliasText(g.product_name) !== normalizeAliasText(target.name)) {
          const already = nextAliases.some(a => a.product_id === target.id && normalizeAliasText(a.alias) === normalizeAliasText(g.product_name));
          if (!already) {
            nextAliases = addProductAlias(nextProducts, nextAliases, target.id, g.product_name, nowIso).aliases;
          }
        }
      } else if (decision.type === 'create') {
        const res = createProduct(nextProducts, {
          name: text(decision.name) || g.product_name,
          sku: decision.sku !== undefined ? decision.sku : g.sku,
          category: text(decision.category) || g.category || 'Uncategorised'
        }, nowIso);
        nextProducts = res.products;
        masterId = res.product.id;
        created++;
        linked += g.indices.length;
      } else {
        unresolved += g.indices.length;
      }

      if (masterId) {
        for (const idx of g.indices) indexToMaster.set(idx, masterId);
      }
    }

    const updatedTxs = txs.map((t, idx) => {
      const mid = indexToMaster.get(idx);
      return mid ? {...t, master_product_id: mid} : t;
    });

    return {
      transactions: updatedTxs,
      products: nextProducts,
      aliases: nextAliases,
      summary: {linked, created, unresolved}
    };
  }
  function createImportRecord(raw, nowIso = new Date().toISOString()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Import record must be an object.');
    const filename = text(raw.filename);
    if (!filename) throw new Error('Import filename is required.');
    const source_type = text(raw.source_type).toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
    const mode = text(raw.mode).toLowerCase() === 'replace' ? 'replace' : 'append';
    const total_rows = Math.max(0, Number(raw.total_rows || 0));
    const accepted_rows = Math.max(0, Number(raw.accepted_rows || 0));
    const rejected_rows = Math.max(0, Number(raw.rejected_rows || 0));
    const duplicate_rows = Math.max(0, Number(raw.duplicate_rows || 0));
    const rec = raw.reconciliation_summary && typeof raw.reconciliation_summary === 'object'
      ? {
          linked: Math.max(0, Number(raw.reconciliation_summary.linked || 0)),
          created: Math.max(0, Number(raw.reconciliation_summary.created || 0)),
          unresolved: Math.max(0, Number(raw.reconciliation_summary.unresolved || 0))
        }
      : {linked: 0, created: 0, unresolved: accepted_rows};
    const headers = Array.isArray(raw.headers) ? raw.headers.map(h => text(h)).filter(Boolean) : [];
    const rejected_sample = Array.isArray(raw.rejected_sample)
      ? raw.rejected_sample.slice(0, 50).map(r => ({
          sourceRow: Number(r.sourceRow || 0),
          errors: Array.isArray(r.errors) ? r.errors.map(e => String(e)) : [],
          values: r.values && typeof r.values === 'object' ? {...r.values} : {}
        }))
      : [];
    return {
      id: text(raw.id) || makeId('IMP'),
      filename,
      source_type,
      worksheet: text(raw.worksheet) || null,
      mode,
      total_rows,
      accepted_rows,
      rejected_rows,
      duplicate_rows,
      reconciliation_summary: rec,
      mapping: raw.mapping && typeof raw.mapping === 'object' ? {...raw.mapping} : {},
      headers,
      rejected_sample,
      created_at: text(raw.created_at) || nowIso
    };
  }
  function appendImportHistory(history = [], rawRecord, maxEntries = 100, nowIso = new Date().toISOString()) {
    const list = Array.isArray(history) ? history : [];
    const entry = createImportRecord(rawRecord, nowIso);
    return {entry, history: [entry, ...list].slice(0, Math.max(1, Number(maxEntries || 100)))};
  }
  function buildRejectedRowsReport(rejected = [], headers = []) {
    const cols = Array.isArray(headers) ? headers : [];
    const rows = (Array.isArray(rejected) ? rejected : []).map(r => [
      r.sourceRow,
      Array.isArray(r.errors) ? r.errors.join('; ') : '',
      ...cols.map(h => (r.values && r.values[h] !== undefined ? r.values[h] : ''))
    ]);
    return {headers: ['source_row', 'errors', ...cols], rows};
  }
  return {REQUIRED, IMPORT_FIELDS, HEADER_ALIASES, makeId, validateDate, validateTransaction, validateStoredTransactions, loadWorkspaceState, validateProduct, createProduct, updateProduct, setProductActive, deactivateProduct, addProductAlias, removeProductAlias, findAliasConflicts, matchProductCandidates, reconcileImportProducts, applyProductReconciliation, createImportRecord, appendImportHistory, buildRejectedRowsReport, parseCSV, parseCSVDocument, parseXLSXDocument, suggestColumnMapping, previewImport, validateTransactions, txMetrics, productGroup, aggregate, totalMetrics, fingerprint, findDuplicates};
});
