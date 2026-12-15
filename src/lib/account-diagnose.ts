/**
 * One-click connection check for the account Firebase project (VITE_ACCOUNT_FIREBASE_*).
 * It talks to Google's public REST endpoints with the same web API key the site uses and
 * changes nothing: it only reads comments and tries a fake sign-in.
 */
export type DiagnosisLine = { ok: boolean; title: string; detail: string };

import { accountUsesSeparateProject, effectiveAccountConfig } from "@/lib/firebase";

const apiKey = effectiveAccountConfig.apiKey;
const projectId = effectiveAccountConfig.projectId;

async function probe(url: string, init?: RequestInit) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body = (await response.json().catch(() => ({}))) as {
      error?: { message?: string; status?: string };
    };
    return { status: response.status, message: body.error?.message ?? "", state: body.error?.status ?? "" };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function diagnoseAccountFirebase(): Promise<DiagnosisLine[]> {
  const lines: DiagnosisLine[] = [];
  const missing = (
    [
      ["VITE_FIREBASE_API_KEY", apiKey],
      ["VITE_FIREBASE_AUTH_DOMAIN", effectiveAccountConfig.authDomain],
      ["VITE_FIREBASE_PROJECT_ID", projectId],
      ["VITE_FIREBASE_APP_ID", effectiveAccountConfig.appId],
    ] as const
  )
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length) {
    lines.push({
      ok: false,
      title: "Config missing in this build",
      detail: `${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} empty. .env.local only works on your own computer: on Netlify/Lovable/Cloudflare add the same variables in the host's Environment variables, then rebuild/redeploy. (If you set VITE_ACCOUNT_FIREBASE_*, set all four of API_KEY, AUTH_DOMAIN, PROJECT_ID, APP_ID.)`,
    });
    return lines;
  }
  lines.push({ ok: true, title: "Config present", detail: `Accounts and comments use project "${projectId}" (${accountUsesSeparateProject ? "separate account project" : "the main project"}).` });

  // 1) Firestore: does the database exist, and do the rules allow the public to read comments?
  try {
    const r = await probe(
      `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/comments?pageSize=1&key=${apiKey}`,
    );
    if (r.status === 200) {
      lines.push({ ok: true, title: "Firestore reachable, comments readable", detail: "The (default) database exists and your rules allow reading comments." });
    } else if (r.status === 404 || /does not exist/i.test(r.message)) {
      lines.push({ ok: false, title: "Firestore database not created", detail: `Firebase console > project "${projectId}" > Build > Firestore Database > Create database (Native mode, database ID "(default)").` });
    } else if (r.status === 403 && /has not been used|disabled|SERVICE_DISABLED/i.test(r.message)) {
      lines.push({ ok: false, title: "Cloud Firestore API is off", detail: "Enable the Cloud Firestore API for this project in Google Cloud console, then try again." });
    } else if (r.status === 403) {
      lines.push({ ok: false, title: "Rules or API key blocked the read", detail: `${r.message || "PERMISSION_DENIED"}. Publish the rules in THIS project (${projectId}), and if the API key has restrictions, allow this site's domain and the Cloud Firestore API.` });
    } else if (r.status === 400) {
      lines.push({ ok: false, title: "API key rejected", detail: `${r.message || "Bad request"}. Copy the apiKey from Project settings > Your apps of project "${projectId}".` });
    } else {
      lines.push({ ok: false, title: `Firestore answered ${r.status}`, detail: r.message || "Unexpected response." });
    }
  } catch {
    lines.push({ ok: false, title: "Could not reach firestore.googleapis.com", detail: "The request was blocked or timed out: check VPN, ad/privacy blockers, DNS, or the network." });
  }

  // 2) Authentication: is the Email/Password provider on? (fake credentials, nothing is created)
  try {
    const r = await probe(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "connection-check@example.invalid", password: "not-a-real-password", returnSecureToken: false }),
    });
    if (/OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED/i.test(r.message)) {
      lines.push({ ok: false, title: "Email/Password sign-in is off", detail: "Authentication > Sign-in method > Email/Password > Enable (in the account project)." });
    } else if (/API_KEY|referer|blocked/i.test(r.message)) {
      lines.push({ ok: false, title: "Authentication rejected the API key", detail: r.message });
    } else if (/CONFIGURATION_NOT_FOUND/i.test(r.message)) {
      lines.push({ ok: false, title: "Authentication not set up", detail: "Open Authentication in the account project and click Get started." });
    } else {
      lines.push({ ok: true, title: "Authentication reachable", detail: "Email/Password sign-in is enabled." });
    }
  } catch {
    lines.push({ ok: false, title: "Could not reach identitytoolkit.googleapis.com", detail: "Blocked or timed out: check VPN, ad/privacy blockers, DNS, or the network." });
  }

  lines.push({
    ok: window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1",
    title: `Site domain: ${window.location.hostname}`,
    detail: "For Google sign-in, this exact domain must be listed in Authentication > Settings > Authorized domains (localhost is there by default).",
  });
  return lines;
}
