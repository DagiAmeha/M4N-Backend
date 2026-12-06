import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Event } from '../src/modules/events/event.model.js';
import { eventSchedule } from '../src/modules/events/event.schedule.js';
import { EventValidator } from '../src/modules/events/event.validation.js';
import { migrateEventSchedules } from '../src/modules/events/event.migration.js';

afterEach(() => jest.restoreAllMocks());

describe('event schedule storage', () => {
    it('keeps date and time as independent strings in the Mongo schema', () => {
        const event = new Event({
            title: 'Sunday service',
            description: 'Join us',
            location: 'Main hall',
            date: 'እሁድ',
            time: 'ከ 3 ሰዓት ጀምሮ',
        });
        expect(event.validateSync()).toBeUndefined();
        expect(Event.schema.path('date').instance).toBe('String');
        expect(Event.schema.path('time').instance).toBe('String');
        expect(event.toObject()).toMatchObject({
            date: 'እሁድ', time: 'ከ 3 ሰዓት ጀምሮ',
        });
        expect(event.toObject()).not.toHaveProperty('date_time');
    });

    it('splits BSON dates using the church timezone and preserves free text', () => {
        expect(eventSchedule({ date_time: new Date('2026-12-02T22:15:00Z') }))
            .toEqual({ date: '2026-12-03', time: '01:15' });
        expect(eventSchedule({
            date_time: '2026-12-02T17:09:00Z',
            date_label: 'እሁድ',
            time_label: 'ከ 3 ሰዓት ጀምሮ',
        })).toEqual({ date: 'እሁድ', time: 'ከ 3 ሰዓት ጀምሮ' });
        expect(eventSchedule({
            date: 'Every Friday', time: 'From 18:00', date_label: 'Old date',
        })).toEqual({ date: 'Every Friday', time: 'From 18:00' });
    });

    it('requires both strings on create and rejects other value types', () => {
        const input = {
            title: 'Sunday service', description: 'Join us', location: 'Main hall',
            date: 'Every Sunday', time: 'Morning',
        };
        expect(EventValidator.validateCreate(input)).toBeNull();
        expect(EventValidator.validateCreate({ ...input, date: '' })).toBeTruthy();
        expect(EventValidator.validateCreate({ ...input, time: null })).toBeTruthy();
        expect(EventValidator.validateUpdate({ date: new Date() })).toBeTruthy();
    });

    it('converts existing stored schedules without overwriting event metadata', async () => {
        const original = {
            _id: 'legacy-event',
            title: 'Sunday service',
            date_time: new Date('2026-12-02T17:09:00Z'),
            createdAt: new Date('2026-12-01T00:00:00Z'),
        };
        jest.spyOn(Event.collection, 'find').mockReturnValue({
            async *[Symbol.asyncIterator]() { yield original; },
        } as any);
        const update = jest.spyOn(Event.collection, 'updateOne')
            .mockResolvedValue({ modifiedCount: 1 } as any);
        await expect(migrateEventSchedules()).resolves.toBe(1);
        expect(update).toHaveBeenCalledWith(
            expect.objectContaining({
                _id: original._id,
                date_time: original.date_time,
                date: { $exists: false },
                time: { $exists: false },
            }),
            {
                $set: { date: '2026-12-02', time: '20:09' },
                $unset: { date_time: '', date_label: '', time_label: '' },
            },
        );
    });
});
