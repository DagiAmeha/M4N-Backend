import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import { ENV } from "../../config/env.js";
import { localSermonAudioPath } from "../../middlewares/upload.js";
import type { SermonDocument } from "./sermon.types.js";

type MediaKind = "teaching-stream" | "teaching-download";
export interface MediaViewer {
  userId?: string;
  admin?: boolean;
}

export function teachingAudioVersion(reference: string): string {
  return createHash("sha256").update(reference).digest("hex");
}

export function externalTeachingAudio(reference: string): URL | undefined {
  try {
    const url = new URL(reference);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {
    // A managed file reference is not an external URL.
  }
  return undefined;
}

export function teachingAudioUrl(
  origin: string, sermonId: string, reference: string, kind: MediaKind, viewer: MediaViewer,
): string {
  const token = jwt.sign({
    kind,
    sermonId,
    version: teachingAudioVersion(reference),
    uid: viewer.userId,
    admin: viewer.admin === true,
  }, ENV.JWT_SECRET, { algorithm: "HS256", expiresIn: kind === "teaching-download" ? "15m" : "2h" });
  const route = kind === "teaching-download" ? "offline-file" : "audio";
  const url = new URL(`/api/sermons/${encodeURIComponent(sermonId)}/${route}`, origin);
  url.searchParams.set("token", token);
  return url.href;
}

export function teachingAudioClaims(token: unknown, sermonId: string, kind: MediaKind) {
  if (typeof token !== "string") return undefined;
  try {
    const claims = jwt.verify(token, ENV.JWT_SECRET, { algorithms: ["HS256"] });
    if (typeof claims === "string" || claims.kind !== kind || claims.sermonId !== sermonId ||
        typeof claims.version !== "string") return undefined;
    return {
      version: claims.version,
      userId: typeof claims.uid === "string" ? claims.uid : undefined,
      admin: kind === "teaching-stream" && claims.admin === true,
    };
  } catch {
    return undefined;
  }
}

export function presentTeaching(
  sermon: SermonDocument, origin: string, viewer: MediaViewer, hasPremium: boolean,
) {
  const { audio_file: reference, ...metadata } = sermon;
  const local = reference ? localSermonAudioPath(reference, origin) : undefined;
  const external = reference && !local && !sermon.is_premium ? externalTeachingAudio(reference) : undefined;
  const mayPlay = !sermon.is_premium || hasPremium || viewer.admin;
  return {
    ...metadata,
    audio_available: Boolean(local || external),
    audio_needs_upload: Boolean(reference && sermon.is_premium && !local),
    audio_file: mayPlay && reference && local
      ? teachingAudioUrl(origin, String(sermon._id), reference, "teaching-stream", viewer)
      : mayPlay ? external?.href ?? null : null,
  };
}

export function premiumOfflineExpiry(now: Date, subscriptionEnds: Date): Date {
  const configured = process.env.SERMON_OFFLINE_DAYS ?? "";
  const days = /^(?:[1-9]|[12][0-9]|30)$/.test(configured) ? Number(configured) : 7;
  return new Date(Math.min(subscriptionEnds.getTime(), now.getTime() + days * 86_400_000));
}
