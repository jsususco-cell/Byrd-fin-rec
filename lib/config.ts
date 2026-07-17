// Central Quickbase configuration.
//
// Table IDs and field IDs (fids) below are placeholders until you:
//   1) create the app + 6 empty tables in the Quickbase UI,
//   2) fill in QB_TABLE_* in .env.local,
//   3) run `npm run setup-fields` (creates missing fields idempotently),
//   4) run `npm run introspect` and paste the real fids in here.
// sectionConfigured() lets callers detect "not wired up yet" instead of crashing.

export const QB_REALM = process.env.QB_REALM ?? "";
export const QB_TOKEN = process.env.QB_USER_TOKEN ?? "";

export const TABLES = {
  vendors: process.env.QB_TABLE_VENDORS ?? "bv72h8c5b",
  importBatches: process.env.QB_TABLE_IMPORT_BATCHES ?? "bv72h8dfm",
  bankTransactions: process.env.QB_TABLE_BANK_TRANSACTIONS ?? "bv72h8d9h",
  vendorInvoices: process.env.QB_TABLE_VENDOR_INVOICES ?? "bv72h8enh",
  reconMatches: process.env.QB_TABLE_RECON_MATCHES ?? "bv72h8e2y",
  exceptions: process.env.QB_TABLE_EXCEPTIONS ?? "bv72h8ff4",
};

// ---- Vendors (bv72h8c5b) ----
export const VENDOR_FIELDS = {
  recordId: 3,
  name: 8, // Vendor Name
  taxId: 9, // Tax ID / EIN
  defaultTerms: 11, // Default Terms (e.g. "Net 30")
  active: 10, // Active (checkbox)
};

// ---- ImportBatches (bv72h8dfm) ----
export const IMPORT_BATCH_FIELDS = {
  recordId: 3,
  batchType: 15, // choice: "Bank CSV" | "Vendor Invoice PDF"
  sourceFilename: 10,
  uploadedBy: 11, // user field
  uploadedDate: 12,
  docCount: 13,
  status: 16, // choice: Processing / Completed / Failed
  errorNotes: 14,
};

// ---- BankTransactions (bv72h8d9h) ----
export const BANK_TXN_FIELDS = {
  recordId: 3,
  importBatch: 6, // FK -> ImportBatches
  transactionDate: 12,
  postDate: 13,
  description: 14,
  amount: 15, // currency, signed (debits negative, credits positive)
  bankAccount: 16, // account name / last4
  reference: 17, // check # / reference
  matchStatus: 19, // choice: Unmatched / Matched / Exception
  relatedMatch: 7, // FK -> ReconciliationMatches
  notes: 18,
};

// ---- VendorInvoices (bv72h8enh) ----
export const VENDOR_INVOICE_FIELDS = {
  recordId: 3,
  importBatch: 6, // FK -> ImportBatches
  vendor: 7, // FK -> Vendors
  invoiceNumber: 13,
  invoiceDate: 14,
  dueDate: 15,
  amount: 16,
  extractedVendorNameRaw: 17, // literal Gemini output, kept for audit
  sourcePdf: 18, // file attachment
  extractionConfidence: 19, // choice: High / Low / Manual
  paymentStatus: 20, // choice: Unpaid / Matched / Exception
  relatedMatch: 8, // FK -> ReconciliationMatches
};

// ---- ReconciliationMatches (bv72h8e2y) ----
export const MATCH_FIELDS = {
  recordId: 3,
  matchType: 16, // choice: Bank-to-Vendor-Invoice / Bank-to-Manual-Ledger
  bankTransaction: 10, // FK
  vendorInvoice: 11, // FK, blank for manual-ledger matches
  manualLedgerDescription: 12,
  matchMethod: 17, // choice: Auto / Manual
  amountDifference: 13, // bank - invoice, 0 for clean auto-matches
  matchedDate: 14,
  matchedBy: 15, // user field
  status: 18, // choice: Confirmed / Reversed
};

// ---- Exceptions (bv72h8ff4) ----
export const EXCEPTION_FIELDS = {
  recordId: 3,
  exceptionType: 13, // choice: Amount Mismatch / Duplicate Invoice / Unmatched Bank Item / Unmatched Invoice Past Due
  bankTransaction: 6, // FK, optional
  vendorInvoice: 7, // FK, optional
  detectedDate: 8,
  description: 9, // auto-generated summary
  status: 14, // choice: Open / Resolved / Ignored
  resolutionNotes: 10,
  resolvedBy: 11, // user field
  resolvedDate: 12,
};

export function sectionConfigured(fids: number[]): boolean {
  return fids.every((f) => f > 0);
}
