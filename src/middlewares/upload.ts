import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs";
import path from "node:path";
import type { Request } from "express";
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
  audio_file: { directory: "public/sermons/audio", types: audioTypes },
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
