const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../bizlens-core.js');

const base = {transaction_id:'TX-1', date:'2026-11-01', product_id:'SKU-1', product_name:'Pen', quantity:100, returned_units:10, unit_price:50, unit_cost:30};

test('revenue, cost and gross profit baseline', () => {
  const t = Core.validateTransaction(base);
  assert.deepEqual(Core.txMetrics(t), {net:90,revenue:4500,cost:2700,profit:1800,hasCost:true,returned:10});
});
test('gross margin and return rate aggregation', () => {
  const t = Core.validateTransaction(base);
  const a = Core.aggregate([t], Core.productGroup)[0];
  assert.equal(a.margin, 40);
  assert.equal(a.returnRate, 10);
});
test('missing unit cost makes profit unavailable', () => {
  const t = Core.validateTransaction({...base, unit_cost:null});
  assert.equal(Core.txMetrics(t).profit, null);
  assert.equal(Core.totalMetrics([t]).profit, null);
});
test('strict calendar date validation rejects impossible dates', () => {
  assert.throws(() => Core.validateTransaction({...base,date:'2026-02-30'}), /valid calendar date/);
  assert.throws(() => Core.validateTransaction({...base,date:'01/11/2026'}), /YYYY-MM-DD/);
});
test('numeric validation rejects blanks, NaN, negatives and excess returns', () => {
  assert.throws(() => Core.validateTransaction({...base,quantity:''}), /quantity is required/);
  assert.throws(() => Core.validateTransaction({...base,unit_price:'NaN'}), /unit_price/);
  assert.throws(() => Core.validateTransaction({...base,returned_units:101}), /cannot exceed quantity/);
  assert.throws(() => Core.validateTransaction({...base,unit_cost:-1}), /unit_cost/);
});
test('CSV parser handles quoted commas and escaped quotes', () => {
  const rows = Core.parseCSV('date,product_name,quantity,unit_price\n2026-11-01,"Pen, blue",2,10\n');
  assert.equal(rows[0].product_name, 'Pen, blue');
});
test('CSV parser rejects duplicate headers, malformed quotes and wrong row width', () => {
  assert.throws(() => Core.parseCSV('date,product_name,quantity,unit_price,quantity\n2026-11-01,P,1,2,1'), /duplicate column/);
  assert.throws(() => Core.parseCSV('date,product_name,quantity,unit_price\n2026-11-01,"Pen,2,10'), /never closed/);
  assert.throws(() => Core.parseCSV('date,product_name,quantity,unit_price\n2026-11-01,P,2'), /expected 4/);
});
test('import validation requires all required columns and valid row data', () => {
  const rows = Core.parseCSV('date,product_name,quantity,unit_price\n2026-11-01,Pen,10,5');
  assert.equal(Core.validateTransactions(rows)[0].quantity, 10);
  assert.throws(() => Core.validateTransactions([{date:'2026-11-01',product_name:'Pen',quantity:'x',unit_price:5}]), /quantity/);
});
test('duplicate detection catches repeated transaction IDs and matching records', () => {
  const existing = [Core.validateTransaction(base)];
  const incoming = [Core.validateTransaction({...base,transaction_id:'TX-OTHER'}), Core.validateTransaction({...base,transaction_id:'TX-1',date:'2026-11-02'})];
  const duplicates = Core.findDuplicates(existing, incoming);
  assert.deepEqual(duplicates.map(x=>x.incomingIndex), [0,1]);
});
test('product aggregation groups by SKU even when display names differ', () => {
  const a = Core.validateTransaction({...base,product_name:'Pen'});
  const b = Core.validateTransaction({...base,transaction_id:'TX-2',product_name:'Pen - Blue'});
  assert.equal(Core.aggregate([a,b],Core.productGroup).length, 1);
  assert.equal(Core.totalMetrics([a,b]).products, 1);
});
test('different SKUs with same product name remain separate', () => {
  const a = Core.validateTransaction(base);
  const b = Core.validateTransaction({...base,transaction_id:'TX-2',product_id:'SKU-2'});
  assert.equal(Core.aggregate([a,b],Core.productGroup).length, 2);
});
test('stored data corruption is reported, not silently replaced by demo data', () => {
  const result = Core.validateStoredTransactions([base,{...base,date:'bad'}]);
  assert.equal(result.valid.length, 1);
  assert.equal(result.invalidCount, 1);
});

test('provided sample-data.csv imports cleanly with stable unique IDs', () => {
  const csv = fs.readFileSync(path.join(__dirname, '..', 'sample-data.csv'), 'utf8');
  const rows = Core.validateTransactions(Core.parseCSV(csv));
  assert.equal(rows.length, 33);
  assert.equal(new Set(rows.map(r => r.transaction_id)).size, 33);
  assert.equal(Core.totalMetrics(rows).products, 7);
  assert.equal(Core.totalMetrics(rows).revenue, 736842);
  assert.equal(Core.totalMetrics(rows).profit, 273942);
});

test('Stage 2: flexible source headers are detected without canonical headers', () => {
  const doc = Core.parseCSVDocument('Sale Date,Product,Qty,Price,SKU\n2026-11-01,Pen,2,5,P-1');
  const suggestion = Core.suggestColumnMapping(doc.headers);
  assert.equal(suggestion.mapping.date, 'sale_date');
  assert.equal(suggestion.mapping.product_name, 'product');
  assert.equal(suggestion.mapping.quantity, 'qty');
  assert.equal(suggestion.mapping.unit_price, 'price');
  assert.equal(suggestion.mapping.product_id, 'sku');
});
test('Stage 2: row-level import validation keeps valid rows and reports invalid source rows', () => {
  const doc = Core.parseCSVDocument('Date,Product,Qty,Price\n2026-11-01,Pen,2,5\n2026-02-30,Pencil,3,4');
  const mapping = Core.suggestColumnMapping(doc.headers).mapping;
  const result = Core.previewImport(doc, mapping);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.rejected.length, 1);
  assert.equal(result.rejected[0].sourceRow, 3);
  assert.match(result.rejected[0].errors[0], /valid calendar date/);
});
test('Stage 2: missing required source columns must be mapped before preview', () => {
  const doc = Core.parseCSVDocument('Date,Product,Qty\n2026-11-01,Pen,2');
  const mapping = Core.suggestColumnMapping(doc.headers).mapping;
  assert.throws(() => Core.previewImport(doc, mapping), /unit_price/);
});
test('Stage 2: ambiguous aliases are not silently selected', () => {
  const doc = Core.parseCSVDocument('Date,Product,Qty,Quantity,Price\n2026-11-01,Pen,2,2,5');
  const suggestion = Core.suggestColumnMapping(doc.headers);
  assert.equal(suggestion.mapping.quantity, undefined);
  assert.ok(suggestion.ambiguous.some(x => x.field === 'quantity'));
});
test('Stage 2: duplicate columns cannot be mapped to multiple canonical fields', () => {
  const doc = Core.parseCSVDocument('Date,Product,Qty,Price\n2026-11-01,Pen,2,5');
  assert.throws(() => Core.previewImport(doc, {date:'date',product_name:'product',quantity:'qty',unit_price:'price',unit_cost:'price'}), /mapped to both/);
});
test('Stage 2: duplicate rows are excluded from accepted import while row-level rejects remain visible', () => {
  const existing = [Core.validateTransaction({...base, transaction_id:'EXISTING'})];
  const doc = Core.parseCSVDocument('Date,Product,Qty,Price,Cost,Returns,SKU\n2026-11-01,Pen,100,50,30,10,SKU-1\n2026-11-03,Pencil,2,5,2,0,SKU-2');
  const mapping = Core.suggestColumnMapping(doc.headers).mapping;
  const result = Core.previewImport(doc, mapping, existing, 'append');
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.accepted.length, 1);
  assert.equal(result.accepted[0].product_name, 'Pencil');
});


test('XLSX parser reads shared strings, inline strings and Excel date serials', async () => {
  const file = path.join(__dirname, 'fixtures', 'import-smoke.xlsx');
  const bytes = fs.readFileSync(file);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const document = await Core.parseXLSXDocument(buffer);
  assert.deepEqual(document.headers, ['Sale Date', 'Product', 'Qty', 'Price']);
  assert.equal(document.rows.length, 2);
  assert.equal(document.rows[0].values['Product'], 'Pen, blue');
  assert.equal(document.rows[0].values['Sale Date'], '2026-11-01');
  assert.equal(document.rows[1].values['Product'], 'Notebook');
  const mapping = Core.suggestColumnMapping(document.headers).mapping;
  const preview = Core.previewImport(document, mapping);
  assert.equal(preview.accepted.length, 2);
  assert.equal(preview.accepted[0].unit_price, 12.5);
  const manuallyMapped = {...document, headers:['Date of Sale', 'Product', 'Qty', 'Price'], rows:document.rows.map(row => ({...row, values:{'Date of Sale':row.values['Sale Date'], Product:row.values.Product, Qty:row.values.Qty, Price:row.values.Price}}))};
  const manualPreview = Core.previewImport(manuallyMapped, {date:'Date of Sale', product_name:'Product', quantity:'Qty', unit_price:'Price'});
  assert.equal(manualPreview.accepted[0].date, '2026-11-01');
});


test('provided sample-data.xlsx imports all 33 sample transactions', async () => {
  const file = path.join(__dirname, '..', 'sample-data.xlsx');
  const bytes = fs.readFileSync(file);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const document = await Core.parseXLSXDocument(buffer);
  const mapping = Core.suggestColumnMapping(document.headers).mapping;
  const preview = Core.previewImport(document, mapping);
  assert.equal(document.rows.length, 33);
  assert.equal(preview.accepted.length, 33);
  assert.equal(preview.rejected.length, 0);
  assert.equal(Core.totalMetrics(preview.accepted).revenue, 736842);
});


test('XLSX parser rejects invalid ZIP input with a readable error', async () => {
  await assert.rejects(() => Core.parseXLSXDocument(new Uint8Array([1,2,3,4]).buffer), /valid .xlsx ZIP container/);
});

test('validateTransaction preserves optional master_product_id and omits it when empty', () => {
  const withMaster = Core.validateTransaction({
    date: '2026-11-10', product_id: 'NB201', master_product_id: 'PRD-001',
    product_name: 'Classmate Notebook', quantity: 5, unit_price: 55
  });
  assert.equal(withMaster.master_product_id, 'PRD-001');
  const withoutMaster = Core.validateTransaction({
    date: '2026-11-10', product_id: 'NB201',
    product_name: 'Classmate Notebook', quantity: 5, unit_price: 55
  });
  assert.equal('master_product_id' in withoutMaster, false);
  assert.throws(() => Core.validateTransaction({
    date: '2026-11-10', product_name: 'Item', quantity: 1, unit_price: 10,
    master_product_id: 'P'.repeat(61)
  }), /master_product_id must be 60 characters/);
});

test('loadWorkspaceState migrates v1 transaction array to v2 workspace without data loss', () => {
  const v1 = JSON.stringify([{
    transaction_id: 'TX-1', date: '2026-11-01', product_id: 'PEN101',
    product_name: 'Octane Ball Pen', category: 'Pens', region: 'Lucknow',
    quantity: 10, returned_units: 1, unit_price: 10, unit_cost: 6
  }]);
  const res = Core.loadWorkspaceState(null, v1);
  assert.equal(res.state, 'saved');
  assert.equal(res.migratedFromV1, true);
  assert.equal(res.rawBackup, null);
  assert.equal(res.workspace.schemaVersion, 2);
  assert.equal(res.workspace.transactions.length, 1);
  assert.equal(res.workspace.transactions[0].transaction_id, 'TX-1');
  assert.deepEqual(res.workspace.products, []);
  assert.deepEqual(res.workspace.aliases, []);
});

test('loadWorkspaceState reports error on corrupt v1 or v2 JSON and never loads demo data', () => {
  const badV1 = Core.loadWorkspaceState(null, '{not-json');
  assert.equal(badV1.state, 'error');
  assert.equal(badV1.workspace.transactions.length, 0);
  const badV2 = Core.loadWorkspaceState(JSON.stringify({schemaVersion: 99, transactions: []}), '[]');
  assert.equal(badV2.state, 'error');
  assert.equal(badV2.workspace.transactions.length, 0);
});

test('loadWorkspaceState preserves rawBackup when partial invalid records exist during v1 migration', () => {
  const mixedV1 = JSON.stringify([
    {transaction_id: 'TX-OK', date: '2026-11-01', product_name: 'Pen', quantity: 2, unit_price: 10},
    {transaction_id: 'TX-BAD', date: '2026-02-30', product_name: 'Pen', quantity: 2, unit_price: 10}
  ]);
  const res = Core.loadWorkspaceState(null, mixedV1);
  assert.equal(res.state, 'saved');
  assert.equal(res.migratedFromV1, true);
  assert.equal(res.workspace.transactions.length, 1);
  assert.equal(res.rawBackup, mixedV1);
  assert.match(res.warning, /1 invalid stored record/);
});

test('Product Master: createProduct enforces mandatory internal ID, optional SKU, and unique SKU when present', () => {
  const r1 = Core.createProduct([], {name: 'Classmate Notebook', sku: 'NB201', category: 'Notebooks'});
  assert.match(r1.product.id, /^PRD-/);
  assert.equal(r1.product.sku, 'NB201');
  assert.equal(r1.product.active, true);

  // Multiple products without SKU are allowed
  const r2 = Core.createProduct(r1.products, {name: 'Unbranded Pen'});
  const r3 = Core.createProduct(r2.products, {name: 'Unbranded Pencil', sku: ''});
  assert.equal(r2.product.sku, null);
  assert.equal(r3.product.sku, null);
  assert.equal(r3.products.length, 3);

  // Duplicate SKU (case-insensitive) is rejected
  assert.throws(() => Core.createProduct(r3.products, {name: 'Another Notebook', sku: ' nb201 '}), /already assigned/);

  // Same product name with different SKU is allowed as a separate product
  const r4 = Core.createProduct(r3.products, {name: 'Classmate Notebook', sku: 'NB202'});
  assert.equal(r4.products.length, 4);
});

test('Product Master: updateProduct and deactivateProduct preserve identity and enforce SKU uniqueness', () => {
  const r1 = Core.createProduct([], {id: 'PRD-1', name: 'Pen A', sku: 'P001'}, '2026-11-01T00:00:00.000Z');
  const r2 = Core.createProduct(r1.products, {id: 'PRD-2', name: 'Pen B', sku: 'P002'}, '2026-11-01T00:00:00.000Z');

  assert.throws(() => Core.updateProduct(r2.products, 'PRD-2', {sku: 'p001'}), /already assigned/);

  const updated = Core.updateProduct(r2.products, 'PRD-2', {name: 'Pen B Plus', category: 'Pens'}, '2026-11-02T00:00:00.000Z');
  assert.equal(updated.product.id, 'PRD-2');
  assert.equal(updated.product.created_at, '2026-11-01T00:00:00.000Z');
  assert.equal(updated.product.updated_at, '2026-11-02T00:00:00.000Z');
  assert.equal(updated.product.name, 'Pen B Plus');

  const deactivated = Core.deactivateProduct(updated.products, 'PRD-2', '2026-11-03T00:00:00.000Z');
  assert.equal(deactivated.product.active, false);
  assert.equal(deactivated.products.length, 2);
});

test('Product Master: alias management blocks duplicate per product and flags cross-product ambiguity', () => {
  const p1 = Core.createProduct([], {id: 'PRD-1', name: 'Classmate 100 Pages', sku: 'NB100'});
  const p2 = Core.createProduct(p1.products, {id: 'PRD-2', name: 'Classmate 200 Pages', sku: 'NB200'});

  const a1 = Core.addProductAlias(p2.products, [], 'PRD-1', 'Classmate Notebook');
  assert.equal(a1.ambiguous, false);
  assert.throws(() => Core.addProductAlias(p2.products, a1.aliases, 'PRD-1', '  classmate   notebook '), /already linked/);

  const a2 = Core.addProductAlias(p2.products, a1.aliases, 'PRD-2', 'Classmate Notebook');
  assert.equal(a2.ambiguous, true);
  assert.deepEqual(a2.conflictingProductIds, ['PRD-1']);

  const conflicts = Core.findAliasConflicts(a2.aliases);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].normalized_alias, 'classmate notebook');

  const afterRemove = Core.removeProductAlias(a2.aliases, a2.alias.id);
  assert.equal(Core.findAliasConflicts(afterRemove).length, 0);
});

test('Product Master: matchProductCandidates matches SKU/alias deterministically and flags ambiguity without fuzzy merging', () => {
  let products = Core.createProduct([], {id: 'PRD-1', name: 'Classmate 100 Pages', sku: 'NB100'}).products;
  products = Core.createProduct(products, {id: 'PRD-2', name: 'Classmate 200 Pages', sku: 'NB200'}).products;
  products = Core.createProduct(products, {id: 'PRD-3', name: 'Old Marker', sku: 'MK001', active: false}).products;
  let aliases = Core.addProductAlias(products, [], 'PRD-1', 'Classmate 100p').aliases;
  aliases = Core.addProductAlias(products, aliases, 'PRD-1', 'Classmate').aliases;
  aliases = Core.addProductAlias(products, aliases, 'PRD-2', 'Classmate').aliases;

  assert.equal(Core.matchProductCandidates(products, aliases, {sku: 'nb100', name: 'Anything'}).status, 'matched');
  assert.equal(Core.matchProductCandidates(products, aliases, {name: 'Classmate 100p'}).status, 'matched');
  assert.equal(Core.matchProductCandidates(products, aliases, {name: 'Classmate'}).status, 'ambiguous');
  assert.equal(Core.matchProductCandidates(products, aliases, {sku: 'MK001'}).status, 'review');
  assert.equal(Core.matchProductCandidates(products, aliases, {name: 'Classmate 172 Pages'}).status, 'unmatched');
});

test('Task 2.4.4: reconcileImportProducts groups distinct incoming products and never auto-merges ambiguous items', () => {
  let products = Core.createProduct([], {id: 'PRD-1', name: 'Classmate 100 Pages', sku: 'NB100', category: 'Notebooks'}).products;
  products = Core.createProduct(products, {id: 'PRD-2', name: 'Classmate 200 Pages', sku: 'NB200', category: 'Notebooks'}).products;
  let aliases = Core.addProductAlias(products, [], 'PRD-1', 'Classmate').aliases;
  aliases = Core.addProductAlias(products, aliases, 'PRD-2', 'Classmate').aliases;

  const incoming = [
    {date: '2026-11-01', product_id: 'NB100', product_name: 'Classmate 100p', quantity: 5, unit_price: 50},
    {date: '2026-11-02', product_id: 'NB100', product_name: 'Classmate 100p', quantity: 3, unit_price: 50},
    {date: '2026-11-03', product_id: '', product_name: 'Classmate', quantity: 2, unit_price: 60},
    {date: '2026-11-04', product_id: 'PEN999', product_name: 'New Gel Pen', quantity: 10, unit_price: 20}
  ];

  const rec = Core.reconcileImportProducts(incoming, products, aliases);
  assert.equal(rec.groups.length, 3);
  assert.equal(rec.summary.matched, 1);
  assert.equal(rec.summary.ambiguous, 1);
  assert.equal(rec.summary.unmatched, 1);
  assert.equal(rec.groups[0].suggestedProductId, 'PRD-1');
  assert.equal(rec.groups[1].suggestedProductId, null);
  assert.equal(rec.groups[2].suggestedProductId, null);
});

test('Task 2.4.4: applyProductReconciliation links, creates, leaves unresolved, and preserves original product_name/product_id', () => {
  let products = Core.createProduct([], {id: 'PRD-1', name: 'Classmate 100 Pages', sku: 'NB100', category: 'Notebooks'}).products;
  const incoming = [
    {date: '2026-11-01', product_id: 'NB100', product_name: 'Classmate 100p', quantity: 5, unit_price: 50},
    {date: '2026-11-03', product_id: '', product_name: 'Mystery Item', quantity: 2, unit_price: 60},
    {date: '2026-11-04', product_id: 'PEN999', product_name: 'New Gel Pen', category: 'Pens', quantity: 10, unit_price: 20}
  ];

  const rec = Core.reconcileImportProducts(incoming, products, []);
  const decisions = {
    'sku:nb100': {type: 'link', productId: 'PRD-1', addAlias: true},
    'name:mystery item': {type: 'unresolved'},
    'sku:pen999': {type: 'create'}
  };
  const applied = Core.applyProductReconciliation(incoming, rec.groups, decisions, products, []);
  assert.equal(applied.summary.linked, 2);
  assert.equal(applied.summary.created, 1);
  assert.equal(applied.summary.unresolved, 1);
  assert.equal(applied.products.length, 2);
  assert.equal(applied.aliases.length, 1);
  assert.equal(applied.transactions[0].master_product_id, 'PRD-1');
  assert.equal(applied.transactions[0].product_name, 'Classmate 100p');
  assert.equal('master_product_id' in applied.transactions[1], false);
  assert.match(applied.transactions[2].master_product_id, /^PRD-/);
});

test('Task 2.4.5: productGroup and aggregate consolidate transactions by canonical master_product_id', () => {
  const products = Core.createProduct([], {id: 'PRD-100', name: 'Classmate Notebook 172p', sku: 'NB201', category: 'Notebooks'}).products;
  const tx1 = Core.validateTransaction({
    transaction_id: 'TX-A', date: '2026-11-01', product_id: 'NB201', master_product_id: 'PRD-100',
    product_name: 'Classmate 172 Pages', category: 'Stationery', quantity: 10, unit_price: 50, unit_cost: 30
  });
  const tx2 = Core.validateTransaction({
    transaction_id: 'TX-B', date: '2026-11-02', product_id: '', master_product_id: 'PRD-100',
    product_name: 'Notebook Classmate', category: 'General', quantity: 5, unit_price: 50, unit_cost: 30
  });
  const txUnresolved = Core.validateTransaction({
    transaction_id: 'TX-C', date: '2026-11-03', product_id: '',
    product_name: 'Loose Pen', quantity: 4, unit_price: 10, unit_cost: 5
  });

  const grouped = Core.aggregate([tx1, tx2, txUnresolved], t => Core.productGroup(t, products));
  assert.equal(grouped.length, 2);

  const masterRow = grouped.find(g => g.id === 'master:PRD-100');
  assert.equal(masterRow.key, 'Classmate Notebook 172p');
  assert.equal(masterRow.masterCategory, 'Notebooks');
  assert.equal(masterRow.isMasterLinked, true);
  assert.equal(masterRow.revenue, 750);
  assert.equal(masterRow.profit, 300);

  const unresRow = grouped.find(g => g.id === 'name:loose pen');
  assert.equal(unresRow.isMasterLinked, false);
  assert.equal(unresRow.revenue, 40);

  const totals = Core.totalMetrics([tx1, tx2, txUnresolved], products);
  assert.equal(totals.products, 2);
  assert.equal(totals.unresolvedRecords, 1);
  assert.equal(totals.revenue, 790);
});

test('Task 2.4.6: end-to-end CSV import, reconciliation, and canonical analytics consolidation', () => {
  const csv1 = 'Date,Product,SKU,Qty,Price,Cost\n2026-11-01,Classmate Notebook,NB201,4,55,35';
  const doc1 = Core.parseCSVDocument(csv1);
  const p1 = Core.previewImport(doc1, Core.suggestColumnMapping(doc1.headers).mapping);
  const rec1 = Core.reconcileImportProducts(p1.accepted, [], []);
  const applied1 = Core.applyProductReconciliation(p1.accepted, rec1.groups, {'sku:nb201': {type: 'create'}}, [], []);

  assert.equal(applied1.products.length, 1);
  const masterId = applied1.products[0].id;

  const csv2 = 'Date,Product,Qty,Price,Cost\n2026-11-05,Classmate 172 Pages,6,55,35';
  const doc2 = Core.parseCSVDocument(csv2);
  const p2 = Core.previewImport(doc2, Core.suggestColumnMapping(doc2.headers).mapping, applied1.transactions);
  const rec2 = Core.reconcileImportProducts(p2.accepted, applied1.products, applied1.aliases);
  const applied2 = Core.applyProductReconciliation(
    p2.accepted, rec2.groups,
    {'name:classmate 172 pages': {type: 'link', productId: masterId, addAlias: true}},
    applied1.products, applied1.aliases
  );

  const allTxs = [...applied1.transactions, ...applied2.transactions];
  const agg = Core.aggregate(allTxs, t => Core.productGroup(t, applied2.products));
  assert.equal(agg.length, 1);
  assert.equal(agg[0].key, 'Classmate Notebook');
  assert.equal(agg[0].net, 10);
  assert.equal(agg[0].revenue, 550);
  assert.equal(agg[0].profit, 200);
  assert.equal(applied2.aliases.length, 1);
});

test('Task 2.4.6: deactivated product preserves historical analytics and flags new imports for review', () => {
  const created = Core.createProduct([], {id: 'PRD-OLD', name: 'Old Marker', sku: 'MK01', category: 'Pens'});
  const tx = Core.validateTransaction({
    transaction_id: 'TX-OLD', date: '2026-10-01', product_id: 'MK01', master_product_id: 'PRD-OLD',
    product_name: 'Old Marker', quantity: 5, unit_price: 20, unit_cost: 12
  });
  const deactivated = Core.deactivateProduct(created.products, 'PRD-OLD');

  const agg = Core.aggregate([tx], t => Core.productGroup(t, deactivated.products));
  assert.equal(agg.length, 1);
  assert.equal(agg[0].revenue, 100);
  assert.equal(agg[0].profit, 40);

  const incoming = [Core.validateTransaction({date: '2026-11-15', product_id: 'MK01', product_name: 'Old Marker', quantity: 2, unit_price: 20})];
  const rec = Core.reconcileImportProducts(incoming, deactivated.products, []);
  assert.equal(rec.groups[0].status, 'review');
  assert.equal(rec.groups[0].suggestedProductId, null);
});

test('Task 2.4.6: workspace v1 to v2 migration and v2 round-trip preserve products, aliases, and master links', () => {
  const v1Raw = JSON.stringify([{
    transaction_id: 'TX-V1', date: '2026-10-10', product_id: 'PEN1', product_name: 'Blue Pen',
    quantity: 3, unit_price: 10, unit_cost: 6
  }]);
  const migrated = Core.loadWorkspaceState(null, v1Raw);
  assert.equal(migrated.migratedFromV1, true);

  const prodRes = Core.createProduct(migrated.workspace.products, {id: 'PRD-V2', name: 'Blue Pen Official', sku: 'PEN1'});
  const aliasRes = Core.addProductAlias(prodRes.products, migrated.workspace.aliases, 'PRD-V2', 'Blue Pen');
  const v2Payload = JSON.stringify({
    schemaVersion: 2,
    transactions: [{...migrated.workspace.transactions[0], master_product_id: 'PRD-V2'}],
    products: prodRes.products,
    aliases: aliasRes.aliases
  });

  const reloaded = Core.loadWorkspaceState(v2Payload, v1Raw);
  assert.equal(reloaded.state, 'saved');
  assert.equal(reloaded.migratedFromV1, false);
  assert.equal(reloaded.workspace.products.length, 1);
  assert.equal(reloaded.workspace.aliases.length, 1);
  assert.equal(reloaded.workspace.transactions[0].master_product_id, 'PRD-V2');
});

test('Stage 2.5: createImportRecord and appendImportHistory record audit details, cap samples, and order newest-first', () => {
  const manyRejected = Array.from({length: 65}, (_, i) => ({
    sourceRow: i + 2,
    errors: ['bad date'],
    values: {Date: 'bad', Product: `Item ${i}`}
  }));
  const r1 = Core.appendImportHistory([], {
    filename: 'sales-nov.xlsx',
    source_type: 'xlsx',
    worksheet: 'Sheet1',
    mode: 'append',
    total_rows: 100,
    accepted_rows: 30,
    rejected_rows: 65,
    duplicate_rows: 5,
    reconciliation_summary: {linked: 20, created: 5, unresolved: 5},
    headers: ['Date', 'Product'],
    rejected_sample: manyRejected
  }, 2, '2026-12-01T10:00:00.000Z');

  assert.match(r1.entry.id, /^IMP-/);
  assert.equal(r1.entry.source_type, 'xlsx');
  assert.equal(r1.entry.rejected_sample.length, 50);
  assert.equal(r1.history.length, 1);

  const r2 = Core.appendImportHistory(r1.history, {filename: 'sales-dec.csv', total_rows: 10, accepted_rows: 10}, 2, '2026-12-02T10:00:00.000Z');
  const r3 = Core.appendImportHistory(r2.history, {filename: 'sales-jan.csv', total_rows: 5, accepted_rows: 5}, 2, '2026-12-03T10:00:00.000Z');
  assert.equal(r3.history.length, 2);
  assert.equal(r3.history[0].filename, 'sales-jan.csv');
  assert.equal(r3.history[1].filename, 'sales-dec.csv');
});

test('Stage 2.5: buildRejectedRowsReport and workspace v2 importHistory persistence', () => {
  const rep = Core.buildRejectedRowsReport(
    [{sourceRow: 3, errors: ['date invalid', 'qty invalid'], values: {Date: '2026-02-30', Qty: '0'}}],
    ['Date', 'Qty']
  );
  assert.deepEqual(rep.headers, ['source_row', 'errors', 'Date', 'Qty']);
  assert.deepEqual(rep.rows[0], [3, 'date invalid; qty invalid', '2026-02-30', '0']);

  const v2NoHist = Core.loadWorkspaceState(JSON.stringify({schemaVersion: 2, transactions: [], products: [], aliases: []}), null);
  assert.deepEqual(v2NoHist.workspace.importHistory, []);

  const entry = Core.createImportRecord({filename: 'test.csv', total_rows: 1, accepted_rows: 1});
  const v2WithHist = Core.loadWorkspaceState(JSON.stringify({schemaVersion: 2, transactions: [], products: [], aliases: [], importHistory: [entry]}), null);
  assert.equal(v2WithHist.workspace.importHistory.length, 1);
  assert.equal(v2WithHist.workspace.importHistory[0].filename, 'test.csv');
});

test('Stage 2.6: decimal currency math avoids IEEE-754 floating-point drift', () => {
  const tx = Core.validateTransaction({
    date: '2026-12-01', product_name: 'Decimal Item', quantity: 3, unit_price: 19.99, unit_cost: 10.15
  });
  const m = Core.txMetrics(tx);
  assert.equal(m.revenue, 59.97);
  assert.equal(m.cost, 30.45);
  assert.equal(m.profit, 29.52);
});

test('Stage 2.6: 100% return rate yields zero net revenue and null margin without NaN', () => {
  const tx = Core.validateTransaction({
    date: '2026-12-01', product_name: 'Returned Item', quantity: 5, returned_units: 5, unit_price: 100, unit_cost: 60
  });
  const agg = Core.aggregate([tx], t => Core.productGroup(t))[0];
  assert.equal(agg.net, 0);
  assert.equal(agg.revenue, 0);
  assert.equal(agg.profit, 0);
  assert.equal(agg.margin, null);
  assert.equal(agg.returnRate, 100);
});

test('Stage 2.6: mixed unit-cost availability isolates profit per product and marks overall profit unavailable', () => {
  const withCost = Core.validateTransaction({
    date: '2026-12-01', product_id: 'A1', product_name: 'Item A', quantity: 2, unit_price: 50, unit_cost: 30
  });
  const withoutCost = Core.validateTransaction({
    date: '2026-12-01', product_id: 'B1', product_name: 'Item B', quantity: 3, unit_price: 40, unit_cost: null
  });
  const agg = Core.aggregate([withCost, withoutCost], t => Core.productGroup(t));
  const rowA = agg.find(r => r.key === 'Item A');
  const rowB = agg.find(r => r.key === 'Item B');
  assert.equal(rowA.profit, 40);
  assert.equal(rowB.profit, null);
  assert.equal(Core.totalMetrics([withCost, withoutCost]).profit, null);
});

test('Stage 2.6: loadWorkspaceState excludes malformed v2 products/aliases safely with rawBackup', () => {
  const v2Raw = JSON.stringify({
    schemaVersion: 2,
    transactions: [{transaction_id: 'TX-1', date: '2026-12-01', product_name: 'Pen', quantity: 1, unit_price: 10}],
    products: [{id: 'PRD-1', name: 'Pen'}, {id: 'PRD-BAD', name: ''}],
    aliases: [{id: 'ALS-1', product_id: 'PRD-1', alias: 'Ball Pen'}, {id: 'ALS-BAD', product_id: 'PRD-1', alias: ''}],
    importHistory: []
  });
  const res = Core.loadWorkspaceState(v2Raw, null);
  assert.equal(res.state, 'saved');
  assert.equal(res.workspace.products.length, 1);
  assert.equal(res.workspace.aliases.length, 1);
  assert.equal(res.rawBackup, v2Raw);
  assert.match(res.warning, /2 invalid stored record/);
});
