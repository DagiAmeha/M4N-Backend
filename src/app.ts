import express from "express";
import multer from "multer";
import cors from "cors";
import mongoose from "mongoose";
import authRoutes from "./modules/auth/auth.routes.js";
import eventRoutes from "./modules/events/event.routes.js";
import stripJsonComments from "strip-json-comments";
import sermonRoutes from "./modules/sermon/sermon.routes.js";
import bookRoutes from "./modules/books/book.routes.js";
import paymentRoutes from "./modules/payments/payment.routes.js";
import purchaseRoutes from "./modules/purchases/purchase.route.js";
import subscriptionRoutes from "./modules/subscriptions/subscription.routes.js";
import testimonyRoutes from "./modules/testimonies/testimony.routes.js";
import donationRoutes from "./modules/donations/donation.routes.js";
import userRoutes from "./modules/users/user.routes.js";
import dashboardRoutes from "./modules/dashboard/dashboard.routes.js";
import liveRoutes from "./modules/live/live.routes.js";
import { excludeLegacyTeachingAudio, publicUploadDir } from "./middlewares/upload.js";
import { paymentResultHtml } from "./modules/payments/payment-result.js";
import {
  androidAppAssociation,
  appleAppAssociation,
  paymentAppFallbackHtml,
} from "./modules/payments/payment-app-link.js";

const app = express();
app.set("trust proxy", 1);

// Middleware
app.disable("x-powered-by");
const allowedOrigins = (process.env.CORS_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean);
app.use(cors({ origin: (origin, callback) => {
  callback(null, !origin || allowedOrigins.includes(origin) ||
    (process.env.NODE_ENV !== "production" && allowedOrigins.length === 0));
} }));
app.use("/uploads", excludeLegacyTeachingAudio, express.static(publicUploadDir, {
  dotfiles: "deny",
  index: false,
  setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff"),
}));
app.use(express.text({ type: "application/json" }));

app.use((req, res, next) => {
  if (req.is("application/json") && typeof req.body === "string") {
    try {
      const clean = stripJsonComments(req.body.replace(/^\uFEFF/, ""));
      req.body = JSON.parse(clean);
    } catch (err) {
      return res.status(400).json({ error: "Invalid JSON" });
    }
  }
  next();
});
app.use(express.json());

// // Health check route
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});
app.get("/ready", (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({ status: connected ? "ready" : "unavailable" });
});

app.get("/payment-result", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.type("html").send(paymentResultHtml(req.query.status, req.query.type));
});

app.get("/payment-complete", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.type("html").send(paymentAppFallbackHtml(req.query.type));
});

app.get("/.well-known/assetlinks.json", (_req, res) => {
  const association = androidAppAssociation(process.env);
  if (association === null) return res.sendStatus(404);
  res.json(association);
});

app.get("/.well-known/apple-app-site-association", (_req, res) => {
  const association = appleAppAssociation(process.env);
  if (association === null) return res.sendStatus(404);
  res.json(association);
});

app.use("/api/live", liveRoutes);

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/sermons", sermonRoutes);
app.use("/api/books", bookRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/purchase", purchaseRoutes);
app.use("/api/subscription", subscriptionRoutes);
app.use("/api/events", eventRoutes);
app.use("/api/testimonies", testimonyRoutes);
app.use("/api/donations", donationRoutes);
app.use("/api/users", userRoutes);
app.use("/api/dashboard", dashboardRoutes);


// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.method} ${req.url} not found`,
  });
});

app.use(
  (
    err: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (err instanceof multer.MulterError) {
      return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
        success: false,
        message: err.code === "LIMIT_FILE_SIZE" ? "Upload exceeds the 100 MB limit" : err.message,
      });
    }
    if (err instanceof Error && (err.message.startsWith("Unsupported file type") || err.message.startsWith("Unsupported upload field"))) {
      return res.status(400).json({ success: false, message: err.message });
    }
    console.error("GLOBAL ERROR:", err);
    const status = Number(err.status) || 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({
      success: false,
      message: process.env.NODE_ENV === "production" ? "Unable to complete the request" : err.message,
      ...(process.env.NODE_ENV !== "production" ? { stack: err.stack } : {}),
    });
  },
);

export default app;
