import { CategoryModel, SermonModel } from "./sermon.model.js";
import slugify from "slugify";
import { CreateSermonInput } from "./sermon.types.js";
import mongoose from "mongoose";
import { hasActiveSubscription } from "../subscriptions/subscription.service.js";
import { localSermonAudioPath } from "../../middlewares/upload.js";
import { presentTeaching, type MediaViewer } from "./sermon-media.js";
import { enqueueNotification } from "../notifications/notification.service.js";

const slugifyFn = (slugify as any).default ? (slugify as any).default : slugify;

const categoryNamePattern = (name: string) =>
  new RegExp("^" + name.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&") + "$", "i");

export class SermonService {
  static async getAllCategories() {
    return CategoryModel.find().sort({ name: 1 });
  }

  static async getAllSermons(origin: string, viewer: MediaViewer) {
    const sermons = await SermonModel.find().sort({ date: -1 });
    const entitled = viewer.admin || (viewer.userId ? await hasActiveSubscription(viewer.userId) : false);
    return sermons.map((sermon) => presentTeaching(sermon.toObject(), origin, viewer, entitled));
  }

  static async getAllSermonsInCategory(categoryId: string, origin: string, viewer: MediaViewer) {
    const categoryObjId = new mongoose.Types.ObjectId(categoryId as string);
    const sermons = await SermonModel.find({ category: categoryObjId }).sort({
      date: -1,
    });
    const entitled = viewer.admin || (viewer.userId ? await hasActiveSubscription(viewer.userId) : false);
    return sermons.map((sermon) => presentTeaching(sermon.toObject(), origin, viewer, entitled));
  }

  static async create(input: CreateSermonInput, origin: string) {
    // generate unique slug from title using slugify package
    const base = slugifyFn(input.title || "sermon", {
      lower: true,
      strict: true,
    }) || `sermon-${new mongoose.Types.ObjectId().toHexString()}`;
    let slug = base;
    let counter = 0;
    while (await SermonModel.exists({ slug })) {
      counter += 1;
      slug = `${base}-${counter}`;
    }

    const sermon = new SermonModel({
      ...input,
      date: new Date(input.date),
      slug,
    });
    if (sermon.is_premium && sermon.audio_file && !localSermonAudioPath(sermon.audio_file, origin)) {
      throw new Error("Upload the audio file to make this teaching premium");
    }
    return SermonModel.db.transaction(async (session) => {
      const saved = await sermon.save({ session });
      await enqueueNotification({
        id: "teaching:" + saved.id,
        type: "teaching", title: "New teaching",
        body: saved.title.slice(0, 240),
      }, session);
      return saved;
    });
  }

  static async createCategory(input: {
    name: string;
    imageUrl: string;
    description?: string;
  }) {
    const existing = await CategoryModel.findOne({
      name: categoryNamePattern(input.name),
    });
    if (existing) throw new Error("Category with that name already exists");

    return CategoryModel.create({
      name: input.name,
      imageUrl: input.imageUrl,
      description: input.description,
    });
  }

  static async updateCategory(
    id: string | string[],
    input: { name?: string; imageUrl?: string; description?: string },
  ) {
    const category = await CategoryModel.findById(id);
    if (!category) throw new Error("Category not found");

    if (input.name && input.name !== category.name) {
      const existing = await CategoryModel.findOne({
        name: categoryNamePattern(input.name),
        _id: { $ne: category._id },
      });
      if (existing) throw new Error("Another category with that name exists");
    }

    if (input.name) category.name = input.name;
    if (input.imageUrl) category.imageUrl = input.imageUrl;
    if (input.description !== undefined)
      category.description = input.description;

    await category.save();
    return category;
  }

  static async getCategoryByName(name: string, imageUrl: string) {
    let category = await CategoryModel.findOne({
      name: categoryNamePattern(name),
    });

    if (!category) {
      category = await CategoryModel.create({
        name,
        imageUrl,
        description: `Collection of sermons related to ${name}`,
      });
    }
    return category._id;
  }
  static async deleteCategory(id: string | string[]) {
    const categoryObjId = new mongoose.Types.ObjectId(id as string);

    // Prevent deletion if sermons reference this category
    const inUse = await SermonModel.exists({ category: categoryObjId });
    if (inUse)
      throw new Error("Cannot delete category while sermons reference it");

    const deleted = await CategoryModel.findByIdAndDelete(id);
    if (!deleted) throw new Error("Category not found");
    return deleted;
  }

  static async findTeaching(id: string) {
    const byId = mongoose.Types.ObjectId.isValid(id) ? await SermonModel.findById(id) : null;
    return byId ?? SermonModel.findOne({ slug: id });
  }

  static async getSermonById(id: string, origin: string, viewer: MediaViewer) {
    const sermon = await this.findTeaching(id);
    if (!sermon) throw new Error("Sermon not found");
    const entitled = viewer.admin || (sermon.is_premium && viewer.userId
      ? await hasActiveSubscription(viewer.userId)
      : false);
    return presentTeaching(sermon.toObject(), origin, viewer, entitled);
  }

  static async updateSermon(
    slugOrId: string | string[],
    input: Partial<CreateSermonInput>,
    files: { cover_image?: string; audio_file?: string },
    origin: string,
  ) {
    const sermon = await SermonModel.findOne({ slug: slugOrId });
    if (!sermon) throw new Error("Sermon not found");
    const wasPremium = sermon.is_premium;

    // update fields
    const titleChanged = Boolean(input.title && input.title !== sermon.title);
    if (input.title) sermon.title = input.title;
    if (input.pastor_name) sermon.pastor_name = input.pastor_name;
    if (input.date) sermon.date = new Date(input.date);
    if (input.category) sermon.category = new mongoose.Types.ObjectId(input.category);
    if (input.is_premium !== undefined) sermon.is_premium = input.is_premium;
    if (files.cover_image) sermon.cover_image = files.cover_image;
    if (files.audio_file) sermon.audio_file = files.audio_file;
    if (sermon.is_premium && (!wasPremium || files.audio_file) && sermon.audio_file &&
        !localSermonAudioPath(sermon.audio_file, origin)) {
      throw new Error("Upload the audio file to make this teaching premium");
    }

    // update slug if title changes
    if (titleChanged) {
      const base = slugifyFn(input.title, { lower: true, strict: true })
        || `sermon-${sermon._id.toString()}`;
      let slug = base;
      let counter = 0;
      while (await SermonModel.exists({ slug, _id: { $ne: sermon._id } })) {
        counter += 1;
        slug = `${base}-${counter}`;
      }
      sermon.slug = slug;
    }

    await sermon.save();
    return sermon;
  }

  static async deleteSermon(slugOrId: string | string[]) {
    let sermon = null as any;

    sermon = await SermonModel.findOne({ slug: slugOrId });

    if (!sermon) throw new Error("Sermon not found");
    await SermonModel.deleteOne({ _id: sermon._id });
    return { success: true };
  }
}
