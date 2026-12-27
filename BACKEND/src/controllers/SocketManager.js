import { Server } from "socket.io";
import { Meeting } from "../models/meeting.model.js";
import { meetingRooms, MAX_PARTICIPANTS } from "./roomRegistry.js";
import { allowedOrigins, createRateLimiter, originIsAllowed } from "../security/requestPolicy.js";
import { findSession, readSessionToken, sessionEvents } from "../security/session.js";

const roomChannel = code => `meeting:${code}`;
const respond = (ack, result) => {
    if (typeof ack === "function") ack(result);
};
const reject = (ack, message) => respond(ack, { ok: false, message });

function validSignal(message) {
    if (typeof message !== "string" || Buffer.byteLength(message) > 64 * 1024) return false;
    try {
        const signal = JSON.parse(message);
        if (!signal || typeof signal !== "object" || Array.isArray(signal)) return false;
        if (Object.keys(signal).length !== 1) return false;
        if (signal.sdp) {
            return ["offer", "answer"].includes(signal.sdp.type)
                && typeof signal.sdp.sdp === "string";
        }
        if (signal.ice) {
            return typeof signal.ice.candidate === "string"
                && (signal.ice.sdpMid == null || typeof signal.ice.sdpMid === "string")
                && (signal.ice.sdpMLineIndex == null || Number.isInteger(signal.ice.sdpMLineIndex));
        }
        return false;
    } catch {
        return false;
    }
}

export function connectToSocket(server, {
    rooms = meetingRooms,
    resolveSession = findSession,
    recordHistory = (session, code) => Meeting.create({ user_id: session.username, meetingCode: code }),
} = {}) {
    const origins = allowedOrigins();
    const allowConnection = createRateLimiter(60, 60_000);
    const io = new Server(server, {
        cors: { origin: [...origins], methods: ["GET", "POST"], credentials: true },
        maxHttpBufferSize: 128 * 1024,
        allowRequest: (req, callback) => {
            const allowed = originIsAllowed(req.headers.origin, origins)
                && allowConnection(req.socket.remoteAddress || "unknown");
            callback(null, allowed);
        },
    });

    io.use(async (socket, next) => {
        try {
            const token = readSessionToken(socket.request.headers.cookie);
            if (token !== undefined) {
                const session = await resolveSession(token);
                if (!session) return next(new Error("Session expired. Please sign in again."));
                socket.data.session = session;
                socket.data.token = token;
            }
            next();
        } catch {
            next(new Error("Unable to verify session."));
        }
    });

    const disconnectRevoked = tokenHash => {
        for (const socket of io.sockets.sockets.values()) {
            if (socket.data.session?.tokenHash === tokenHash) socket.disconnect(true);
        }
    };
    sessionEvents.on("revoked", disconnectRevoked);
    server.once("close", () => sessionEvents.off("revoked", disconnectRevoked));

    io.on("connection", socket => {
        const allowJoin = createRateLimiter(5, 60_000);
        const allowSignal = createRateLimiter(200, 10_000);
        const allowChat = createRateLimiter(30, 10_000);
        const allowCamera = createRateLimiter(30, 10_000);
        let expiryTimer;
        if (socket.data.session) {
            expiryTimer = setTimeout(() => socket.disconnect(true),
                Math.max(0, new Date(socket.data.session.expiresAt).getTime() - Date.now()));
            expiryTimer.unref();
        }

        socket.on("join-call", async (code, name, initialVideoState, ack) => {
            if (!allowJoin(socket.id)) return reject(ack, "Too many join attempts.");
            if (socket.data.room || socket.data.joining) return reject(ack, "Already joining or in a meeting.");
            if (typeof initialVideoState !== "boolean") return reject(ack, "Invalid camera state.");
            socket.data.joining = true;
            try {
                if (socket.data.session) {
                    socket.data.session = await resolveSession(socket.data.token);
                    if (!socket.data.session) {
                        reject(ack, "Session expired. Please sign in again.");
                        return socket.disconnect(true);
                    }
                }
                const room = rooms.get(code);
                if (!room) return reject(ack, "Meeting code is invalid or expired.");
                if (room.participants.size >= MAX_PARTICIPANTS) return reject(ack, "Meeting is full.");

                const session = socket.data.session;
                if (!session && (typeof name !== "string" || !name.trim() || name.length > 80)) {
                    return reject(ack, "Enter a valid guest name.");
                }
                const displayName = session ? `${session.name} (@${session.username})` : `Guest: ${name.trim()}`;
                const role = session?.id === room.hostId ? "host" : session ? "member" : "guest";

                if (!socket.connected) return;
                socket.data.room = room;
                room.participants.set(socket.id, { displayName, isVideoOn: initialVideoState, role });
                await socket.join(roomChannel(code));
                if (!socket.connected) return;

                respond(ack, { ok: true, displayName, role });
                if (session && !room.recordedUsers.has(session.id)) {
                    room.recordedUsers.add(session.id);
                    Promise.resolve().then(() => recordHistory(session, code)).catch(() => {
                        room.recordedUsers.delete(session.id);
                        console.error("Could not record meeting activity.");
                    });
                }
                const participants = [...room.participants.entries()];
                const users = Object.fromEntries(participants.map(([id, member]) => [id, member.displayName]));
                const cameraStates = Object.fromEntries(participants.map(([id, member]) => [id, member.isVideoOn]));
                io.to(roomChannel(code)).emit("user-joined", socket.id, [...room.participants.keys()], users, cameraStates);
                for (const message of rooms.recentMessages(room)) {
                    socket.emit("chat-message", message.data, message.sender, message.socketId);
                }
            } catch {
                const room = socket.data.room;
                if (room) {
                    rooms.leave(room, socket.id);
                    socket.leave(roomChannel(room.code));
                    delete socket.data.room;
                }
                reject(ack, "Could not join meeting. Try again.");
            } finally {
                socket.data.joining = false;
            }
        });

        socket.on("camera-toggle", (isVideoOn, ack) => {
            const room = socket.data.room;
            if (!room || typeof isVideoOn !== "boolean" || !allowCamera(socket.id)) {
                return reject(ack, "Invalid camera update.");
            }
            room.participants.get(socket.id).isVideoOn = isVideoOn;
            io.to(roomChannel(room.code)).emit("update-camera-state", socket.id, isVideoOn);
            respond(ack, { ok: true });
        });

        socket.on("signal", (toId, message, ack) => {
            const room = socket.data.room;
            if (!room || typeof toId !== "string" || toId === socket.id
                || !room.participants.has(toId) || !allowSignal(socket.id) || !validSignal(message)) {
                return reject(ack, "Invalid or unauthorized signal.");
            }
            io.to(toId).emit("signal", socket.id, message);
            respond(ack, { ok: true });
        });

        socket.on("chat-message", (data, ack) => {
            const room = socket.data.room;
            if (!room || typeof data !== "string" || !data.trim()
                || data.length > 2000 || !allowChat(socket.id)) {
                return reject(ack, "Invalid message or rate limit exceeded.");
            }
            const sender = room.participants.get(socket.id).displayName;
            const message = { sender, data: data.trim(), socketId: socket.id };
            rooms.addMessage(room, message);
            io.to(roomChannel(room.code)).emit("chat-message", message.data, sender, socket.id);
            respond(ack, { ok: true });
        });

        socket.on("disconnecting", () => {
            clearTimeout(expiryTimer);
            const room = socket.data.room;
            if (!room) return;
            rooms.leave(room, socket.id);
            socket.to(roomChannel(room.code)).emit("user-left", socket.id);
            delete socket.data.room;
        });
    });

    return io;
}
