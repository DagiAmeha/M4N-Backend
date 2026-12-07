import { Request, Response } from "express";
import { AuthService } from "./auth.service.js";
import { UserService } from "../users/user.service.js";
import { RegisterInput, UpdateProfileInput } from "../users/user.types.js";
import { localProfileImageName, uploadedMediaUrl } from "../../middlewares/upload.js";
import { unlink } from "node:fs/promises";
import admin from "../../config/firebase.js";
import { EventService } from "../events/event.service.js";
import Donation from "../donations/donation.model.js";
import { hasActiveSubscription } from "../subscriptions/subscription.service.js";
import { User } from "../users/user.model.js";
import { isObjectIdOrHexString } from "mongoose";
import { setTimeout as delay } from "node:timers/promises";

export class AuthController {
  /**
   * POST /auth/register
   */
  static async register(req: Request, res: Response): Promise<void> {
    try {
      const token = req.headers.authorization?.startsWith("Bearer ")
        ? req.headers.authorization.slice(7) : undefined;
      if (!token) {
        res.status(401).json({ success: false, message: "Firebase authentication is required" });
        return;
      }
      let identity;
      try { identity = await admin.auth().verifyIdToken(token, true); }
      catch {
        res.status(401).json({ success: false, message: "Invalid Firebase token" });
        return;
      }
      const input: RegisterInput = {
        firebaseUid: identity.uid,
        email: identity.email || "",
        username: req.body?.username,
        password: req.body?.password,
        phone_number: req.body?.phone_number,
        role: "user",
      };

      // Basic validation
      if (
        !input.username ||
        !input.email ||
        !input.password ||
        !input.phone_number
      ) {
        res.status(400).json({
          success: false,
          message: "Please provide username, email, password, and phone_number",
        });
        return;
      }

      // if (input.role) {
      //   res.status(400).json({
      //     success: false,
      //     message: "Role cannot be set during registration",
      //   });
      //   return;
      // }
      const result = await AuthService.createUser(input);

      res.status(201).json({
        success: true,
        message: "User registered successfully",
        data: UserService.toResponse(result),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Registration failed";
      res.status(400).json({
        success: false,
        message,
      });
    }
  }

  /**
   * POST /auth/session
   */

  static async manageSession(req: Request, res: Response): Promise<void> {
    try {
      // Accept token from body OR Authorization header
      const authHeader = req.headers.authorization;
      const idToken =
        req.body?.idToken ??
        (authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined);

      if (!idToken) {
        res.status(400).json({ success: false, message: "idToken is required" });
        return;
      }

      const user = await AuthService.verifySession(idToken);

      res.status(200).json({
        success: true,
        message: "Session verified",
        user,
        data: user,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Authentication failed";
      res.status(401).json({ success: false, message });
    }
  }

  static checkSession(req: Request, res: Response): void {
    res.set("Cache-Control", "no-store");
    res.status(req.userId && req.emailVerified === true ? 204 : 403).end();
  }

  static async logout(req: Request, res: Response): Promise<void> {
    res.set("Cache-Control", "no-store");
    const uid = req.userId;
    if (!uid || req.emailVerified !== true) {
      res.status(403).json({ success: false, message: "Sign in to your account first." });
      return;
    }

    try {
      // Firebase records revocation in whole seconds. Include sessions opened
      // in the same second as the sign-out request.
      await delay(1000 - (Date.now() % 1000));
      await admin.auth().revokeRefreshTokens(uid);
    } catch {
      res.status(503).json({ success: false, message: "Couldn’t sign out all devices. Try again." });
      return;
    }

    try {
      await User.updateOne({ firebaseUid: uid }, { $set: { fcm_tokens: [] } });
    } catch (error) {
      console.error("Could not clear device notifications on logout:", error);
    }
    res.status(204).end();
  }

  /**
   * GET /auth/profile
   */
  static async getProfile(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.userId!;
      const user = await AuthService.getProfile(userId);

      res.status(200).json({
        success: true,
        data: user,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to get profile";
      res.status(404).json({
        success: false,
        message,
      });
    }
  }

  /**
   * PUT /auth/profile
   */
  static async updateProfile(req: Request, res: Response): Promise<void> {
    let savedImage = false;
    try {
      const userId = req.userId!;
      const updateData: UpdateProfileInput = req.body ?? {};

      const allowedFields: UpdateProfileInput = {};
      if (updateData.username !== undefined) {
        const name = typeof updateData.username === "string" ? updateData.username.trim() : "";
        if (name.length < 3 || name.length > 30) {
          res.status(400).json({ success: false, message: "Use 3–30 characters for the username." });
          return;
        }
        allowedFields.username = name;
      }
      if (updateData.phone_number !== undefined) {
        const phone = typeof updateData.phone_number === "string"
          ? updateData.phone_number.replace(/[\s().-]/g, "")
          : "";
        if (!/^\+?\d{7,15}$/.test(phone)) {
          res.status(400).json({ success: false, message: "Enter a valid phone number." });
          return;
        }
        allowedFields.phone_number = phone;
      }
      if (!req.file && updateData.profile_image && localProfileImageName(updateData.profile_image)) {
        const existing = await UserService.findByFirebaseId(userId);
        if (existing?.profile_image !== updateData.profile_image) {
          res.status(400).json({ success: false, message: "Upload the profile image as a file." });
          return;
        }
      }
      if (updateData.profile_image)
        allowedFields.profile_image = updateData.profile_image;
      if (req.file) allowedFields.profile_image = uploadedMediaUrl(req.file, req);
      if (Object.keys(allowedFields).length === 0) {
        res.status(400).json({ success: false, message: "No changes to save." });
        return;
      }

      const user = req.file
        ? await UserService.updateProfile(userId, allowedFields, req.file.filename)
        : await UserService.updateProfile(userId, allowedFields);

      if (!user) {
        res.status(404).json({
          success: false,
          message: "User not found",
        });
        return;
      }

      savedImage = Boolean(req.file);
      res.status(200).json({
        success: true,
        message: "Profile updated successfully",
        data: UserService.toResponse(user),
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
        res.status(409).json({ success: false, message: "That username is taken." });
        return;
      }
      res.status(500).json({ success: false, message: "Couldn’t save your profile." });
    } finally {
      if (req.file && !savedImage) {
        await unlink(req.file.path).catch(() => {});
      }
    }
  }

  /**
   * GET /auth/stats
   * Returns user statistics (for Profile page)
   */
  static async getStats(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.userId!;
      await AuthService.getProfile(userId);
      const [donations, registrations, isPremium] = await Promise.all([
        Donation.aggregate<{ total: number }>([
          { $match: { userId, status: "completed" } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ]),
        EventService.getMyEvents(userId),
        hasActiveSubscription(userId),
      ]);

      res.status(200).json({
        success: true,
        data: {
          total_donations: donations[0]?.total ?? 0,
          is_premium: isPremium,
          events_registered: registrations.length,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to get stats";
      res.status(404).json({ success: false, message });
    }
  }

  /**
   * GET /auth/users (admin only)
   * Returns paginated list of all users
   */
  static async getAllUsers(req: Request, res: Response): Promise<void> {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const skip = (page - 1) * limit;

      const [users, total] = await Promise.all([
        User.find().select("-password").sort({ createdAt: -1 }).skip(skip).limit(limit),
        User.countDocuments(),
      ]);

      res.status(200).json({
        success: true,
        data: users,
        pagination: { total, page, limit, pages: Math.ceil(total / limit) },
      });
    } catch {
      res.status(500).json({ success: false, message: "Failed to load users" });
    }
  }

  /**
   * DELETE /auth/users/:userId (admin only)
   * Removes sign-in access and the local account while retaining financial history.
   */
  static async deleteUser(req: Request, res: Response): Promise<void> {
    const userId = String(req.params.userId ?? "");
    if (!isObjectIdOrHexString(userId)) {
      res.status(400).json({ success: false, message: "Invalid user ID" });
      return;
    }

    try {
      const target = await User.findById(userId).select("firebaseUid username");
      if (!target) {
        res.status(404).json({ success: false, message: "User not found" });
        return;
      }
      if (req.userId === target.firebaseUid || req.userId === String(target._id)) {
        res.status(409).json({ success: false, message: "You cannot delete your own account." });
        return;
      }

      try {
        await admin.auth().deleteUser(target.firebaseUid);
      } catch (error) {
        const code = typeof error === "object" && error !== null && "code" in error
          ? String(error.code)
          : "";
        if (code !== "auth/user-not-found") {
          console.error("Failed to delete Firebase user:", code || "unknown error");
          res.status(502).json({ success: false, message: "Failed to remove sign-in access" });
          return;
        }
      }

      await User.deleteOne({ _id: target._id });
      res.json({ success: true, message: "User deleted" });
    } catch (error) {
      console.error(
        "Failed to delete user:",
        error instanceof Error ? error.message : "unknown error",
      );
      res.status(500).json({ success: false, message: "Failed to delete user" });
    }
  }
}
