// Loads fixtures/sample-bank-statement.csv + the known field values behind the
// fixture invoice PDFs directly into Quickbase via QB_USER_TOKEN — a fast path for
// QA that skips manually clicking through the two Code Pages. It does NOT call
// Gemini (no PDF bytes are sent); the invoice field values below are simply what
// scripts/make-fixture-pdfs.mjs baked into those PDFs, so this exercises the same
// "row in Quickbase" shape as invoice-import.html would produce after extraction.
//
// Usage:  npm run seed-fixtures

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const realm = process.env.QB_REALM;
const token = process.env.QB_USER_TOKEN;

const TABLE = {
  vendors: process.env.QB_TABLE_VENDORS,
  importBatches: process.env.QB_TABLE_IMPORT_BATCHES,
  bankTransactions: process.env.QB_TABLE_BANK_TRANSACTIONS,
  vendorInvoices: process.env.QB_TABLE_VENDOR_INVOICES,
};

if (!realm || !token) {
  console.error("\n  Missing QB_REALM or QB_USER_TOKEN in .env.local\n");
  process.exit(1);
}
for (const [name, id] of Object.entries(TABLE)) {
  if (!id) {
    console.error(`\n  Missing QB_TABLE_* env var for "${name}" in .env.local\n`);
    process.exit(1);
  }
}

// --- FID maps: keep in sync with lib/config.ts ---
const VENDOR_FIELDS = { name: 8, active: 10 };
const IMPORT_BATCH_FIELDS = { batchType: 15, sourceFilename: 10, docCount: 13, status: 16 };
const BANK_TXN_FIELDS = { importBatch: 6, transactionDate: 12, description: 14, amount: 15, reference: 17, bankAccount: 16, matchStatus: 19 };
const VENDOR_INVOICE_FIELDS = {
  importBatch: 6, vendor: 7, invoiceNumber: 13, invoiceDate: 14, dueDate: 15, amount: 16,
  extractedVendorNameRaw: 17, extractionConfidence: 19, paymentStatus: 20,
};

for (const [group, fids] of Object.entries({ VENDOR_FIELDS, IMPORT_BATCH_FIELDS, BANK_TXN_FIELDS, VENDOR_INVOICE_FIELDS })) {
  const missing = Object.entries(fids).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.error(`\n  Fill in ${group} at the top of this script (from lib/config.ts) before seeding: ${missing.join(", ")}\n`);
    process.exit(1);
  }
}

const headers = {
  "QB-Realm-Hostname": realm,
  Authorization: `QB-USER-TOKEN ${token}`,
  "Content-Type": "application/json",
  "User-Agent": "ByrdsonFinRecon/1.0",
};
async function create(tableId, data) {
  const res = await fetch("https://api.quickbase.com/v1/records", {
    method: "POST", headers, body: JSON.stringify({ to: tableId, data, fieldsToReturn: [3] }),
  });
  if (!res.ok) throw new Error(`create failed (${res.status}): ${await res.text()}`);
  return (await res.json()).metadata.createdRecordIds;
}

function parseCsv(text) {
  return text.trim().split(/\r?\n/).map((line) => line.split(","));
}
function normalizeDate(mdY) {
  const [m, d, y] = mdY.split("/");
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

// 1) Bank CSV
const csvPath = join(__dirname, "..", "fixtures", "sample-bank-statement.csv");
const rows = parseCsv(readFileSync(csvPath, "utf8"));
const [header, ...body] = rows;
console.log(`Seeding ${body.length} bank transactions from sample-bank-statement.csv…`);
const [bankBatchId] = await create(TABLE.importBatches, [{
  [IMPORT_BATCH_FIELDS.batchType]: { value: "Bank CSV" },
  [IMPORT_BATCH_FIELDS.sourceFilename]: { value: "sample-bank-statement.csv" },
  [IMPORT_BATCH_FIELDS.status]: { value: "Completed" },
  [IMPORT_BATCH_FIELDS.docCount]: { value: body.length },
}]);
const bankRows = body.map(([date, description, amount, reference, account]) => ({
  [BANK_TXN_FIELDS.importBatch]: { value: bankBatchId },
  [BANK_TXN_FIELDS.transactionDate]: { value: normalizeDate(date) },
  [BANK_TXN_FIELDS.description]: { value: description },
  [BANK_TXN_FIELDS.amount]: { value: Number(amount) },
  [BANK_TXN_FIELDS.reference]: { value: reference || "" },
  [BANK_TXN_FIELDS.bankAccount]: { value: account || "" },
  [BANK_TXN_FIELDS.matchStatus]: { value: "Unmatched" },
}));
await create(TABLE.bankTransactions, bankRows);
console.log(`  -> import batch #${bankBatchId}, ${bankRows.length} transactions created.`);

// 2) Vendor invoices matching the fixture PDFs (see scripts/make-fixture-pdfs.mjs)
console.log("\nSeeding vendor invoices matching fixtures/sample-invoice-*.pdf…");
const [invoiceBatchId] = await create(TABLE.importBatches, [{
  [IMPORT_BATCH_FIELDS.batchType]: { value: "Vendor Invoice PDF" },
  [IMPORT_BATCH_FIELDS.sourceFilename]: { value: "sample-invoice-*.pdf" },
  [IMPORT_BATCH_FIELDS.status]: { value: "Completed" },
  [IMPORT_BATCH_FIELDS.docCount]: { value: 3 },
}]);

async function ensureVendor(name) {
  const [id] = await create(TABLE.vendors, [{ [VENDOR_FIELDS.name]: { value: name }, [VENDOR_FIELDS.active]: { value: true } }]);
  return id;
}

const acmeId = await ensureVendor("Acme Drywall & Framing LLC");
const sunriseId = await ensureVendor("Sunrise Electrical Contractors Inc");

const invoices = [
  { vendor: acmeId, name: "Acme Drywall & Framing LLC", invoiceNumber: "INV-1042", invoiceDate: "2026-06-15", dueDate: "2026-07-15", amount: 4820.0, confidence: "High" },
  // Same vendor + invoice number as above — exercises duplicate-invoice detection
  // if you import fixtures/sample-invoice-1-duplicate.pdf through the Code Page.
  { vendor: sunriseId, name: "Sunrise Electrical Contractors Inc", invoiceNumber: "SE-2231", invoiceDate: "2026-06-20", dueDate: "2026-07-05", amount: 2150.75, confidence: "High" },
];
const invRows = invoices.map((inv) => ({
  [VENDOR_INVOICE_FIELDS.importBatch]: { value: invoiceBatchId },
  [VENDOR_INVOICE_FIELDS.vendor]: { value: inv.vendor },
  [VENDOR_INVOICE_FIELDS.invoiceNumber]: { value: inv.invoiceNumber },
  [VENDOR_INVOICE_FIELDS.invoiceDate]: { value: inv.invoiceDate },
  [VENDOR_INVOICE_FIELDS.dueDate]: { value: inv.dueDate },
  [VENDOR_INVOICE_FIELDS.amount]: { value: inv.amount },
  [VENDOR_INVOICE_FIELDS.extractedVendorNameRaw]: { value: inv.name },
  [VENDOR_INVOICE_FIELDS.extractionConfidence]: { value: inv.confidence },
  [VENDOR_INVOICE_FIELDS.paymentStatus]: { value: "Unpaid" },
}));
await create(TABLE.vendorInvoices, invRows);
console.log(`  -> import batch #${invoiceBatchId}, ${invRows.length} invoices created.`);

console.log(
  "\nSeed complete. Now:\n" +
  "  1) Open exceptions-review.html and click 'Run Matching' — expect:\n" +
  "     - CHECK 1042 ACME DRYWALL FRAMING (-4820.00) auto-matches INV-1042 exactly.\n" +
  "     - SUNRISE ELECTRICAL CONTRACTORS (-2150.72) vs SE-2231 ($2150.75) flags an Amount Mismatch ($0.03 diff).\n" +
  "     - CHECK 1043 UNKNOWN PAYEE (-350.00) ages into an Unmatched Bank Item exception.\n" +
  "  2) Separately, upload fixtures/sample-invoice-1-duplicate.pdf through invoice-import.html\n" +
  "     (same vendor + invoice number as INV-1042) to confirm duplicate detection fires.\n"
);
