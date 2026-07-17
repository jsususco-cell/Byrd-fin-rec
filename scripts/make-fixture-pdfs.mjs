// Generates the sample invoice PDFs in fixtures/ from plain text — no dependencies.
// Produces a minimal but spec-valid single-page PDF (correct xref offsets) so any
// PDF reader (and Gemini) can parse it. Re-run any time to regenerate the fixtures.
//
// Usage:  node scripts/make-fixture-pdfs.mjs

import { writeFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, "..", "fixtures");

function buildInvoicePdf(lines) {
  const contentLines = lines
    .map((line, i) => (i === 0 ? `BT /F1 12 Tf 50 750 Td (${line}) Tj` : `0 -20 Td (${line}) Tj`))
    .join(" ")
    .concat(" ET");
  const stream = contentLines;
  const objects = [];
  objects.push("<</Type/Catalog/Pages 2 0 R>>");
  objects.push("<</Type/Pages/Kids[3 0 R]/Count 1>>");
  objects.push("<</Type/Page/Parent 2 0 R/Resources<</Font<</F1 4 0 R>>>>/MediaBox[0 0 612 792]/Contents 5 0 R>>");
  objects.push("<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>");
  objects.push(`<</Length ${stream.length}>>\nstream\n${stream}\nendstream`);

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}

const invoice1 = buildInvoicePdf([
  "Acme Drywall & Framing LLC",
  "Invoice #: INV-1042",
  "Invoice Date: 2026-06-15",
  "Due Date: 2026-07-15",
  "Total Due: $4,820.00",
  "Bill To: Byrdson Services",
]);

// Same invoice number/vendor as invoice-1, on purpose, to exercise duplicate detection.
const invoice1Duplicate = buildInvoicePdf([
  "Acme Drywall & Framing LLC",
  "Invoice #: INV-1042",
  "Invoice Date: 2026-06-15",
  "Due Date: 2026-07-15",
  "Total Due: $4,820.00",
  "Bill To: Byrdson Services",
  "(Re-sent copy)",
]);

const invoice2 = buildInvoicePdf([
  "Sunrise Electrical Contractors Inc",
  "Invoice #: SE-2231",
  "Invoice Date: 2026-06-20",
  "Due Date: 2026-07-05",
  "Total Due: $2,150.75",
  "Bill To: Byrdson Services",
]);

writeFileSync(join(fixturesDir, "sample-invoice-1.pdf"), invoice1);
writeFileSync(join(fixturesDir, "sample-invoice-1-duplicate.pdf"), invoice1Duplicate);
writeFileSync(join(fixturesDir, "sample-invoice-2.pdf"), invoice2);

console.log("Wrote fixtures/sample-invoice-1.pdf, sample-invoice-1-duplicate.pdf, sample-invoice-2.pdf");
console.log(
  "\nNote: these are digital-text PDFs (real, extractable text) — good for testing the\n" +
  "happy path and duplicate detection. A genuinely scanned/image-only PDF can't be\n" +
  "hand-generated usefully here; test that path with a real photographed/scanned\n" +
  "invoice from a phone or copier before relying on it in production."
);
