import { eventTypes } from "./event.types.js";

export class EventValidator {
    static validateCreate(data: any): string | null {
        if (!data || typeof data !== "object") {
            return "Request body is required";
        }
        if (!data.title || typeof data.title !== "string" || data.title.length < 3) {
            return "Title must be at least 3 characters long";
        }
        if (!data.description || typeof data.description !== "string") {
            return "Description is required";
        }
        if (typeof data.date !== "string" || !data.date.trim()) return "Enter a day.";
        if (typeof data.time !== "string" || !data.time.trim()) return "Enter a time.";
        if (!data.location || typeof data.location !== "string") {
            return "Location is required";
        }
        if (data.cover_image !== undefined && typeof data.cover_image !== "string") {
            return "cover_image must be a string";
        }
        if (data.allows_registration !== undefined && typeof data.allows_registration !== "boolean") {
            return "allows_registration must be a boolean";
        }
        return this.validateUpdate(data);
    }

    static validateUpdate(data: any): string | null {
        if (!data || typeof data !== "object") {
            return "Request body is required";
        }
        if (data.title !== undefined && (typeof data.title !== "string" || data.title.length < 3)) {
            return "Title must be at least 3 characters long";
        }
        if (data.type !== undefined && !eventTypes.includes(data.type)) {
            return "Choose Regular or Special.";
        }
        for (const field of ["date", "time"] as const) {
            if (data[field] !== undefined && (typeof data[field] !== "string" ||
                !data[field].trim() || data[field].trim().length > 120)) {
                return field === "date"
                    ? "Enter a day (up to 120 characters)."
                    : "Enter a time (up to 120 characters).";
            }
        }
        if (data.description !== undefined && (typeof data.description !== "string" || !data.description.trim())) {
            return "Description is required";
        }
        if (data.location !== undefined && (typeof data.location !== "string" || !data.location.trim())) {
            return "Location is required";
        }
        if (data.cover_image !== undefined && typeof data.cover_image !== "string") {
            return "cover_image must be a string";
        }
        if (data.allows_registration !== undefined && typeof data.allows_registration !== "boolean") {
            return "allows_registration must be a boolean";
        }
        if (data.is_full !== undefined && typeof data.is_full !== "boolean") {
            return "is_full must be a boolean";
        }
        if (data.capacity != null && (!Number.isSafeInteger(data.capacity) || data.capacity < 1)) {
            return "Capacity must be a positive whole number or null";
        }
        return null;
    }
}
