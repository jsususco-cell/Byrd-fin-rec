// One-time provisioning: creates the 6 tables, 9 relationships, and all
// non-relationship fields inside an EXISTING empty Quickbase app, using
// QB_USER_TOKEN. Safe to re-run (skips tables/relationships that already exist
// by name; field creation was already idempotent via setup-fields.mjs, which
// this script calls at the end).
//
// Usage:  node --env-file=.env.local scripts/provision-app.mjs

const realm = process.env.QB_REALM;
const token = process.env.QB_USER_TOKEN;
const appId = process.env.QB_APP_ID;

if (!realm || !token || !appId) {
  console.error("\n  Missing QB_REALM, QB_USER_TOKEN, or QB_APP_ID in .env.local\n");
  process.exit(1);
}

const headers = {
  "QB-Realm-Hostname": realm,
  Authorization: `QB-USER-TOKEN ${token}`,
  "Content-Type": "application/json",
  "User-Agent": "ByrdsonFinRecon/1.0",
};

async function listTables() {
  const res = await fetch(`https://api.quickbase.com/v1/tables?appId=${appId}`, { headers });
  if (!res.ok) throw new Error(`list tables failed (${res.status}): ${await res.text()}`);
  return res.json();
}

async function createTable(name, singular, plural) {
  const res = await fetch(`https://api.quickbase.com/v1/tables?appId=${appId}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name, singleRecordName: singular, pluralRecordName: plural }),
  });
  if (!res.ok) throw new Error(`create table "${name}" failed (${res.status}): ${await res.text()}`);
  return res.json();
}

async function createRelationship(childTableId, parentTableId, foreignKeyLabel) {
  const res = await fetch(`https://api.quickbase.com/v1/tables/${childTableId}/relationship`, {
    method: "POST",
    headers,
    body: JSON.stringify({ parentTableId, foreignKeyField: { label: foreignKeyLabel } }),
  });
  if (!res.ok) throw new Error(`create relationship ${childTableId}<-${parentTableId} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

const TABLE_SPECS = [
  { key: "Vendors", name: "Vendors", singular: "Vendor", plural: "Vendors" },
  { key: "ImportBatches", name: "Import Batches", singular: "Import Batch", plural: "Import Batches" },
  { key: "BankTransactions", name: "Bank Transactions", singular: "Bank Transaction", plural: "Bank Transactions" },
  { key: "VendorInvoices", name: "Vendor Invoices", singular: "Vendor Invoice", plural: "Vendor Invoices" },
  { key: "ReconciliationMatches", name: "Reconciliation Matches", singular: "Match", plural: "Matches" },
  { key: "Exceptions", name: "Exceptions", singular: "Exception", plural: "Exceptions" },
];

console.log(`Provisioning app ${appId}…\n`);

const existing = await listTables();
const byName = new Map(existing.map((t) => [t.name, t.id]));
const ids = {};
for (const spec of TABLE_SPECS) {
  if (byName.has(spec.name)) {
    ids[spec.key] = byName.get(spec.name);
    console.log(`  Table "${spec.name}" already exists (${ids[spec.key]})`);
    continue;
  }
  const t = await createTable(spec.name, spec.singular, spec.plural);
  ids[spec.key] = t.id;
  console.log(`  Created table "${spec.name}" -> ${t.id}`);
}

console.log("\nRelationships:");
const RELATIONSHIPS = [
  ["BankTransactions", "ImportBatches", "Related Import Batch"],
  ["BankTransactions", "ReconciliationMatches", "Related Match"],
  ["VendorInvoices", "ImportBatches", "Related Import Batch"],
  ["VendorInvoices", "Vendors", "Related Vendor"],
  ["VendorInvoices", "ReconciliationMatches", "Related Match"],
  ["ReconciliationMatches", "BankTransactions", "Related Bank Transaction"],
  ["ReconciliationMatches", "VendorInvoices", "Related Vendor Invoice"],
  ["Exceptions", "BankTransactions", "Related Bank Transaction"],
  ["Exceptions", "VendorInvoices", "Related Vendor Invoice"],
];

// Fetch each child table's existing fields once, to skip relationships already created.
const existingFieldsByTable = {};
for (const [childKey] of RELATIONSHIPS) {
  if (existingFieldsByTable[childKey]) continue;
  const res = await fetch(`https://api.quickbase.com/v1/fields?tableId=${ids[childKey]}`, { headers });
  existingFieldsByTable[childKey] = res.ok ? await res.json() : [];
}

for (const [childKey, parentKey, label] of RELATIONSHIPS) {
  const already = existingFieldsByTable[childKey].some((f) => f.label === label);
  if (already) {
    console.log(`  ${childKey} -> ${parentKey} ("${label}") already exists`);
    continue;
  }
  try {
    await createRelationship(ids[childKey], ids[parentKey], label);
    console.log(`  Created ${childKey} -> ${parentKey} ("${label}")`);
  } catch (e) {
    console.error(`  FAILED ${childKey} -> ${parentKey}: ${e.message}`);
  }
}

console.log("\nTable ids (paste into .env.local):");
console.log(`QB_TABLE_VENDORS=${ids.Vendors}`);
console.log(`QB_TABLE_IMPORT_BATCHES=${ids.ImportBatches}`);
console.log(`QB_TABLE_BANK_TRANSACTIONS=${ids.BankTransactions}`);
console.log(`QB_TABLE_VENDOR_INVOICES=${ids.VendorInvoices}`);
console.log(`QB_TABLE_RECON_MATCHES=${ids.ReconciliationMatches}`);
console.log(`QB_TABLE_EXCEPTIONS=${ids.Exceptions}`);
