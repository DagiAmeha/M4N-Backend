import { Event } from "./event.model.js";
import { EventRegistration } from "./event.registration.model.js";
import { eventSchedule } from "./event.schedule.js";
import { lockUserAccount } from "../users/user-lock.js";
import {
    IEventDocument,
    CreateEventInput,
    UpdateEventInput,
} from "./event.types.js";

export class EventService {
    static async getMyEvents(userId: string) {
        return EventRegistration.aggregate([
            { $match: { user_id: userId } },
            { $sort: { createdAt: -1 } },
            { $lookup: { from: Event.collection.name, localField: "event_id", foreignField: "_id", as: "event" } },
            { $unwind: "$event" },
            { $project: { user_id: 1, event_id: 1, createdAt: 1, updatedAt: 1, "event.title": 1, "event.date": 1, "event.time": 1 } },
        ]);
    }

    private static toResponse(event: IEventDocument, count: number) {
        const raw = event.toObject();
        const { date_time, date_label, time_label, ...fields } = raw;
        const schedule = eventSchedule(raw);
        return {
            ...fields,
            ...schedule,
            // Read aliases support apps released before the string fields.
            date_label: schedule.date,
            time_label: schedule.time,
            type: event.type ?? "regular",
            registration_count: count,
            manually_full: event.is_full,
            is_full: event.is_full || (event.capacity != null && count >= event.capacity),
        };
    }

    static async eventWithRegistrationCount(event: IEventDocument) {
        const count = await EventRegistration.countDocuments({ event_id: event._id });
        return EventService.toResponse(event, count);
    }

    /**
     * Create a new event
     */
    static async createEvent(input: CreateEventInput): Promise<IEventDocument> {
        const event = new Event(input);
        return event.save();
    }

    /**
     * Get all events (with pagination and filtering)
     */
    static async getAllEvents(options: {
        page?: number;
        limit?: number;
        upcoming?: boolean;
    } = {}) {
        const { page = 1, limit = 10 } = options;
        const skip = (page - 1) * limit;

        const query: any = {};

        const [events, total] = await Promise.all([
            Event.find(query)
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit),
            Event.countDocuments(query),
        ]);

        if (events.length === 0) return { events: [], total };
        const counts = await EventRegistration.aggregate<{ _id: unknown; count: number }>([
            { $match: { event_id: { $in: events.map((event) => event._id) } } },
            { $group: { _id: "$event_id", count: { $sum: 1 } } },
        ]);
        const byId = new Map(counts.map(({ _id, count }) => [String(_id), count]));
        return { events: events.map((event) => EventService.toResponse(event, byId.get(String(event._id)) ?? 0)), total };
    }

    /**
     * Get a single event by ID
     */
    static async getEventById(id: string): Promise<IEventDocument | null> {
        return Event.findById(id);
    }

    /**
     * Update an event
     */
    static async updateEvent(
        id: string,
        input: UpdateEventInput,
    ): Promise<IEventDocument | null> {
        const update = {
            $set: input,
            ...(input.date !== undefined && input.time !== undefined && {
                $unset: { date_time: "", date_label: "", time_label: "" },
            }),
        };
        return Event.findByIdAndUpdate(id, update, {
            new: true,
            runValidators: true,
            strict: false,
        });
    }

    static async deleteEvent(id: string): Promise<boolean> {
        return Event.db.transaction(async (session) => {
            const event = await Event.findByIdAndDelete(id, { session });
            if (!event) return false;
            await EventRegistration.deleteMany({ event_id: event._id }, { session });
            return true;
        });
    }

    static async registerForEvent(eventId: string, userId: string) {
        return Event.db.transaction(async (session) => {
            await lockUserAccount(userId, session);
            const event = await Event.findByIdAndUpdate(eventId, { $inc: { registrationRevision: 1 } }, { session });
            if (!event) throw new Error("Event not found");

            const filter = { event_id: eventId, user_id: userId };
            if (await EventRegistration.exists(filter).session(session)) {
                throw new Error("Already registered");
            }
            if (!event.allows_registration) {
                throw new Error("Registration is not allowed");
            }
            const registrationCount = await EventRegistration.countDocuments({ event_id: eventId }).session(session);
            if (event.is_full || (event.capacity != null && registrationCount >= event.capacity)) {
                throw new Error("Event is already full");
            }

            await EventRegistration.create([filter], { session });
            const count = registrationCount + 1;
            await Event.updateOne({ _id: eventId }, { registration_count: count }, { session });
            return EventService.toResponse(event, count);
        });
    }

    static async unregisterFromEvent(eventId: string, userId: string) {
        return Event.db.transaction(async (session) => {
            const event = await Event.findByIdAndUpdate(eventId, { $inc: { registrationRevision: 1 } }, { session });
            if (!event) throw new Error("Event not found");
            const removed = await EventRegistration.deleteOne({ event_id: eventId, user_id: userId }, { session });
            if (!removed.deletedCount) throw new Error("Not registered");
            const count = await EventRegistration.countDocuments({ event_id: eventId }).session(session);
            await Event.updateOne({ _id: eventId }, { registration_count: count }, { session });
            return EventService.toResponse(event, count);
        });
    }
}
