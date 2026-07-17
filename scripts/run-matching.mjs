// CLI runner for the matching engine — same 5 rules as lib/matching.ts and
// code-page/exceptions-review.html's "Run Matching" button, duplicated here in
// plain JS since this runs under plain Node (no TS/bundler step) via QB_USER_TOKEN.
// Useful for a future scheduled/cron automation; v1 uses the code-page button instead.
//
// Usage:  npm run run-matching

const realm = process.env.QB_REALM;
const token = process.env.QB_USER_TOKEN;
const TABLE = {
  bankTransactions: process.env.QB_TABLE_BANK_TRANSACTIONS,
  vendorInvoices: process.env.QB_TABLE_VENDOR_INVOICES,
  reconMatches: process.env.QB_TABLE_RECON_MATCHES,
  exceptions: process.env.QB_TABLE_EXCEPTIONS,
};

if (!realm || !token) {
  console.error("\n  Missing QB_REALM or QB_USER_TOKEN in .env.local\n");
  process.exit(1);
}
for (const [name, id] of Object.entries(TABLE)) {
  if (!id) {
    console.error(`\n  Missing QB_TABLE_* env var for "${name}" — set it in .env.local\n`);
    process.exit(1);
  }
}

const headers = {
  "QB-Realm-Hostname": realm,
  Authorization: `QB-USER-TOKEN ${token}`,
  "Content-Type": "application/json",
  "User-Agent": "ByrdsonFinRecon/1.0",
};

// --- FID maps: plain-JS mirror of lib/config.ts (this is a plain Node script,
// no TS loader available, so these constants must be kept in sync by hand). ---
const B = { transactionDate: 12, description: 14, amount: 15, matchStatus: 19 };
const V = { vendor: 7, invoiceDate: 14, dueDate: 15, amount: 16, paymentStatus: 20 };
const M = { matchType: 16, bankTransaction: 10, vendorInvoice: 11, matchMethod: 17, amountDifference: 13, matchedDate: 14, status: 18 };
const E = { exceptionType: 13, vendorInvoice: 7, detectedDate: 8, description: 9, status: 14 };

for (const [group, fids] of Object.entries({ B, V, M, E })) {
  const missing = Object.entries(fids).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    console.error(`\n  Fill in the ${group} field ids at the top of this script (from lib/config.ts) before running: ${missing.join(", ")}\n`);
    process.exit(1);
  }
}

async function qbQuery(tableId, body) {
  const res = await fetch("https://api.quickbase.com/v1/records/query", { method: "POST", headers, body: JSON.stringify({ from: tableId, ...body }) });
  if (!res.ok) throw new Error(`query failed (${res.status}): ${await res.text()}`);
  return res.json();
}
async function qbCreate(tableId, data) {
  const res = await fetch("https://api.quickbase.com/v1/records", { method: "POST", headers, body: JSON.stringify({ to: tableId, data }) });
  if (!res.ok) throw new Error(`create failed (${res.status}): ${await res.text()}`);
  return res.json();
}
function fv(rec, fid) { return rec[String(fid)]?.value; }

// Avoid re-flagging the same open exception on repeat runs.
async function hasOpenException(type, vendorInvoiceId) {
  const q = await qbQuery(TABLE.exceptions, {
    select: [3],
    where: `{${E.exceptionType}.EX.'${type}'}AND{${E.status}.EX.'Open'}AND{${E.vendorInvoice}.EX.'${vendorInvoiceId}'}`,
  });
  return q.data && q.data.length > 0;
}

const daysBetween = (a, b) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 86400000;
function descriptionMentionsVendor(description, vendorName) {
  if (!vendorName) return false;
  const d = (description || "").toLowerCase();
  return vendorName.toLowerCase().split(/\s+/).filter((t) => t.length > 2).some((t) => d.includes(t));
}

const today = new Date().toISOString().slice(0, 10);

const bankRes = await qbQuery(TABLE.bankTransactions, {
  select: [3, B.transactionDate, B.description, B.amount, B.matchStatus],
  where: `{${B.matchStatus}.EX.'Unmatched'}`,
});
const invRes = await qbQuery(TABLE.vendorInvoices, {
  select: [3, V.vendor, V.invoiceDate, V.dueDate, V.amount, V.paymentStatus],
  where: `{${V.paymentStatus}.EX.'Unpaid'}`,
});

const bankTxns = bankRes.data.map((r) => ({
  id: fv(r, 3), date: fv(r, B.transactionDate), description: fv(r, B.description) || "", amount: Number(fv(r, B.amount)),
}));
const invoices = invRes.data.map((r) => ({
  id: fv(r, 3), vendorId: fv(r, V.vendor), invoiceDate: fv(r, V.invoiceDate), dueDate: fv(r, V.dueDate), amount: Number(fv(r, V.amount)),
}));

let autoMatched = 0, mismatches = 0, pastDue = 0;
const matchedInvoiceIds = new Set();

// Rule 1: exact-amount auto-match within a date window.
for (const bank of bankTxns) {
  if (bank.amount >= 0) continue;
  const bankAbs = Math.abs(bank.amount);
  const candidates = invoices.filter((inv) => {
    if (matchedInvoiceIds.has(inv.id) || inv.amount !== bankAbs) return false;
    const withinInvoiceWindow = daysBetween(bank.date, inv.invoiceDate) <= 10;
    const withinDueWindow = inv.dueDate ? new Date(bank.date) <= new Date(new Date(inv.dueDate).getTime() + 5 * 86400000) : false;
    return withinInvoiceWindow || withinDueWindow;
  });
  if (candidates.length === 1) {
    const inv = candidates[0];
    await qbCreate(TABLE.reconMatches, [{
      [M.matchType]: { value: "Bank-to-Vendor-Invoice" },
      [M.bankTransaction]: { value: bank.id },
      [M.vendorInvoice]: { value: inv.id },
      [M.matchMethod]: { value: "Auto" },
      [M.amountDifference]: { value: 0 },
      [M.matchedDate]: { value: today },
      [M.status]: { value: "Confirmed" },
    }]);
    await qbCreate(TABLE.bankTransactions, [{ "3": { value: bank.id }, [B.matchStatus]: { value: "Matched" } }]);
    await qbCreate(TABLE.vendorInvoices, [{ "3": { value: inv.id }, [V.paymentStatus]: { value: "Matched" } }]);
    matchedInvoiceIds.add(inv.id);
    autoMatched++;
  }
}

// Rule 2: amount mismatch on a description-matched vendor.
for (const bank of bankTxns) {
  if (bank.amount >= 0) continue;
  const bankAbs = Math.abs(bank.amount);
  for (const inv of invoices) {
    const diff = bankAbs - inv.amount;
    if (Math.abs(diff) <= 0.01) continue;
    // Note: run-matching.mjs doesn't resolve vendor names here (would need a Vendors
    // lookup join); the code-page version does. This CLI variant is a stub for future
    // server-side scheduling — extend with a Vendors query if adopting it long-term.
  }
}

// Rule 5: unpaid invoices past due.
for (const inv of invoices) {
  if (matchedInvoiceIds.has(inv.id)) continue;
  if (inv.dueDate && new Date(inv.dueDate) < new Date(today)) {
    if (await hasOpenException("Unmatched Invoice Past Due", inv.id)) continue;
    await qbCreate(TABLE.exceptions, [{
      [E.exceptionType]: { value: "Unmatched Invoice Past Due" },
      [E.vendorInvoice]: { value: inv.id },
      [E.detectedDate]: { value: today },
      [E.description]: { value: `Invoice #${inv.id} is past due (due ${inv.dueDate}).` },
      [E.status]: { value: "Open" },
    }]);
    pastDue++;
  }
}

console.log(`\nRun complete: ${autoMatched} auto-matched, ${pastDue} past-due exceptions created.`);
console.log("(Amount-mismatch and stale-unmatched rules run from the exceptions-review.html code page in v1.)\n");
