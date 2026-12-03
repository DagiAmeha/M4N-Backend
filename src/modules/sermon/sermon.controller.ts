import { Request, Response } from "express";
import { stat } from "node:fs/promises";
import { SermonService } from "./sermon.service.js";
import {
  localSermonAudioPath,
  reuseStoredSermonCover,
  uploadedMediaUrl,
  uploadedSermonAudioRef,
} from "../../middlewares/upload.js";
import { getUserActiveSubscription, hasActiveSubscription } from "../subscriptions/subscription.service.js";
import {
  externalTeachingAudio, premiumOfflineExpiry, presentTeaching, teachingAudioClaims,
  teachingAudioUrl, teachingAudioVersion,
} from "./sermon-media.js";

function apiOrigin(req: Request): string {
  return process.env.BASE_URL || `${req.protocol}://${req.get("host")}`;
}

function mediaError(res: Response, status: number, message: string) {
  return res.status(status).json({ success: false, message });
}

async function serveTeachingAudio(req: Request, res: Response, download: boolean) {
  res.set("Cache-Control", "private, no-store");
  const id = String(req.params.id);
  const claims = teachingAudioClaims(req.query.token, id, download ? "teaching-download" : "teaching-stream");
  if (!claims || (download && (!req.userId || req.userId !== claims.userId))) {
    return mediaError(res, 403, "Audio permission has expired or is invalid");
  }

  const teaching = await SermonService.findTeaching(id);
  const reference = teaching?.audio_file;
  if (!teaching || !reference || claims.version !== teachingAudioVersion(reference)) {
    return mediaError(res, 404, "Teaching audio is unavailable");
  }
  if (teaching.is_premium && !claims.admin &&
      (!claims.userId || !await hasActiveSubscription(claims.userId))) {
    return mediaError(res, 403, "An active membership is required for this teaching");
  }
  const file = localSermonAudioPath(reference, apiOrigin(req));
  if (!file) return mediaError(res, 404, "Teaching audio is unavailable");

  res.set("X-Content-Type-Options", "nosniff");
  return res.sendFile(file, { cacheControl: false });
}

const audioUrlFromBody = (value: unknown): string | undefined => {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new Error("audio_file must be a URL");
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("audio_file must be an HTTP URL");
  }
  return url.toString();
};

export class SermonController {
  static async getAdminSermons(req: Request, res: Response) {
    try {
      const categoryId = typeof req.query.categoryId === "string" ? req.query.categoryId : undefined;
      const viewer = { userId: req.userId, admin: true };
      const origin = apiOrigin(req);
      const sermons = categoryId
        ? await SermonService.getAllSermonsInCategory(categoryId, origin, viewer)
        : await SermonService.getAllSermons(origin, viewer);
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: sermons });
    } catch {
      res.status(400).json({ success: false, message: "Failed to load sermons" });
    }
  }
  /**
   * GET /categories
   * Phase 1 loading
   */
  static async getAllCategories(req: Request, res: Response) {
    const categories = await SermonService.getAllCategories();

    res.status(200).json({ success: true, data: categories });
    return;
  }

  /**
   * POST /categories (admin only)
   */
  static async createCategory(req: Request, res: Response) {
    try {
      const file = req.file as Express.Multer.File | undefined;
      const { name, description } = req.body;

      if (!name || !file) {
        return res
          .status(400)
          .json({ success: false, message: "Name and image are required" });
      }

      const category = await SermonService.createCategory({
        name,
        imageUrl: uploadedMediaUrl(file, req),
        description,
      });

      res.status(201).json({ success: true, data: category });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Failed to create",
      });
    }
  }

  /**
   * PUT /categories/:id (admin only)
   */
  static async updateCategory(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const file = req.file as Express.Multer.File | undefined;
      const { name, description } = req.body;

      const updatePayload: any = {};
      if (name) updatePayload.name = name;
      if (description !== undefined) updatePayload.description = description;
      if (file) updatePayload.imageUrl = uploadedMediaUrl(file, req);

      const category = await SermonService.updateCategory(id, updatePayload);
      res.json({ success: true, data: category });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Failed to update",
      });
    }
  }

  /**
   * DELETE /categories/:id (admin only)
   */
  static async deleteCategory(req: Request, res: Response) {
    try {
      const { id } = req.params;
      await SermonService.deleteCategory(id);
      res.json({ success: true, message: "Category deleted" });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Failed to delete",
      });
    }
  }
  /**
   * POST /sermons (admin only)
   */
  static async create(req: Request, res: Response) {
    try {
      const files = req.files as {
        cover_image?: Express.Multer.File[];
        audio_file?: Express.Multer.File[];
      };

      if (!files?.cover_image) {
        res.status(400).json({
          success: false,
          message: "Cover image is required",
        });
        return;
      }
      await reuseStoredSermonCover(files.cover_image[0]);
      const catagoryId = await SermonService.getCategoryByName(
        req.body.category,
        uploadedMediaUrl(files.cover_image[0], req),
      );
      req.body.category = catagoryId;

      const sermonData = {
        ...req.body,
        cover_image: uploadedMediaUrl(files.cover_image[0], req),
        audio_file: files.audio_file
          ? uploadedSermonAudioRef(files.audio_file[0])
          : audioUrlFromBody(req.body.audio_file),
      };

      const origin = apiOrigin(req);
      const sermon = await SermonService.create(sermonData, origin);

      res.status(201).json({
        success: true,
        data: presentTeaching(sermon.toObject(), origin, { userId: req.userId, admin: true }, true),
      });
    } catch (error) {
      console.error("Error creating sermon:", error);
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Failed",
      });
    }
  }

  /**
   * GET /sermons
   */
  static async getAllSermonsInCatagory(req: Request, res: Response) {
    const categoryId = req.query.categoryId as string | undefined;

    if (!categoryId) {
      return res
        .status(400)
        .json({ success: false, message: "Category ID is required" });
    }

    try {
      const sermons = await SermonService.getAllSermonsInCategory(
        categoryId,
        apiOrigin(req),
        { userId: req.userId },
      );
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: sermons });
    } catch (error) {
      res.status(500).json({ success: false });
    }
  }

  static async getAllSermons(req: Request, res: Response) {
    try {
      const sermons = await SermonService.getAllSermons(apiOrigin(req), { userId: req.userId });
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: sermons });
    } catch (error) {
      res.status(500).json({ success: false, message: "Failed to fetch sermons" });
    }
  }

  /**
   * GET /sermons/:id
   */
  static async getOneSermon(req: Request, res: Response) {
    try {
      const { slug } = req.params;
      const sermon = await SermonService.getSermonById(String(slug), apiOrigin(req), { userId: req.userId });

      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: sermon });
    } catch (error) {
      res.status(403).json({
        success: false,
        message: error instanceof Error ? error.message : "Access denied",
      });
    }
  }

  static async offlineLicense(req: Request, res: Response) {
    res.set("Cache-Control", "private, no-store");
    const userId = req.userId;
    if (!userId || req.emailVerified === false) {
      return mediaError(res, 403, "Sign in with a verified account to download teachings");
    }
    const teaching = await SermonService.findTeaching(String(req.params.id));
    const reference = teaching?.audio_file;
    if (!teaching || !reference) return mediaError(res, 404, "Teaching audio is unavailable");

    const now = new Date();
    const subscription = teaching.is_premium ? await getUserActiveSubscription(userId) : null;
    const expiresAt = subscription?.endDate ? premiumOfflineExpiry(now, subscription.endDate) : null;
    if (teaching.is_premium && (!expiresAt || expiresAt <= now)) {
      return mediaError(res, 403, "An active membership is required for this teaching");
    }

    const origin = apiOrigin(req);
    const local = localSermonAudioPath(reference, origin);
    const external = !local && !teaching.is_premium ? externalTeachingAudio(reference) : undefined;
    if (!local && external?.protocol !== "https:") {
      return mediaError(res, 409, "This teaching’s audio needs to be uploaded before it can be downloaded");
    }
    if (local && !await stat(local).then((file) => file.isFile(), () => false)) {
      return mediaError(res, 404, "Teaching audio file is missing");
    }

    const { audio_file: _reference, ...metadata } = teaching.toObject();
    const teachingId = String(teaching._id);
    return res.json({
      success: true,
      data: {
        teaching: metadata,
        ownerUid: userId,
        contentVersion: teachingAudioVersion(reference),
        issuedAt: now,
        expiresAt,
        downloadUrl: local
          ? teachingAudioUrl(origin, teachingId, reference, "teaching-download", { userId })
          : external!.href,
      },
    });
  }

  static audio(req: Request, res: Response) {
    return serveTeachingAudio(req, res, false);
  }

  static offlineFile(req: Request, res: Response) {
    return serveTeachingAudio(req, res, true);
  }

  /**
   * PUT /sermons/:slug (admin only)
   */
  static async updateSermon(req: Request, res: Response) {
    try {
      const { slug } = req.params;
      const files = req.files as {
        cover_image?: Express.Multer.File[];
        audio_file?: Express.Multer.File[];
      };
      const filePaths: { cover_image?: string; audio_file?: string } = {};
      if (files?.cover_image) {
        await reuseStoredSermonCover(files.cover_image[0]);
        filePaths.cover_image = uploadedMediaUrl(files.cover_image[0], req);
      }
      if (files?.audio_file) {
        filePaths.audio_file = uploadedSermonAudioRef(files.audio_file[0]);
      } else {
        filePaths.audio_file = audioUrlFromBody(req.body.audio_file);
      }
      const origin = apiOrigin(req);
      const updated = await SermonService.updateSermon(
        slug,
        req.body,
        filePaths,
        origin,
      );
      res.json({
        success: true,
        data: presentTeaching(updated.toObject(), origin, { userId: req.userId, admin: true }, true),
      });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Failed to update",
      });
    }
  }

  /**
   * DELETE /sermons/:slug (admin only)
   */
  static async deleteSermon(req: Request, res: Response) {
    try {
      const { slug } = req.params;
      await SermonService.deleteSermon(slug);
      res.json({ success: true, message: "Sermon deleted" });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Failed to delete",
      });
    }
  }
}
