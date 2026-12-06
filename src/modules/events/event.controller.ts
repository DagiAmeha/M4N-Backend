import { Request, Response } from "express";
import { EventService } from "./event.service.js";
import { CreateEventInput, UpdateEventInput } from "./event.types.js";
import { EventValidator } from "./event.validation.js";
import { uploadedMediaUrl } from "../../middlewares/upload.js";
import { EventRegistration } from "./event.registration.model.js";
import { User } from "../users/user.model.js";
import mongoose from "mongoose";
import { legacyEventSchedule } from "./event.schedule.js";

const eventInput = (req: Request): Record<string, any> => {
    const input: Record<string, any> = {};
    for (const field of ["title", "description", "type", "date", "time", "location", "cover_image", "allows_registration", "is_full", "capacity"]) {
        if (Object.prototype.hasOwnProperty.call(req.body ?? {}, field)) input[field] = req.body[field];
    }
    const body = req.body ?? {};
    if (input.date === undefined && body.date_label !== undefined) input.date = body.date_label;
    if (input.time === undefined && body.time_label !== undefined) input.time = body.time_label;
    if (input.date === undefined && input.time === undefined && body.date_time != null) {
        Object.assign(input, legacyEventSchedule(body.date_time));
    }
    for (const field of ["title", "description", "date", "time", "location"]) {
        if (typeof input[field] === "string") input[field] = input[field].trim();
    }
    if (typeof input.capacity === "string") {
        input.capacity = input.capacity === "" ? null : Number(input.capacity);
    }
    if (req.file) input.cover_image = uploadedMediaUrl(req.file, req);
    if (input.allows_registration === "true") input.allows_registration = true;
    if (input.allows_registration === "false") input.allows_registration = false;
    if (input.is_full === "true") input.is_full = true;
    if (input.is_full === "false") input.is_full = false;
    return input;
};

export class EventController {
    static async getRegistrations(req: Request<{ id: string }>, res: Response): Promise<void> {
        try {
            const event = await EventService.getEventById(req.params.id);
            if (!event) {
                res.status(404).json({ success: false, message: "Event not found" });
                return;
            }
            const registrations = await EventRegistration.find({ event_id: event._id }).sort({ createdAt: -1 }).lean();
            const users = await User.find({ firebaseUid: { $in: registrations.map((r) => r.user_id) } })
                .select("firebaseUid username email phone_number profile_image").lean();
            const byUid = new Map(users.map((user) => [user.firebaseUid, user]));
            res.json({ success: true, data: registrations.map((registration) => ({
                _id: String(registration._id),
                registeredAt: registration.createdAt,
                user: byUid.get(registration.user_id) ?? { username: "Deleted user" },
            })) });
        } catch {
            res.status(400).json({ success: false, message: "Failed to load registrations" });
        }
    }
    static async getMyEvents(req: Request, res: Response): Promise<void> {
        try {
            const registrations = await EventService.getMyEvents(req.userId!);
            res.status(200).json({ success: true, data: registrations });
        } catch (error) {
            res.status(500).json({ success: false, message: "Failed to fetch registrations" });
        }
    }

    /**
     * GET /api/events
     * Supports query params: ?page=1&limit=10&upcoming=true
     */
    static async getAllEvents(req: Request, res: Response): Promise<void> {
        try {
            const pageRaw = req.query.page !== undefined ? Number(req.query.page) : undefined;
            const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
            const upcomingRaw = req.query.upcoming;

            if (pageRaw !== undefined && (!Number.isInteger(pageRaw) || pageRaw < 1)) {
                res.status(400).json({ success: false, message: "page must be a positive integer" });
                return;
            }
            if (limitRaw !== undefined && (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100)) {
                res.status(400).json({ success: false, message: "limit must be an integer between 1 and 100" });
                return;
            }
            if (upcomingRaw !== undefined && upcomingRaw !== "true" && upcomingRaw !== "false") {
                res.status(400).json({ success: false, message: "upcoming must be true or false" });
                return;
            }

            const page = pageRaw ?? 1;
            const limit = limitRaw ?? 10;
            const upcoming = upcomingRaw === "true";

            const { events, total } = await EventService.getAllEvents({ page, limit, upcoming });

            res.status(200).json({
                success: true,
                data: events,
                pagination: {
                    total,
                    page,
                    limit,
                    pages: Math.ceil(total / limit)
                }
            });
        } catch (error) {
            res.status(500).json({ success: false, message: "Failed to fetch events" });
        }
    }

    /**
     * GET /api/events/:id
     */
    static async getEventById(req: Request<{ id: string }>, res: Response): Promise<void> {
        try {
            const event = await EventService.getEventById(req.params.id);
            if (!event) {
                res.status(404).json({ success: false, message: "Event not found" });
                return;
            }
            res.status(200).json({ success: true, data: await EventService.eventWithRegistrationCount(event) });
        } catch (error) {
            res.status(400).json({ success: false, message: "Invalid event ID format" });
        }
    }

    /**
     * POST /api/events
     */
    static async createEvent(req: Request, res: Response): Promise<void> {
        try {
            const input: CreateEventInput = eventInput(req) as CreateEventInput;

            const error = EventValidator.validateCreate(input);
            if (error) {
                res.status(400).json({ success: false, message: error });
                return;
            }

            const event = await EventService.createEvent(input);
            res.status(201).json({ success: true, data: event });
        } catch (error) {
            res.status(400).json({
                success: false,
                message: error instanceof Error ? error.message : "Failed to create event",
            });
        }
    }

    /**
     * PUT /api/events/:id
     */
    static async updateEvent(req: Request<{ id: string }>, res: Response): Promise<void> {
        try {
            const input: UpdateEventInput = eventInput(req) as UpdateEventInput;

            if (!input || Object.keys(input).length === 0) {
                res.status(400).json({ success: false, message: "At least one field must be provided" });
                return;
            }

            const error = EventValidator.validateUpdate(input);
            if (error) {
                res.status(400).json({ success: false, message: error });
                return;
            }

            const event = await EventService.updateEvent(req.params.id, input);
            if (!event) {
                res.status(404).json({ success: false, message: "Event not found" });
                return;
            }
            res.status(200).json({ success: true, data: await EventService.eventWithRegistrationCount(event) });
        } catch (error) {
            res.status(400).json({ success: false, message: "Failed to update event" });
        }
    }

    /**
     * DELETE /api/events/:id
     */
    static async deleteEvent(req: Request<{ id: string }>, res: Response): Promise<void> {
        try {
            const success = await EventService.deleteEvent(req.params.id);
            if (!success) {
                res.status(404).json({ success: false, message: "Event not found" });
                return;
            }
            res.status(200).json({ success: true, message: "Event deleted successfully" });
        } catch (error) {
            res.status(400).json({ success: false, message: "Failed to delete event" });
        }
    }

    /**
     * POST /api/events/:id/register
     */
    static async registerForEvent(req: Request<{ id: string }>, res: Response): Promise<void> {
        try {
            const userId = req.userId;
            if (!userId) {
                res.status(401).json({ success: false, message: "Unauthorized" });
                return;
            }

            if (!mongoose.isObjectIdOrHexString(req.params.id)) {
                res.status(400).json({ success: false, message: "Invalid event ID format" });
                return;
            }
            if (!req.emailVerified) {
                res.status(403).json({ success: false, message: "Verify your email before registering" });
                return;
            }
            const event = await EventService.registerForEvent(req.params.id, userId);
            res.status(200).json({
                success: true,
                message: "Successfully registered",
                data: {
                    registration_count: event.registration_count,
                    is_full: event.is_full
                }
            });
        } catch (error) {
            if (error instanceof Error && error.message === "Event not found") {
                res.status(404).json({ success: false, message: error.message });
                return;
            }
            if (error instanceof Error && (error.message === "Event is already full" || error.message === "Registration is not allowed")) {
                res.status(409).json({ success: false, message: error.message });
                return;
            }
            if (error instanceof Error && error.message === "Already registered") {
                res.status(409).json({ success: false, message: error.message });
                return;
            }
            res.status(500).json({
                success: false,
                message: "Registration failed",
            });
        }
    }

    /**
     * DELETE /api/events/:id/unregister
     */
    static async unregisterFromEvent(req: Request<{ id: string }>, res: Response): Promise<void> {
        try {
            const userId = req.userId;
            if (!userId) {
                res.status(401).json({ success: false, message: "Unauthorized" });
                return;
            }

            if (!mongoose.isObjectIdOrHexString(req.params.id)) {
                res.status(400).json({ success: false, message: "Invalid event ID format" });
                return;
            }
            const event = await EventService.unregisterFromEvent(req.params.id, userId);
            res.status(200).json({
                success: true,
                message: "Successfully unregistered",
                data: {
                    registration_count: event.registration_count,
                    is_full: event.is_full
                }
            });
        } catch (error) {
            if (error instanceof Error && error.message === "Event not found") {
                res.status(404).json({ success: false, message: error.message });
                return;
            }
            if (error instanceof Error && (error.message === "No registrations to remove" || error.message === "Not registered")) {
                res.status(409).json({ success: false, message: error.message });
                return;
            }
            res.status(500).json({
                success: false,
                message: "Unregistration failed",
            });
        }
    }
}
