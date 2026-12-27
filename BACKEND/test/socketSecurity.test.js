import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { once } from "node:events";
import { test } from "node:test";
import { connectToSocket } from "../src/controllers/SocketManager.js";
import { RoomRegistry } from "../src/controllers/roomRegistry.js";
import { SESSION_COOKIE, sessionEvents } from "../src/security/session.js";

const requireFrontend = createRequire(new URL("../../FRONTEND/package.json", import.meta.url));
const { io: connectClient } = requireFrontend("socket.io-client");

test("socket admission, identity, room isolation, validation and session revocation", async t => {
    const rooms = new RoomRegistry();
    const roomA = rooms.create("host-1");
    const roomB = rooms.create("host-2");
    const hostToken = "a".repeat(64);
    const hostSession = {
        id: "host-1", name: "Verified Host", username: "host",
        tokenHash: "host-token-hash", expiresAt: new Date(Date.now() + 60_000),
    };
    const history = [];
    process.env.CLIENT_URL = "http://localhost:5173";
    const server = createServer();
    const io = connectToSocket(server, {
        rooms,
        resolveSession: async token => token === hostToken ? hostSession : null,
        recordHistory: async (session, code) => history.push({ user: session.id, code }),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const clients = [];
    t.after(async () => {
        for (const client of clients) client.disconnect();
        await new Promise(resolve => io.close(resolve));
    });

    const endpoint = `http://127.0.0.1:${server.address().port}`;
    const open = async (cookie, origin = "http://localhost:5173") => {
        const client = connectClient(endpoint, {
            autoConnect: false, forceNew: true, reconnection: false, transports: ["websocket"],
            extraHeaders: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
        });
        clients.push(client);
        const connected = new Promise((resolve, reject) => {
            client.once("connect", resolve);
            client.once("connect_error", reject);
        });
        client.connect();
        await connected;
        return client;
    };
    const send = (client, event, ...args) => client.timeout(3000).emitWithAck(event, ...args);

    await assert.rejects(open(undefined, "https://untrusted.example"));
    await assert.rejects(open(SESSION_COOKIE + "=" + "b".repeat(64)), /Session expired/);

    let host = await open(SESSION_COOKIE + "=" + hostToken);
    const guest = await open();
    const outsider = await open();
    const unjoined = await open();

    assert.equal((await send(unjoined, "join-call", "nonexistent", "Fake", true)).ok, false);
    assert.equal((await send(unjoined, "chat-message", "not admitted")).ok, false);
    const hostJoin = await send(host, "join-call", roomA.code, "Impersonated", true);
    assert.deepEqual(hostJoin, { ok: true, displayName: "Verified Host (@host)", role: "host" });
    const guestJoin = await send(guest, "join-call", roomA.code, "Verified Host", false);
    assert.equal(guestJoin.displayName, "Guest: Verified Host");
    assert.equal(guestJoin.role, "guest");
    assert.equal((await send(outsider, "join-call", roomB.code, "Other", true)).ok, true);
    assert.equal((await send(guest, "join-call", roomB.code, "Other", true)).ok, false);
    assert.deepEqual(history, [{ user: "host-1", code: roomA.code }]);

    const signal = JSON.stringify({ sdp: { type: "offer", sdp: "v=0" } });
    assert.equal((await send(guest, "signal", outsider.id, signal)).ok, false);
    assert.equal((await send(guest, "signal", host.id, "{")).ok, false);
    const forwarded = once(host, "signal");
    assert.equal((await send(guest, "signal", host.id, signal)).ok, true);
    assert.deepEqual(await forwarded, [guest.id, signal]);

    let outsiderMessages = 0;
    outsider.on("chat-message", () => outsiderMessages++);
    const message = once(host, "chat-message");
    // A legacy client can supply a forged sender string, but the server derives identity from membership.
    guest.emit("chat-message", "[AI Sign]: HELLO", "Verified Host (@host)");
    assert.deepEqual(await message, ["[AI Sign]: HELLO", "Guest: Verified Host", guest.id]);
    assert.equal(outsiderMessages, 0);
    assert.equal((await send(guest, "chat-message", { invalid: true })).ok, false);
    assert.equal((await send(guest, "chat-message", "x".repeat(2001))).ok, false);

    const camera = once(host, "update-camera-state");
    assert.equal((await send(guest, "camera-toggle", true)).ok, true);
    assert.deepEqual(await camera, [guest.id, true]);
    assert.equal((await send(guest, "camera-toggle", "true")).ok, false);

    const previousHostId = host.id;
    const hostLeft = once(guest, "user-left");
    host.disconnect();
    await hostLeft;
    assert.equal(roomA.participants.has(previousHostId), false);
    host = await open(SESSION_COOKIE + "=" + hostToken);
    assert.equal((await send(host, "join-call", roomA.code, "Host", true)).role, "host");
    assert.deepEqual(history, [{ user: "host-1", code: roomA.code }]);

    const hostId = host.id;
    const disconnected = once(host, "disconnect");
    const left = once(guest, "user-left");
    sessionEvents.emit("revoked", hostSession.tokenHash);
    await disconnected;
    await left;
    assert.equal(roomA.participants.has(hostId), false);
    guest.disconnect();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(roomA.participants.size, 0);
    assert.equal(roomA.messages.length, 0);
});
