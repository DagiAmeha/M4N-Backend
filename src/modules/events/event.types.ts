import { Document, Types } from "mongoose";

export const eventTypes = ["regular", "special"] as const;
export type EventType = (typeof eventTypes)[number];

export interface IEvent {
	title: string;
	description: string;
	type: EventType;
	date: string;
	time: string;
	location: string;
	cover_image?: string;
	registration_count: number;
	registrationRevision?: number;
	capacity?: number | null;
	is_full: boolean;
	allows_registration: boolean;
	createdAt: Date;
	updatedAt: Date;
}

export interface IEventDocument extends IEvent, Document {}

export interface IEventRegistration {
	event_id: Types.ObjectId | string;
	user_id: string;
	createdAt: Date;
	updatedAt: Date;
}

export interface IEventRegistrationDocument extends IEventRegistration, Document {}

export interface CreateEventInput {
	title: string;
	description: string;
	type?: EventType;
	date: string;
	time: string;
	location: string;
	cover_image?: string;
	allows_registration?: boolean;
	capacity?: number | null;
	is_full?: boolean;
}

export interface UpdateEventInput {
	title?: string;
	description?: string;
	type?: EventType;
	date?: string;
	time?: string;
	location?: string;
	cover_image?: string;
	allows_registration?: boolean;
	is_full?: boolean;
	capacity?: number | null;
}
