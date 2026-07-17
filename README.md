# Byrdson Financial Reconciliation System

Bank reconciliation + vendor/AP reconciliation for Byrdson Services, built on Quickbase.
See `../.claude/plans/distributed-mapping-peach.md` (or the conversation that produced
this repo) for the full design rationale.

## Architecture

- **Quickbase** holds the data (6 tables, see below).
- **Code Pages** (`code-page/*.html`) are the staff-facing UI, embedded directly in
  Quickbase (Settings ▸ Pages ▸ New page). They authenticate with a **temporary token**
  minted from the signed-in staff member's own session — no permanent Quickbase
  credential ever lives in a Code Page.
- **Vercel** (this Next.js app) holds exactly one secret-requiring API route,
  `app/api/extract-invoice`, which calls Google Gemini to extract fields from an
  uploaded invoice PDF. It never talks to Quickbase — it's a pure "PDF in → JSON out"
  function. The Code Page shows the extracted fields for staff to review/correct,
  then writes the record itself.

## Status: Quickbase side is fully provisioned

App **"Byrdson Services Financial Reconciliation Bank and AP"** (dbid `bv72ht5ar`,
realm `byrdsonservices.quickbase.com`) already exists with all 6 tables, all 9
relationships, and every field created via the API (`scripts/provision-app.mjs` +
`scripts/setup-fields.mjs`). Real table/field ids are already filled into
`lib/config.ts` and every `code-page/*.html` `CONFIG` block. `.env.local` (gitignored,
never committed) holds the working `QB_USER_TOKEN` + all 6 `QB_TABLE_*` ids.

Table dbids: Vendors `bv72h8c5b`, ImportBatches `bv72h8dfm`, BankTransactions
`bv72h8d9h`, VendorInvoices `bv72h8enh`, ReconciliationMatches `bv72h8e2y`,
Exceptions `bv72h8ff4`.

**Already QA'd against the live app** (see `scripts/seed-fixtures.mjs` +
`scripts/run-matching.mjs`, both run for real): bank CSV → BankTransactions import,
vendor invoice → VendorInvoices import, exact-amount auto-match (rule 1), amount
mismatch detection (rule 2), stale-unmatched detection (rule 3), past-due detection
(rule 5, including correct exclusion of invoices matched earlier in the same run and
dedup against already-open exceptions on repeat runs), and the duplicate-invoice
lookup query. One seeded QA batch (15 bank transactions + 2 vendor invoices) is
currently sitting in the live tables — delete it before go-live if you want a clean
slate (`ImportBatches` records #1/#2 and everything linked to them).

## Remaining setup (not yet done)

1. **Deploy to Vercel**: push this repo, import it in Vercel, set `GEMINI_API_KEY`
   (from https://aistudio.google.com/apikey) and `PORTAL_SEND_KEY` (any random
   string you choose) as Vercel environment variables. Note the deployed URL.

2. **Wire up the Code Pages**: in Quickbase, Settings ▸ Pages ▸ New page for each of
   `bank-import.html`, `invoice-import.html`, `exceptions-review.html` (paste each
   file's contents in as-is — table/field ids are already filled in). Before pasting
   `invoice-import.html`, also fill in `PORTAL_BASE` (your Vercel URL from step 1) and
   `SEND_KEY` (must equal Vercel's `PORTAL_SEND_KEY` — keep it out of any public repo,
   set it only inside the Quickbase Code Page editor).

3. **Live QA as a real staff user**: once the Code Pages are pasted in and you're
   logged into Quickbase, open `invoice-import.html` and upload
   `fixtures/sample-invoice-1-duplicate.pdf` (same vendor + invoice number as the
   already-seeded INV-1042) to confirm duplicate-invoice detection fires with a real
   browser session. Then open `exceptions-review.html` and click **Run Matching**
   against fresh data to confirm the temp-token flow works end-to-end inside the
   Quickbase dashboard iframe (the rules themselves were already verified server-side
   against the live tables — this step is specifically to confirm the browser/session
   auth path).

Every Code Page shows a yellow "needs configuration" banner (and disables its main
action) if its table/field ids are ever blanked out, so a half-configured page fails
loudly instead of silently writing to the wrong place.

## Notes

- Matching rules are specified once in `lib/matching.ts` (typed, for reference/future
  server-side use) and implemented in plain JS twice more: `scripts/run-matching.mjs`
  (a CLI stub for future scheduled automation — not used in v1) and inline in
  `code-page/exceptions-review.html`'s "Run Matching" button (what v1 actually runs).
  Keep all three in sync if you change a rule.
- Bank transaction amounts are signed (negative = money out) — this must match
  whatever sign convention your bank's CSV export uses; `bank-import.html`'s
  `normalizeAmount()` also treats `(123.45)` as `-123.45`.
- Extraction confidence is set to "Low" whenever Gemini couldn't find vendor name,
  invoice number, invoice date, or amount — review those before saving.
