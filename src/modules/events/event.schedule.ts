export interface EventScheduleSource {
    date?: unknown;
    time?: unknown;
    date_label?: unknown;
    time_label?: unknown;
    date_time?: unknown;
}

const text = (value: unknown): string =>
    typeof value === "string" ? value.trim() : "";

// Legacy timestamps represent the church's local service time in Addis Ababa.
export function legacyEventSchedule(value: unknown): { date: string; time: string } {
    if (!(value instanceof Date) && typeof value !== "string") return { date: "", time: "" };
    const timestamp = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(timestamp.getTime())) return { date: "", time: "" };
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Addis_Ababa",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(timestamp);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
        parts.find((value) => value.type === type)?.value ?? "";
    return {
        date: `${part("year")}-${part("month")}-${part("day")}`,
        time: `${part("hour")}:${part("minute")}`,
    };
}

export function eventSchedule(source: EventScheduleSource): { date: string; time: string } {
    const legacy = legacyEventSchedule(source.date_time);
    return {
        date: text(source.date) || text(source.date_label) || legacy.date,
        time: text(source.time) || text(source.time_label) || legacy.time,
    };
}
