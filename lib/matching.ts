// Pure, testable matching rules for bank <-> vendor-invoice reconciliation.
// No Quickbase calls here — callers (scripts/run-matching.mjs, or the equivalent
// client-side logic in code-page/exceptions-review.html) fetch records, run these
// functions, then write the results back.

export interface BankTxn {
  id: number;
  date: string;       // YYYY-MM-DD
  description: string;
  amount: number;      // signed: negative = money out
  matchStatus: "Unmatched" | "Matched" | "Exception";
}

export interface VendorInvoice {
  id: number;
  vendorId: number | null;
  vendorName: string;
  invoiceDate: string; // YYYY-MM-DD
  dueDate: string | null;
  amount: number;       // always positive
  paymentStatus: "Unpaid" | "Matched" | "Exception";
}

export interface AutoMatch {
  bankTxnId: number;
  invoiceId: number;
  amountDifference: number;
}

export interface AmountMismatch {
  bankTxnId: number;
  invoiceId: number;
  amountDifference: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
function daysBetween(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / DAY_MS;
}

function descriptionMentionsVendor(description: string, vendorName: string): boolean {
  if (!vendorName) return false;
  const d = description.toLowerCase();
  const tokens = vendorName.toLowerCase().split(/\s+/).filter((t) => t.length > 2);
  return tokens.some((t) => d.includes(t));
}

/**
 * Rule 1 — exact-amount, date-window auto-match. Only returns a match when exactly
 * one invoice candidate qualifies for a bank transaction (ambiguous cases are left
 * for manual review rather than guessed).
 */
export function findAutoMatches(
  bankTxns: BankTxn[],
  invoices: VendorInvoice[],
  opts: { dateWindowDays?: number; dueDateGraceDays?: number } = {}
): AutoMatch[] {
  const dateWindowDays = opts.dateWindowDays ?? 10;
  const dueDateGraceDays = opts.dueDateGraceDays ?? 5;
  const unpaid = invoices.filter((inv) => inv.paymentStatus === "Unpaid");
  const results: AutoMatch[] = [];

  for (const bank of bankTxns) {
    if (bank.matchStatus !== "Unmatched" || bank.amount >= 0) continue;
    const bankAbs = Math.abs(bank.amount);

    const candidates = unpaid.filter((inv) => {
      if (inv.amount !== bankAbs) return false;
      const withinInvoiceWindow = daysBetween(bank.date, inv.invoiceDate) <= dateWindowDays;
      const withinDueWindow = inv.dueDate
        ? new Date(bank.date).getTime() <= new Date(inv.dueDate).getTime() + dueDateGraceDays * DAY_MS
        : false;
      return withinInvoiceWindow || withinDueWindow;
    });

    if (candidates.length === 1) {
      results.push({ bankTxnId: bank.id, invoiceId: candidates[0].id, amountDifference: 0 });
    }
  }
  return results;
}

/**
 * Rule 2 — amount mismatch: a bank transaction whose description references a
 * vendor with an outstanding invoice, but the amount differs beyond rounding.
 */
export function findAmountMismatches(
  bankTxns: BankTxn[],
  invoices: VendorInvoice[],
  opts: { tolerance?: number } = {}
): AmountMismatch[] {
  const tolerance = opts.tolerance ?? 0.01;
  const unpaid = invoices.filter((inv) => inv.paymentStatus === "Unpaid");
  const results: AmountMismatch[] = [];

  for (const bank of bankTxns) {
    if (bank.matchStatus !== "Unmatched" || bank.amount >= 0) continue;
    const bankAbs = Math.abs(bank.amount);

    for (const inv of unpaid) {
      const diff = bankAbs - inv.amount;
      if (Math.abs(diff) <= tolerance) continue; // handled by findAutoMatches / not a mismatch
      if (descriptionMentionsVendor(bank.description, inv.vendorName)) {
        results.push({ bankTxnId: bank.id, invoiceId: inv.id, amountDifference: diff });
      }
    }
  }
  return results;
}

/** Rule 4 — bank transactions still Unmatched after N days from upload. */
export function findStaleUnmatchedBankTxns(
  bankTxns: (BankTxn & { uploadedDate: string })[],
  asOfDate: string,
  staleDays = 5
): BankTxn[] {
  return bankTxns.filter(
    (b) => b.matchStatus === "Unmatched" && daysBetween(asOfDate, b.uploadedDate) >= staleDays
  );
}

/** Rule 5 — unpaid invoices past their due date. */
export function findPastDueInvoices(invoices: VendorInvoice[], asOfDate: string): VendorInvoice[] {
  const now = new Date(asOfDate).getTime();
  return invoices.filter(
    (inv) => inv.paymentStatus === "Unpaid" && inv.dueDate && new Date(inv.dueDate).getTime() < now
  );
}
