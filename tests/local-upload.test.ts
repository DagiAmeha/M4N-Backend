import { afterAll, describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";

const directory = mkdtempSync(path.join(tmpdir(), "church-upload-test-"));
process.env.UPLOAD_DIR = directory;
process.env.UPLOAD_PUBLIC_URL = "https://media.example.test/uploads";

const { upload, uploadedMediaUrl, uploadedBookFileRef, uploadedSermonAudioRef, localSermonAudioPath, privateBookFilePath, publicUploadDir } =
  await import("../src/middlewares/upload.js");

const app = express();
app.use("/uploads", express.static(publicUploadDir));
app.post("/image", upload.single("cover_image"), (req, res) => {
  res.json({ url: uploadedMediaUrl(req.file!, req), diskPath: req.file!.path });
});
app.post("/audio", upload.single("audio_file"), (req, res) => {
  res.json({ reference: uploadedSermonAudioRef(req.file!) });
});
app.post("/book", upload.single("file"), (req, res) => {
  res.json({ reference: uploadedBookFileRef(req.file!) });
});

afterAll(() => {
  const target = realpathSync(directory);
  if (!target.startsWith(path.resolve(tmpdir()) + path.sep)) throw new Error("Unsafe test cleanup path");
  rmSync(target, { recursive: true, force: true });
});

describe("local cPanel upload storage", () => {
  it("writes images to public disk and audio to private disk", async () => {
    const image = await request(app).post("/image")
      .attach("cover_image", Buffer.from("image bytes"), "cover.png");
    expect(image.status).toBe(200);
    expect(image.body.url).toMatch(/^https:\/\/media\.example\.test\/uploads\/sermons\/images\/.*\.png$/);
    expect(readFileSync(image.body.diskPath).toString()).toBe("image bytes");

    const audio = await request(app).post("/audio")
      .attach("audio_file", Buffer.from("audio bytes"), "teaching.mp3");
    expect(audio.status).toBe(200);
    expect(audio.body.reference).toMatch(/^private:sermons\/audio\/.*\.mp3$/);
    expect(readFileSync(localSermonAudioPath(audio.body.reference, "http://localhost")!).toString()).toBe("audio bytes");
    const served = await request(app).get(`/uploads/${audio.body.reference.slice(8)}`);
    expect(served.status).toBe(404);
  });

  it("keeps book PDFs outside the public media route", async () => {
    const uploaded = await request(app).post("/book")
      .attach("file", Buffer.from("%PDF-1.4"), "book.pdf");
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.reference).toMatch(/^private:books\/files\/.*\.pdf$/);
    expect(readFileSync(privateBookFilePath(uploaded.body.reference)!).toString()).toBe("%PDF-1.4");
    const served = await request(app).get(`/uploads/${uploaded.body.reference.slice(8)}`);
    expect(served.status).toBe(404);
  });
});
