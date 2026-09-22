import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { log, logError } from "@/lib/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SEND_KEY = process.env.PORTAL_SEND_KEY || "";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";

// Only the Byrdson Quickbase realm may call this from the browser.
const ALLOWED_ORIGIN = "https://byrdsonservices.quickbase.com";
function cors() {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-portal-key",
    Vary: "Origin",
  };
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors() });
}

interface ExtractedInvoice {
  vendorName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  amount: number | null;
  confidence: "High" | "Low";
}

const PROMPT = `
Please extract the following information from this vendor/subcontractor invoice PDF and provide it as a single JSON object.
If a field is not found or not applicable, set its value to null — do not guess.
Ensure numeric values are extracted as numbers, not strings. Remove currency symbols. Dates must be in YYYY-MM-DD format.

Fields to extract (JSON keys, no spaces):
- VendorName: The name of the vendor/subcontractor/company that issued the invoice (the "bill from" party, not Byrdson Services).
- InvoiceNumber: The invoice number, as a string (e.g. "INV-1042"). Null if not found.
- InvoiceDate: The date the invoice was issued (YYYY-MM-DD). Null if not found.
- DueDate: The payment due date (YYYY-MM-DD). Null if not present on the invoice.
- Amount: The total amount due on the invoice. Remove currency symbols and thousands separators.

Respond with ONLY the JSON object, no markdown fences, no commentary.
`.trim();

function stripFences(text: string): string {
  return text.replace(/^\s*```json\s*|\s*```\s*$/gi, "").trim();
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = stripFences(text);
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

function toNullableString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function toNullableNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

export async function POST(req: Request) {
  const headers = cors();
  try {
    if (!SEND_KEY || req.headers.get("x-portal-key") !== SEND_KEY) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401, headers });
    }
    if (!GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Extraction not configured — set GEMINI_API_KEY in Vercel." },
        { status: 500, headers }
      );
    }

    const body = await req.json().catch(() => ({}));
    const pdfBase64 = String(body?.pdfBase64 || "");
    const filename = String(body?.filename || "invoice.pdf");
    if (!pdfBase64) {
      return NextResponse.json({ error: "pdfBase64 required" }, { status: 400, headers });
    }

    const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });

    const result = await model.generateContent([
      { inlineData: { mimeType: "application/pdf", data: pdfBase64 } },
      { text: PROMPT },
    ]);

    const rawText = result.response.text();
    const parsed = extractJsonObject(rawText);
    if (!parsed) {
      return NextResponse.json(
        { error: "Could not parse extraction result", raw: rawText.slice(0, 500) },
        { status: 502, headers }
      );
    }

    const extracted: ExtractedInvoice = {
      vendorName: toNullableString(parsed.VendorName),
      invoiceNumber: toNullableString(parsed.InvoiceNumber),
      invoiceDate: toNullableString(parsed.InvoiceDate),
      dueDate: toNullableString(parsed.DueDate),
      amount: toNullableNumber(parsed.Amount),
      confidence: "High",
    };
    // Flag as Low confidence (needs manual review) whenever a required field is missing.
    if (!extracted.vendorName || !extracted.invoiceNumber || !extracted.invoiceDate || extracted.amount === null) {
      extracted.confidence = "Low";
    }

    // Low confidence means a person has to check it. Logging the outcome is what
    // makes "how often does the extractor need help" answerable later.
    await log({
      event: "invoice.extracted",
      component: "extract-invoice",
      status: extracted.confidence === "Low" ? "partial" : "success",
      level: extracted.confidence === "Low" ? "WARN" : "INFO",
      message: `${filename}: ${extracted.confidence} confidence`,
      entity: { type: "invoice", id: extracted.invoiceNumber ?? filename },
      details: {
        filename,
        confidence: extracted.confidence,
        vendorName: extracted.vendorName,
        hasAmount: extracted.amount !== null,
      },
    });

    return NextResponse.json({ ok: true, filename, extracted }, { headers });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    await logError(e, { event: "invoice.extract.failed", component: "extract-invoice" });
    return NextResponse.json({ error: msg }, { status: 502, headers });
  }
}
