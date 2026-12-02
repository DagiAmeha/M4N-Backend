import { existsSync } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

export function validateProductionEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const errors: string[] = [];
  for (const key of ["MONGODB_URI", "JWT_SECRET", "BASE_URL", "PAYMENT_RETURN_URL", "UPLOAD_DIR", "UPLOAD_PUBLIC_URL", "CORS_ORIGINS"]) {
    if (!env[key]?.trim()) errors.push(`${key} is required`);
  }
  if (!env.CHAPA_SECRET?.trim() && !env.CHAPA_TEST_SECRET_KEY?.trim()) errors.push("CHAPA_SECRET is required for checkout");
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() && !existsSync(path.resolve("serviceAccountKey.json"))) {
    errors.push("Set FIREBASE_SERVICE_ACCOUNT_JSON or upload serviceAccountKey.json");
  }
  if (env.JWT_SECRET && (env.JWT_SECRET.length < 32 || /secret-keying|GENERATE_|REPLACE_/i.test(env.JWT_SECRET))) {
    errors.push("JWT_SECRET must be a random secret of at least 32 characters");
  }
  for (const key of ["BASE_URL", "PAYMENT_RETURN_URL", "UPLOAD_PUBLIC_URL"]) {
    try {
      const url = new URL(env[key] || "");
      if (url.protocol !== "https:") throw new Error();
      if (key === "BASE_URL" && (url.pathname !== "/" || url.search || url.hash || env[key]?.endsWith("/"))) {
        errors.push("BASE_URL must be an HTTPS origin without /api or a trailing slash");
      }
      if (key === "UPLOAD_PUBLIC_URL" && (url.pathname !== "/uploads" || url.search || url.hash)) {
        errors.push("UPLOAD_PUBLIC_URL must end in /uploads without a trailing slash");
      }
    } catch { errors.push(`${key} must be a valid HTTPS URL`); }
  }
  for (const origin of (env.CORS_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean)) {
    try {
      const parsed = new URL(origin);
      const isLocalhostHttp =
        parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
      if (parsed.origin !== origin || (parsed.protocol !== "https:" && !isLocalhostHttp)) {
        throw new Error();
      }
    } catch {
      errors.push("CORS_ORIGINS must contain comma-separated HTTPS origins (or http://localhost) without trailing slashes");
    }
  }
  if (env.UPLOAD_DIR && (!path.isAbsolute(env.UPLOAD_DIR) || env.UPLOAD_DIR.split(/[\\/]/).includes("public_html"))) {
    errors.push("UPLOAD_DIR must be an absolute persistent path outside public_html");
  }
  if (env.SERMON_OFFLINE_DAYS && !/^(?:[1-9]|[12][0-9]|30)$/.test(env.SERMON_OFFLINE_DAYS)) {
    errors.push("SERMON_OFFLINE_DAYS must be a whole number from 1 to 30");
  }
  if (errors.length) throw new Error(`Production configuration:\n- ${errors.join("\n- ")}`);
}

export async function prepareUploadDirectories() {
  const root = path.resolve(process.env.UPLOAD_DIR || "uploads");
  for (const folder of ["public", "private/books/files", "private/sermons/audio"]) {
    const target = path.join(root, folder);
    await mkdir(target, { recursive: true });
    await access(target, constants.R_OK | constants.W_OK);
  }
}
