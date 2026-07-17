// Idempotently create the non-relationship fields for all 6 reconciliation tables.
// Skips any field whose label already exists on that table. Prints resulting fids.
//
// IMPORTANT — relationship (FK) fields are NOT created by this script. Quickbase
// relationships must be added in the UI (table ▸ Relationships ▸ New relationship),
// which auto-creates the "Related X" reference field on the child table. Create these
// six relationships first, then run this script for the rest, then `npm run introspect`
// to get every fid (including the relationship fields) for lib/config.ts:
//   BankTransactions.importBatch      -> ImportBatches   (child: BankTransactions)
//   BankTransactions.relatedMatch     -> ReconciliationMatches
//   VendorInvoices.importBatch        -> ImportBatches
//   VendorInvoices.vendor             -> Vendors
//   VendorInvoices.relatedMatch       -> ReconciliationMatches
//   ReconciliationMatches.bankTransaction -> BankTransactions
//   ReconciliationMatches.vendorInvoice    -> VendorInvoices
//   Exceptions.bankTransaction        -> BankTransactions
//   Exceptions.vendorInvoice          -> VendorInvoices
//
// Usage:  npm run setup-fields   (loads .env.local automatically)

const realm = process.env.QB_REALM;
const token = process.env.QB_USER_TOKEN;

const TABLES = {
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
  "Content-Type": "application/json",
  "User-Agent": "ByrdsonFinRecon/1.0",
};

const choice = (choices) => ({ fieldType: "text-multiple-choice", properties: { choices } });

// label -> field spec, per table. Relationship fields are intentionally excluded.
const FIELD_DEFS = {
  Vendors: {
    "Vendor Name": { fieldType: "text" },
    "Tax ID / EIN": { fieldType: "text" },
    "Default Terms": choice(["Due on Receipt", "Net 15", "Net 30", "Net 45", "Net 60"]),
    "Active": { fieldType: "checkbox" },
  },
  ImportBatches: {
    "Batch Type": choice(["Bank CSV", "Vendor Invoice PDF"]),
    "Source Filename": { fieldType: "text" },
    "Uploaded By": { fieldType: "user" },
    "Uploaded Date": { fieldType: "date" },
    "Doc/Row Count": { fieldType: "numeric" },
    "Status": choice(["Processing", "Completed", "Failed"]),
    "Error Notes": { fieldType: "text-multi-line" },
  },
  BankTransactions: {
    "Transaction Date": { fieldType: "date" },
    "Post Date": { fieldType: "date" },
    "Description": { fieldType: "text" },
    "Amount": { fieldType: "currency" },
    "Bank Account": { fieldType: "text" },
    "Reference / Check #": { fieldType: "text" },
    "Match Status": choice(["Unmatched", "Matched", "Exception"]),
    "Notes": { fieldType: "text-multi-line" },
  },
  VendorInvoices: {
    "Invoice Number": { fieldType: "text" },
    "Invoice Date": { fieldType: "date" },
    "Due Date": { fieldType: "date" },
    "Amount": { fieldType: "currency" },
    "Extracted Vendor Name (Raw)": { fieldType: "text" },
    "Source PDF": { fieldType: "file" },
    "Extraction Confidence": choice(["High", "Low", "Manual"]),
    "Payment Status": choice(["Unpaid", "Matched", "Exception"]),
  },
  ReconciliationMatches: {
    "Match Type": choice(["Bank-to-Vendor-Invoice", "Bank-to-Manual-Ledger"]),
    "Manual Ledger Description": { fieldType: "text" },
    "Match Method": choice(["Auto", "Manual"]),
    "Amount Difference": { fieldType: "currency" },
    "Matched Date": { fieldType: "date" },
    "Matched By": { fieldType: "user" },
    "Status": choice(["Confirmed", "Reversed"]),
  },
  Exceptions: {
    "Exception Type": choice([
      "Amount Mismatch",
      "Duplicate Invoice",
      "Unmatched Bank Item",
      "Unmatched Invoice Past Due",
    ]),
    "Detected Date": { fieldType: "date" },
    "Description": { fieldType: "text-multi-line" },
    "Status": choice(["Open", "Resolved", "Ignored"]),
    "Resolution Notes": { fieldType: "text-multi-line" },
    "Resolved By": { fieldType: "user" },
    "Resolved Date": { fieldType: "date" },
  },
};

for (const [tableName, tableId] of Object.entries(TABLES)) {
  if (!tableId) {
    console.log(`\nSkipping ${tableName}: no QB_TABLE_* id set in .env.local yet.`);
    continue;
  }
  const existRes = await fetch(`https://api.quickbase.com/v1/fields?tableId=${tableId}`, { headers });
  if (!existRes.ok) {
    console.error(`\n${tableName} (${tableId}): failed to list fields (${existRes.status})`);
    console.error(await existRes.text());
    continue;
  }
  const existing = await existRes.json();
  const byLabel = new Map(existing.map((f) => [f.label, f.id]));

  const result = {};
  for (const [label, spec] of Object.entries(FIELD_DEFS[tableName])) {
    if (byLabel.has(label)) {
      result[label] = { id: byLabel.get(label), created: false };
      continue;
    }
    const res = await fetch(`https://api.quickbase.com/v1/fields?tableId=${tableId}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ label, addToForms: true, ...spec }),
    });
    if (!res.ok) {
      console.error(`FAILED to create "${label}" on ${tableName} (${res.status}): ${await res.text()}`);
      continue;
    }
    const f = await res.json();
    result[label] = { id: f.id, created: true };
  }

  console.log(`\n${tableName} (${tableId}):`);
  for (const [label, info] of Object.entries(result)) {
    console.log(`  fid ${String(info.id).padStart(4)}  ${info.created ? "(created)" : "(existing)"}  ${label}`);
  }
}

console.log(
  "\nDone. Now create the 9 relationship fields listed at the top of this file (in the QB UI),\n" +
    "then run `npm run introspect` and paste every fid into lib/config.ts.\n"
);
