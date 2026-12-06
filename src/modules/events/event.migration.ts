import { Event } from "./event.model.js";
import { eventSchedule, type EventScheduleSource } from "./event.schedule.js";

/**
 * Convert old schedules before serving requests. The comparison in the update
 * protects an event edited by another server while this process starts.
 */
export async function migrateEventSchedules(): Promise<number> {
    const records = Event.collection.find<EventScheduleSource & Record<string, unknown>>({
        $or: [
            { date: { $not: { $type: "string" } } },
            { time: { $not: { $type: "string" } } },
            { date_time: { $exists: true } },
            { date_label: { $exists: true } },
            { time_label: { $exists: true } },
        ],
    });
    let changed = 0;
    for await (const record of records) {
        const schedule = eventSchedule(record);
        if (!schedule.date || !schedule.time) continue;
        const expected: Record<string, unknown> = { _id: record._id };
        for (const field of ["date", "time", "date_time", "date_label", "time_label"]) {
            expected[field] = Object.prototype.hasOwnProperty.call(record, field)
                ? record[field] : { $exists: false };
        }
        const result = await Event.collection.updateOne(expected, {
            $set: schedule,
            $unset: { date_time: "", date_label: "", time_label: "" },
        });
        changed += result.modifiedCount;
    }
    return changed;
}
