import mongoose, { Schema } from "mongoose";
import { eventTypes, type IEventDocument } from "./event.types.js";

const eventSchema = new Schema<IEventDocument>({
    title: { type: String, required: true },
    description: { type: String, required: true },
    type: { type: String, enum: eventTypes, default: "regular", required: true },
    date_time: { type: Date, required: false, default: null },
    date_label: { type: String, trim: true, maxlength: 120 },
    time_label: { type: String, trim: true, maxlength: 120 },
    location: { type: String, required: true },
    cover_image: { type: String, required: false },
    registration_count: { type: Number, default: 0 },
    registrationRevision: { type: Number, select: false },
    capacity: { type: Number, min: 1, default: null },
    is_full: { type: Boolean, default: false },
    allows_registration: { type: Boolean, default: true },
}, {
    timestamps: true,
});

// Indexes for performance
eventSchema.index({ date_time: 1 });
eventSchema.index({ title: "text" }); // Text index for title search

export const Event = mongoose.model<IEventDocument>("Event", eventSchema);
