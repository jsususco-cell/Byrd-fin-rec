// Discover the field ids in your Quickbase tables so you can fill in lib/config.ts.
//
// Usage:  npm run introspect        (loads .env.local automatically)
//
// Requires QB_REALM + QB_USER_TOKEN in .env.local.

const realm = process.env.QB_REALM;
const token = process.env.QB_USER_TOKEN;
const tables = {
  Vendors: process.env.QB_TABLE_VENDORS,
  ImportBatches: process.env.QB_TABLE_IMPORT_BATCHES,
  BankTransactions: process.env.QB_TABLE_BANK_TRANSACTIONS,
  VendorInvoices: process.env.QB_TABLE_VENDOR_INVOICES,
  ReconciliationMatches: process.env.QB_TABLE_RECON_MATCHES,
  Exceptions: process.env.QB_TABLE_EXCEPTIONS,
};

if (!realm || !token) {
  console.error("\n  Missing QB_REALM or QB_USER_TOKEN in .env.local\n");
  process.exit(1);
}

const headers = {
  "QB-Realm-Hostname": realm,
  Authorization: `QB-USER-TOKEN ${token}`,
  "User-Agent": "ByrdsonFinRecon/1.0",
};

for (const [label, tableId] of Object.entries(tables)) {
  if (!tableId) {
    console.log(`\n===== ${label} =====\n  (no QB_TABLE_* id set in .env.local yet)`);
    continue;
  }
  const res = await fetch(`https://api.quickbase.com/v1/fields?tableId=${tableId}`, { headers });
  if (!res.ok) {
    console.error(`\n${label}: request failed (${res.status})`);
    console.error(await res.text());
    continue;
  }
  const fields = await res.json();
  console.log(`\n===== ${label} (${tableId}) =====`);
  for (const f of fields.sort((a, b) => a.id - b.id)) {
    console.log(`  fid ${String(f.id).padStart(4)}  ${f.fieldType.padEnd(20)}  ${f.label}`);
  }
}
console.log("\nCopy the relevant fids into lib/config.ts.\n");
