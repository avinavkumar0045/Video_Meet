import crypto from "node:crypto";

const ROOM_IDLE_MS = 30 * 60 * 1000;
const MAX_ROOMS = 1000;
export const MAX_PARTICIPANTS = 16;
export const MAX_CHAT_MESSAGES = 100;
export const CHAT_RETENTION_MS = 60 * 60 * 1000;

export function validMeetingCode(code) {
    return typeof code === "string" && /^[A-Za-z0-9_-]{22}$/.test(code);
}

export class RoomRegistry {
    constructor() {
        this.rooms = new Map();
    }

    prune() {
        const now = Date.now();
        for (const [code, room] of this.rooms) {
            if (room.participants.size === 0 && now - room.emptySince >= ROOM_IDLE_MS) {
                this.rooms.delete(code);
            }
        }
    }

    create(hostId) {
        this.prune();
        if (this.rooms.size >= MAX_ROOMS) return null;
        let code;
        do {
            code = crypto.randomBytes(16).toString("base64url");
        } while (this.rooms.has(code));
        const room = { code, hostId, participants: new Map(), messages: [], recordedUsers: new Set(), emptySince: Date.now() };
        this.rooms.set(code, room);
        return room;
    }

    get(code) {
        if (!validMeetingCode(code)) return undefined;
        this.prune();
        return this.rooms.get(code);
    }

    leave(room, socketId) {
        room.participants.delete(socketId);
        if (room.participants.size === 0) {
            room.messages = [];
            room.emptySince = Date.now();
        }
    }

    recentMessages(room) {
        const oldest = Date.now() - CHAT_RETENTION_MS;
        room.messages = room.messages.filter(message => message.createdAt >= oldest).slice(-MAX_CHAT_MESSAGES);
        return room.messages;
    }

    addMessage(room, message) {
        room.messages.push({ ...message, createdAt: Date.now() });
        this.recentMessages(room);
    }
}

export const meetingRooms = new RoomRegistry();
