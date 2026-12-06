import mongoose, { Schema } from "mongoose";
import { eventTypes, type IEventDocument } from "./event.types.js";

const eventSchema = new Schema<IEventDocument>({
    title: { type: String, required: true },
    description: { type: String, required: true },
    type: { type: String, enum: eventTypes, default: "regular", required: true },
    date: { type: String, required: true, trim: true, maxlength: 120 },
    time: { type: String, required: true, trim: true, maxlength: 120 },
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
eventSchema.index({ type: 1, createdAt: -1 });
eventSchema.index({ title: "text" }); // Text index for title search

export const Event = mongoose.model<IEventDocument>("Event", eventSchema);
