import { Router, type RequestHandler } from "express";
import { TestimonyController } from "./testimony.controller.js";
import { authMiddleware } from "../auth/auth.middleware.js";
import { adminOnly } from "../../middlewares/admin.middleware.js";
import { upload } from "../../middlewares/upload.js";
import admin from "../../config/firebase.js";

const router = Router();

const optionalViewer: RequestHandler = async (req, res, next) => {
  res.vary("Authorization");
  const token = /^Bearer (\S+)$/i.exec(req.get("Authorization") ?? "")?.[1];
  if (token) {
    res.set("Cache-Control", "private, no-store");
    try {
      req.userId = (await admin.auth().verifyIdToken(token, true)).uid;
    } catch {
      // Testimonials remain readable when the visitor has no valid session.
    }
  }
  next();
};

// Public
router.get("/", optionalViewer, TestimonyController.getTestimonies);
router.get("/search", optionalViewer, TestimonyController.searchTestimonies);
router.get("/:id", optionalViewer, TestimonyController.getTestimonyById);

// Authenticated
router.post("/:id/like", authMiddleware, TestimonyController.likeTestimony);
router.delete("/:id/like", authMiddleware, TestimonyController.unlikeTestimony);

// Admin
router.post("/", authMiddleware, adminOnly, upload.single("images"), TestimonyController.createTestimony);
router.put("/:id", authMiddleware, adminOnly, upload.single("images"), TestimonyController.updateTestimony);
router.delete("/:id", authMiddleware, adminOnly, TestimonyController.deleteTestimony);

export default router;
