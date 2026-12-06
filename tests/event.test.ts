import { jest, afterEach, describe, it, expect } from '@jest/globals';
import type { CreateEventInput } from '../src/modules/events/event.types.js';

// ------------------------------------------------------------------
// MOCK EVENT MODEL (in-memory)
// ------------------------------------------------------------------
jest.unstable_mockModule('../src/modules/events/event.model.js', () => {
  let store = new Map<string, any>();
  let counter = 0;

  class Event {
    _id: string;
    static collection = { name: "events" };

    constructor(data: any) {
      this._id = `${++counter}`;
      Object.assign(this, data);
    }

    async save() {
      store.set(this._id, this);
      return this;
    }

    toObject() {
      return { ...this };
    }

    static async findById(id: string) {
      return store.get(id) ?? null;
    }

    static async findByIdAndUpdate(id: string, update: any) {
      const existing = store.get(id);
      if (!existing) return null;
      Object.assign(existing, update.$set ?? update);
      for (const field of Object.keys(update.$unset ?? {})) delete existing[field];
      store.set(id, existing);
      return existing;
    }

    static async findByIdAndDelete(id: string) {
      const existing = store.get(id);
      if (!existing) return null;
      store.delete(id);
      return existing;
    }

    static find() {
      const results = Array.from(store.values());
      const chain = {
        sort: () => chain,
        skip: () => chain,
        limit: () => Promise.resolve(results),
      };
      return chain;
    }

    static async countDocuments() {
      return store.size;
    }

    static __clear() {
      store.clear();
      counter = 0;
    }
  }

  return { Event };
});

// ------------------------------------------------------------------
// DYNAMIC IMPORTS
// ------------------------------------------------------------------
const { Event } = await import('../src/modules/events/event.model.js');
const { EventRegistration } = await import('../src/modules/events/event.registration.model.js');
// Note: We don't strictly need to dynamic import types, but it keeps things consistent
const { EventController } = await import('../src/modules/events/event.controller.js');

describe('GET /api/events/my-events', () => {
    it('returns only the authenticated user registrations', async () => {
        const registrations = [{ event_id: 'event-1', user_id: 'firebase-uid' }];
        const aggregate = jest.spyOn(EventRegistration, 'aggregate').mockResolvedValue(registrations);
        const req: any = { userId: 'firebase-uid' };
        const res: any = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
        };

        await EventController.getMyEvents(req, res);

        expect(aggregate).toHaveBeenCalledWith(expect.arrayContaining([
            { $match: { user_id: 'firebase-uid' } },
            { $unwind: "$event" },
        ]));
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json).toHaveBeenCalledWith({ success: true, data: registrations });
        aggregate.mockRestore();
    });
});

afterEach(() => {
  (Event as any).__clear?.();
});

describe('POST /api/events', () => {
    it('should create a new event', async () => {
        const newEvent: CreateEventInput = {
            "title": "test event",
            "description": "test description",
            "type": "special",
            "date": "እሁድ",
            "time": "ከ 3 ሰዓት ጀምሮ",
            "location": "test location",
            "cover_image": "test cover image url",
            "allows_registration": true
        }

        const req: any = { body: newEvent };
        const res: any = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
        };

        await EventController.createEvent(req, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
        const responseBody = res.json.mock.calls[0][0];
        expect(responseBody.data.title).toBe(newEvent.title);
        expect(responseBody.data.description).toBe(newEvent.description);
        expect(responseBody.data.date).toBe(newEvent.date);
        expect(responseBody.data.time).toBe(newEvent.time);
        expect(responseBody.data.date_time).toBeUndefined();
        expect(responseBody.data.location).toBe(newEvent.location);
        expect(responseBody.data.allows_registration).toBe(newEvent.allows_registration);

        // Database Validation
        const event_id = responseBody.data._id;
        const event = await Event.findById(event_id);

        expect(event).not.toBeNull();
        expect(event?.title).toBe(newEvent.title);
        expect(event?.type).toBe("special");
        expect(event?.description).toBe(newEvent.description);
        expect(event?.date).toBe(newEvent.date);
        expect(event?.time).toBe(newEvent.time);
        expect((event as any)?.date_time).toBeUndefined();
        expect(event?.location).toBe(newEvent.location);
        expect(event?.cover_image).toBe(newEvent.cover_image);
        expect(event?.allows_registration).toBe(newEvent.allows_registration);
    });

    it('should return 400 for invalid input', async () => {
        const newEvent: Partial<CreateEventInput> = {
            "description": "test description",
            "date": "Sunday",
            "time": "From 3:00",
            "location": "test location",
            "allows_registration": true,
            "cover_image": "test cover image"
        }

        const req: any = { body: newEvent };
        const res: any = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
        };

        await EventController.createEvent(req, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

    it('should create with missing optional fields', async () => {
        const newEvent: Partial<CreateEventInput> = {
            "title": "test event",
            "description": "test description",
            "date": "Sunday",
            "time": "From 3:00",
            "location": "test location",
            "allows_registration": true
        }

        const req: any = { body: newEvent };
        const res: any = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn().mockReturnThis(),
        };

        await EventController.createEvent(req, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    })
})

describe('event type updates', () => {
    const response = () => ({
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
    });

    it('shows a legacy event as regular and persists a type change', async () => {
        const event = await new Event({
            title: "Sunday service",
            description: "Join us for worship",
            date_time: "2026-12-20T07:00:00Z",
            location: "Main hall",
        }).save();
        jest.spyOn(EventRegistration, 'countDocuments').mockResolvedValue(0);
        const req: any = { params: { id: event._id } };
        const read = response();

        await EventController.getEventById(req, read as any);
        expect(read.json).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ type: 'regular' }),
        }));

        const updated = response();
        await EventController.updateEvent({ ...req, body: { type: 'special' } }, updated as any);
        expect(updated.status).toHaveBeenCalledWith(200);
        expect((await Event.findById(event._id))?.type).toBe('special');
    });

    it('rejects a type outside the dropdown choices', async () => {
        const req: any = { params: { id: "1" }, body: { type: 'upcoming' } };
        const res = response();

        await EventController.updateEvent(req, res as any);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({
            success: false,
            message: "Choose Regular or Special.",
        });
    });
});

describe('separate text schedules', () => {
    const response = () => ({
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
    });

    it('accepts an old timestamp request and stores only the split strings', async () => {
        const res = response();
        await EventController.createEvent({
            body: {
                title: 'Sunday service', description: 'Join us', location: 'Main hall',
                date_time: '2026-12-02T17:09:00Z',
            },
        } as any, res as any);
        expect(res.status).toHaveBeenCalledWith(201);
        const stored = res.json.mock.calls[0][0].data;
        expect(stored).toMatchObject({ date: '2026-12-02', time: '20:09' });
        expect(stored.date_time).toBeUndefined();
    });

    it('replaces a legacy schedule when the admin enters day and time text', async () => {
        const event = await new Event({
            title: 'Worship', description: 'Join us', location: 'Main hall',
            date_time: '2026-12-02T17:09:00Z',
        } as any).save();
        jest.spyOn(EventRegistration, 'countDocuments').mockResolvedValue(0);
        const res = response();
        await EventController.updateEvent({
            params: { id: event._id },
            body: { date: 'እሁድ', time: 'ከ 3 ሰዓት ጀምሮ' },
        } as any, res as any);
        expect(res.status).toHaveBeenCalledWith(200);
        expect(await Event.findById(event._id)).toMatchObject({
            date: 'እሁድ', time: 'ከ 3 ሰዓት ጀምሮ',
        });
        expect((await Event.findById(event._id) as any)?.date_time).toBeUndefined();
    });
});
