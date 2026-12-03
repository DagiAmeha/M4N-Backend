export type PaymentResult = "success" | "failed" | "pending";
export class PaymentPendingError extends Error {}

export function paymentResultUrl(status: PaymentResult, type: string, reference: string): string {
  const base = process.env.BASE_URL || "http://localhost:5000";
  const url = new URL(process.env.PAYMENT_RETURN_URL || `${base.replace(/\/+$/, "")}/payment-result`);
  // Flutter web uses hash routes; query parameters belong inside the fragment.
  const params = url.hash.startsWith("#/")
    ? new URLSearchParams(url.hash.split("?")[1] || "")
    : url.searchParams;
  params.set("status", status);
  params.set("type", type);
  params.set("reference", reference);
  if (url.hash.startsWith("#/")) url.hash = `${url.hash.split("?")[0]}?${params}`;
  return url.toString();
}

export function paymentResultHtml(status: unknown, type?: unknown): string {
  const state = status === "success" ? "success" : status === "failed" ? "failed" : "pending";
  const successMessage = type === "book"
    ? "Sign in with the account you used to pay and open My Library in the mobile app to read or download your book."
    : type === "donation"
      ? "Thank you for supporting our ministry. You can view this donation in your payment history."
      : "Thank you. Your payment was verified. Open your account to view your updated access or giving history.";
  const content = {
    success: ["Payment completed", successMessage, "✓"],
    failed: ["Payment not confirmed", "We could not confirm this payment. If money was deducted, check your payment history before trying again.", "!"],
    pending: ["Payment awaiting confirmation", "Your payment has not been confirmed yet. Check your account in a moment. Please avoid paying again while it is pending.", "…"],
  }[state];
  const accountPage = type === "subscription" ? "subscriptions" : "payment-history";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${content[0]} · Mission For Nation</title><style>
  :root{color-scheme:light dark;--bg:#fbf8f2;--card:#fff;--text:#1f1b14;--muted:#5e5648;--line:#e8dfcc}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 system-ui,sans-serif;min-height:100vh;display:grid;place-items:center;padding:24px}main{width:100%;max-width:520px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:40px;text-align:center}small{letter-spacing:.16em;color:var(--muted)}.mark{margin:28px auto 20px;border-radius:50%;width:72px;height:72px;display:grid;place-items:center;background:#d4a017;color:#1a1200;font-size:36px}h1{font:600 30px/1.2 Georgia,serif}p{color:var(--muted)}a{display:block;background:#d4a017;color:#1a1200;text-decoration:none;padding:14px;border-radius:12px;font-weight:600;margin-top:28px}@media(prefers-color-scheme:dark){:root{--bg:#0f0e0c;--card:#1a1814;--text:#f4f1ea;--muted:#b5aea0;--line:#393124}}@media(max-width:400px){main{padding:28px 20px}}
  </style></head><body><main><small>MISSION FOR NATION</small><div class="mark" aria-hidden="true">${content[2]}</div><h1>${content[0]}</h1><p>${content[1]}</p><a href="https://mfni.church/portal/#/${accountPage}">Continue to my account</a><p><small>You can also return to the app and refresh your account.</small></p></main></body></html>`;
}
