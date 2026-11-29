import { Request, Response } from "express";
import { SermonService } from "./sermon.service.js";
import { uploadedMediaUrl } from "../../middlewares/upload.js";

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
      const sermons = categoryId
        ? await SermonService.getAllSermonsInCategory(categoryId, req.userId, true)
        : await SermonService.getAllSermons(req.userId, true);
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
    console.log("Creating sermon with data:", req.body);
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
      const catagoryId = await SermonService.getCategoryByName(
        req.body.category,
        uploadedMediaUrl(files.cover_image[0], req),
      );
      req.body.category = catagoryId;

      const sermonData = {
        ...req.body,
        cover_image: uploadedMediaUrl(files.cover_image[0], req),
        audio_file: files.audio_file
          ? uploadedMediaUrl(files.audio_file[0], req)
          : audioUrlFromBody(req.body.audio_file),
      };

      const sermon = await SermonService.create(sermonData);

      res.status(201).json({
        success: true,
        data: sermon,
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
        req.userId,
      );
      res.json({ success: true, data: sermons });
    } catch (error) {
      res.status(500).json({ success: false });
    }
  }

  static async getAllSermons(req: Request, res: Response) {
    try {
      const sermons = await SermonService.getAllSermons(req.userId);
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
      const sermon = await SermonService.getSermonById(slug, req.userId);

      res.json({ success: true, data: sermon });
    } catch (error) {
      res.status(403).json({
        success: false,
        message: error instanceof Error ? error.message : "Access denied",
      });
    }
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
      const filePaths: any = {};
      if (files?.cover_image) filePaths.cover_image = uploadedMediaUrl(files.cover_image[0], req);
      if (files?.audio_file) {
        filePaths.audio_file = uploadedMediaUrl(files.audio_file[0], req);
      } else {
        filePaths.audio_file = audioUrlFromBody(req.body.audio_file);
      }
      const updated = await SermonService.updateSermon(
        slug,
        req.body,
        filePaths,
      );
      res.json({ success: true, data: updated });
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
