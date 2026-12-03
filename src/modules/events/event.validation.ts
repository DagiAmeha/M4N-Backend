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
        const hasTimestamp = typeof data.date_time === "string" && !isNaN(Date.parse(data.date_time));
        const hasTextSchedule = typeof data.date_label === "string" && !!data.date_label.trim() &&
            typeof data.time_label === "string" && !!data.time_label.trim();
        if (data.date_time != null && !hasTimestamp) {
            return "Enter a valid date and time.";
        }
        if (!hasTimestamp && !hasTextSchedule) {
            return "Enter a day or date and a time.";
        }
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
        if (data.date_time != null && (typeof data.date_time !== "string" || isNaN(Date.parse(data.date_time)))) {
            return "Enter a valid date and time.";
        }
        for (const field of ["date_label", "time_label"] as const) {
            if (data[field] !== undefined && (typeof data[field] !== "string" ||
                !data[field].trim() || data[field].trim().length > 120)) {
                return field === "date_label"
                    ? "Enter a day or date (up to 120 characters)."
                    : "Enter a time (up to 120 characters).";
            }
        }
        if ((data.date_label !== undefined) !== (data.time_label !== undefined)) {
            return "Enter both the day or date and time.";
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
