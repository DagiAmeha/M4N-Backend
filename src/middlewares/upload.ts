import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants, createReadStream, mkdir } from "node:fs";
import { copyFile, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import type { Request, RequestHandler } from "express";
import multer from "multer";

// Keep this directory outside public_html. Express exposes only its public child.
export const uploadRoot = path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads"));
export const publicUploadDir = path.join(uploadRoot, "public");
const privateUploadDir = path.join(uploadRoot, "private");

const imageTypes: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};
const audioTypes: Record<string, string> = {
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/webm": ".webm",
};

const destinations: Record<string, { directory: string; types: Record<string, string> }> = {
  image: { directory: "public/sermons/categories", types: imageTypes },
  cover_image: { directory: "public/sermons/images", types: imageTypes },
  audio_file: { directory: "private/sermons/audio", types: audioTypes },
  coverImage: { directory: "public/books/covers", types: imageTypes },
  file: { directory: "private/books/files", types: { "application/pdf": ".pdf" } },
  profile_image: { directory: "public/users/profiles", types: imageTypes },
  images: { directory: "public/testimonies/images", types: imageTypes },
};

const destinationFor = (req: Request, file: Express.Multer.File) =>
  file.fieldname === "cover_image" && req.baseUrl === "/api/events"
    ? { directory: "public/events/images", types: imageTypes }
    : destinations[file.fieldname];

const storage = multer.diskStorage({
  destination: (req, file, callback) => {
    const destination = destinationFor(req, file);
    if (!destination) return callback(new Error(`Unsupported upload field: ${file.fieldname}`), "");
    const directory = path.join(uploadRoot, destination.directory);
    mkdir(directory, { recursive: true }, (error) => callback(error, directory));
  },
  filename: (req, file, callback) => {
    const extension = destinationFor(req, file)?.types[file.mimetype];
    if (!extension) return callback(new Error(`Unsupported file type for ${file.fieldname}`), "");
    callback(null, `${randomUUID()}${extension}`);
  },
});

export const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024, files: 10 },
  fileFilter: (req, file, callback) => {
    const destination = destinationFor(req, file);
    if (!destination || !destination.types[file.mimetype]) {
      return callback(new Error(`Unsupported file type for ${file.fieldname}`));
    }
    callback(null, true);
  },
});

const sermonImageExtensions = new Set(Object.values(imageTypes));
const sermonImageDigestIndexes = new Map<string, Map<string, string>>();
const sermonImageDigestIndexLoads = new Map<string, Promise<Map<string, string>>>();

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk: Buffer) => hash.update(chunk));
    stream.once("error", reject);
    stream.once("end", () => resolve(hash.digest("hex")));
  });
}

async function sermonImageDigestIndex(directory: string, incomingPath: string) {
  const cached = sermonImageDigestIndexes.get(directory);
  if (cached) return cached;

  let loading = sermonImageDigestIndexLoads.get(directory);
  if (!loading) {
    loading = (async () => {
      const index = new Map<string, string>();
      const entries = await readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !sermonImageExtensions.has(path.extname(entry.name).toLowerCase())) continue;
        const filePath = path.join(directory, entry.name);
        if (path.resolve(filePath) === path.resolve(incomingPath)) continue;
        try {
          const digest = await sha256File(filePath);
          if (!index.has(digest)) index.set(digest, filePath);
        } catch {
          // Ignore files removed or replaced while the index is being built.
        }
      }
      sermonImageDigestIndexes.set(directory, index);
      return index;
    })();
    sermonImageDigestIndexLoads.set(directory, loading);
  }

  try {
    return await loading;
  } finally {
    if (sermonImageDigestIndexLoads.get(directory) === loading) {
      sermonImageDigestIndexLoads.delete(directory);
    }
  }
}

/** Reuses an identical stored sermon cover instead of keeping another copy. */
export async function reuseStoredSermonCover(file: Express.Multer.File): Promise<Express.Multer.File> {
  const directory = path.join(publicUploadDir, "sermons", "images");
  const filePath = path.resolve(file.path);
  if (path.dirname(filePath) !== directory ||
      !sermonImageExtensions.has(path.extname(filePath).toLowerCase())) {
    throw new Error("Uploaded file is not a sermon cover image");
  }

  const digest = await sha256File(filePath);
  const index = await sermonImageDigestIndex(directory, filePath);
  let existingPath = index.get(digest);
  if (existingPath) {
    try {
      if (!(await stat(existingPath)).isFile()) existingPath = undefined;
    } catch {
      existingPath = undefined;
    }
  }

  if (existingPath) {
    if (filePath !== existingPath) await unlink(filePath);
    file.path = existingPath;
    file.filename = path.basename(existingPath);
    return file;
  }

  // Content-address new files so repeated covers can be found without rescanning.
  const storedPath = path.join(directory, `${digest}${path.extname(filePath).toLowerCase()}`);
  if (filePath !== storedPath) {
    try {
      await copyFile(filePath, storedPath, fsConstants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    await unlink(filePath);
  }
  index.set(digest, storedPath);
  file.path = storedPath;
  file.filename = path.basename(storedPath);
  return file;
}

export function uploadedMediaUrl(file: Express.Multer.File, req: Request): string {
  const relative = path.relative(publicUploadDir, file.path);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Uploaded file is not public media");
  }
  const configured = process.env.UPLOAD_PUBLIC_URL?.trim();
  const origin = process.env.BASE_URL?.trim() || `${req.protocol}://${req.get("host")}`;
  const base = configured || `${origin.replace(/\/+$/, "")}/uploads`;
  const url = new URL(`${base.replace(/\/+$/, "")}/${relative.split(path.sep).map(encodeURIComponent).join("/")}`);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid upload public URL");
  return url.toString();
}

const profileImageFile = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:jpg|png|webp|gif|avif)$/i;

export function profileImagePath(filename: string): string | undefined {
  if (profileImageFile.test(filename)) return path.join(publicUploadDir, "users", "profiles", filename);
}

export function localProfileImageName(reference?: string): string | undefined {
  if (!reference) return undefined;
  const bases = [process.env.UPLOAD_PUBLIC_URL, process.env.BASE_URL &&
    `${process.env.BASE_URL.replace(/\/+$/, "")}/uploads`];
  try {
    const photo = new URL(reference);
    for (const configured of bases) {
      if (!configured) continue;
      const base = new URL(configured);
      const prefix = `${base.pathname.replace(/\/+$/, "")}/users/profiles/`;
      if (photo.origin === base.origin && photo.pathname.startsWith(prefix)) {
        const filename = photo.pathname.slice(prefix.length);
        if (profileImageFile.test(filename)) return filename;
      }
    }
  } catch {
    return undefined;
  }
}

export function uploadedBookFileRef(file: Express.Multer.File): string {
  const relative = path.relative(privateUploadDir, file.path).replace(/\\/g, "/");
  if (!/^books\/files\/[0-9a-f-]+\.pdf$/.test(relative)) {
    throw new Error("Uploaded file is not a book PDF");
  }
  return `private:${relative}`;
}

export function privateBookFilePath(reference: string): string | undefined {
  const relative = reference.startsWith("private:") ? reference.slice(8) : "";
  if (!/^books\/files\/[0-9a-f-]+\.pdf$/.test(relative)) return undefined;
  return path.join(privateUploadDir, ...relative.split("/"));
}

const sermonAudioName = /^[a-z0-9][a-z0-9_.-]{0,160}\.(?:mp3|m4a|aac|wav|ogg|webm)$/i;

export function uploadedSermonAudioRef(file: Express.Multer.File): string {
  const name = path.basename(file.path);
  if (!sermonAudioName.test(name) ||
      path.dirname(file.path) !== path.join(privateUploadDir, "sermons", "audio")) {
    throw new Error("Uploaded file is not teaching audio");
  }
  return `private:sermons/audio/${name}`;
}

export function localSermonAudioPath(reference: string, apiOrigin: string): string | undefined {
  const privatePrefix = "private:sermons/audio/";
  if (reference.startsWith(privatePrefix)) {
    const name = reference.slice(privatePrefix.length);
    return sermonAudioName.test(name) ? path.join(privateUploadDir, "sermons", "audio", name) : undefined;
  }

  // Previously uploaded files still exist on disk. Only trusted, local upload
  // URLs can be resolved to those files.
  try {
    const url = new URL(reference);
    const bases = [process.env.UPLOAD_PUBLIC_URL, new URL("/uploads", apiOrigin).href];
    for (const base of bases) {
      if (!base) continue;
      const media = new URL(base);
      const prefix = `${media.pathname.replace(/\/+$/, "")}/sermons/audio/`;
      if (url.host !== media.host || !["https:", "http:"].includes(url.protocol) ||
          url.username || url.password || !url.pathname.startsWith(prefix)) continue;
      const name = decodeURIComponent(url.pathname.slice(prefix.length));
      if (sermonAudioName.test(name)) return path.join(publicUploadDir, "sermons", "audio", name);
    }
  } catch {
    // External or malformed references cannot resolve to private local files.
  }
  return undefined;
}

export const excludeLegacyTeachingAudio: RequestHandler = (req, res, next) => {
  try {
    const decoded = decodeURIComponent(req.path).replace(/\\/g, "/");
    const normalized = path.posix.normalize(decoded).toLowerCase();
    if (normalized === "/sermons/audio" || normalized.startsWith("/sermons/audio/")) {
      res.sendStatus(404);
      return;
    }
  } catch {
    res.sendStatus(400);
    return;
  }
  next();
};
