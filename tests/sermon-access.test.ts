import { afterAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express, { type RequestHandler } from "express";
import request from "supertest";

const id = "507f1f77bcf86cd799439011";
const directory = mkdtempSync(path.join(tmpdir(), "church-teaching-test-"));
const local = "private:sermons/audio/teaching.mp3";
const origin = "https://teaching.example.test";
process.env.UPLOAD_DIR = directory;
process.env.BASE_URL = origin;
process.env.SERMON_OFFLINE_DAYS = "7";
const audioBytes = Buffer.from("test teaching audio");
const audioDir = path.join(directory, "private", "sermons", "audio");
mkdirSync(audioDir, { recursive: true });
writeFileSync(path.join(audioDir, "teaching.mp3"), audioBytes);
const legacyDir = path.join(directory, "public", "sermons", "audio");
mkdirSync(legacyDir, { recursive: true });
writeFileSync(path.join(legacyDir, "old.mp3"), audioBytes);

let reference: string;
let premium: boolean;
let expiry: Date | null;
const teaching = () => {
  const record = {
    _id: id,
    title: "Community prayer",
    is_premium: premium,
    audio_file: reference,
  };
  return { ...record, toObject: () => record };
};

jest.unstable_mockModule("../src/modules/sermon/sermon.model.js", () => ({
  SermonModel: {
    findById: async (requested: string) => requested === id ? teaching() : null,
    findOne: async () => null,
  },
  CategoryModel: {},
}));
jest.unstable_mockModule("../src/modules/subscriptions/subscription.service.js", () => ({
  hasActiveSubscription: async (uid: string) => uid === "member" && expiry !== null,
  getUserActiveSubscription: async (uid: string) =>
    uid === "member" && expiry !== null ? { endDate: expiry } : null,
}));
const { SermonController } = await import("../src/modules/sermon/sermon.controller.js");
const { publicUploadDir, excludeLegacyTeachingAudio } = await import("../src/middlewares/upload.js");
const app = express();
app.use("/uploads", excludeLegacyTeachingAudio, express.static(publicUploadDir));
const member: RequestHandler = (req, res, next) => {
  req.userId = req.get("X-Test-User");
  if (!req.userId) {
    res.sendStatus(401);
    return;
  }
  next();
};
app.get("/api/sermons/:id/audio", SermonController.audio);
app.get("/api/sermons/:id/offline-file", member, SermonController.offlineFile);
app.get("/api/sermons/:id/offline-license", member, SermonController.offlineLicense);
app.get("/api/sermons/:slug", member, SermonController.getOneSermon);
const details = `/api/sermons/${id}`;
const getLicense = () => request(app).get(`${details}/offline-license`).set("X-Test-User", "member");
const pathOf = (value: string) => {
  const url = new URL(value);
  return url.pathname + url.search;
};

beforeEach(() => {
  reference = local;
  premium = true;
  expiry = null;
});

afterAll(() => {
  const target = realpathSync(directory);
  if (!target.startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unsafe test cleanup path");
  rmSync(target, { recursive: true, force: true });
});

describe("protected teaching audio and offline licenses", () => {
  it("omits premium streaming access and denies offline downloads without a membership", async () => {
    const response = await request(app).get(details).set("X-Test-User", "member");
    expect(response.body.data.audio_file).toBeNull();
    expect((await getLicense()).status).toBe(403);
    expect((await request(app).get(`${details}/offline-license`)).status).toBe(401);
  });

  it("caps an offline license at membership expiry and restricts its file to the owner", async () => {
    expiry = new Date(Date.now() + 86_400_000);
    const result = await getLicense();
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({
      ownerUid: "member",
      expiresAt: expiry.toISOString(),
    });
    expect(result.body.data.teaching.audio_file).toBeUndefined();
    const file = pathOf(result.body.data.downloadUrl);
    expect((await request(app).get(file)).status).toBe(401);
    expect((await request(app).get(file).set("X-Test-User", "other")).status).toBe(403);
    const valid = await request(app).get(file).set("X-Test-User", "member");
    expect(valid.status).toBe(200);
    expect(valid.headers["content-type"]).toMatch(/^audio\//);
    expect(valid.headers["content-length"]).toBe(String(audioBytes.length));
    expect(valid.headers["cache-control"]).toBe("private, no-store");
  });

  it("sets the seven-day recheck window and verifies audio access on each request", async () => {
    expiry = new Date(Date.now() + 30 * 86_400_000);
    const grant = (await getLicense()).body.data;
    expect(Date.parse(grant.expiresAt) - Date.parse(grant.issuedAt)).toBe(7 * 86_400_000);
    const detail = (await request(app).get(details).set("X-Test-User", "member")).body.data;
    const online = pathOf(detail.audio_file);
    const range = await request(app).get(online).set("Range", "bytes=0-4");
    expect(range.status).toBe(206);
    expect(range.headers["content-range"]).toBe(`bytes 0-4/${audioBytes.length}`);

    expiry = null;
    expect((await request(app).get(online)).status).toBe(403);
    expect((await request(app).get(pathOf(grant.downloadUrl)).set("X-Test-User", "member")).status).toBe(403);
  });

  it("serves old cPanel audio using signed playback and keeps its former public URL private", async () => {
    reference = `${origin}/uploads/sermons/audio/old.mp3`;
    expiry = new Date(Date.now() + 86_400_000);
    expect((await request(app).get(new URL(reference).pathname)).status).toBe(404);
    const detail = (await request(app).get(details).set("X-Test-User", "member")).body.data;
    expect((await request(app).get(pathOf(detail.audio_file))).status).toBe(200);
    expect((await getLicense()).status).toBe(200);
  });

  it("continues existing external free audio and flags external premium files for re-upload", async () => {
    reference = "https://external.example.test/teaching.mp3";
    expiry = new Date(Date.now() + 86_400_000);
    const premiumDetail = (await request(app).get(details).set("X-Test-User", "member")).body.data;
    expect(premiumDetail.audio_file).toBeNull();
    expect(premiumDetail.audio_needs_upload).toBe(true);
    expect((await getLicense()).status).toBe(409);
    premium = false;
    expiry = null;
    const freeDetail = (await request(app).get(details).set("X-Test-User", "member")).body.data;
    expect(freeDetail.audio_file).toBe(reference);
    const grant = (await getLicense()).body.data;
    expect(grant.downloadUrl).toBe(reference);
    expect(grant.expiresAt).toBeNull();
  });
});
