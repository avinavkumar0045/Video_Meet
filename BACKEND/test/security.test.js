import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import bcrypt from "bcrypt";
import { createApplication } from "../src/app.js";
import { User } from "../src/models/user.model.js";
import { Meeting } from "../src/models/meeting.model.js";
import { createRateLimiter } from "../src/security/requestPolicy.js";
import { hashSessionToken } from "../src/security/session.js";
import { RoomRegistry, MAX_CHAT_MESSAGES } from "../src/controllers/roomRegistry.js";

const origin = "http://localhost:5173";

function query(value) {
    return {
        select() { return this; },
        sort() { return this; },
        limit() { return this; },
        lean() { return Promise.resolve(value); },
        then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    };
}

test("HTTP sessions, authorization, origin policy and meeting creation", async t => {
    process.env.CLIENT_URL = origin;
    const account = {
        _id: "account-1",
        username: "testuser",
        name: "Test User",
        password: await bcrypt.hash("correct-password", 10),
    };
    const history = [{ user_id: "another-user", meetingCode: "private-history" }];
    t.mock.method(User, "create", async user => {
        assert.equal(user.username, "newuser");
        assert.equal(await bcrypt.compare("new-password", user.password), true);
        return user;
    });
    t.mock.method(User, "findOne", filter => {
        if (filter.username !== undefined) return query(filter.username === account.username ? account : null);
        return query(account.sessionTokenHash === filter.sessionTokenHash
            && account.sessionExpiresAt > filter.sessionExpiresAt.$gt ? account : null);
    });
    t.mock.method(User, "findOneAndUpdate", (filter, update) => {
        if (filter._id !== account._id) return query(null);
        const previous = { ...account };
        Object.assign(account, update.$set);
        return query(previous);
    });
    t.mock.method(User, "updateOne", async (filter, update) => {
        if (filter.sessionTokenHash === account.sessionTokenHash) {
            for (const key of Object.keys(update.$unset)) delete account[key];
        }
    });
    t.mock.method(Meeting, "create", async meeting => {
        history.push(meeting);
        return meeting;
    });
    t.mock.method(Meeting, "find", filter => query(history.filter(row => row.user_id === filter.user_id)));

    const server = createServer(createApplication());
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api/v1/users`;
    const request = (route, { method = "GET", body, cookie, requestOrigin = origin } = {}) =>
        fetch(base + route, {
            method,
            headers: {
                Origin: requestOrigin,
                ...(body ? { "Content-Type": "application/json" } : {}),
                ...(cookie ? { Cookie: cookie } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
        });

    assert.equal((await request("/get_all_activity?token=forged")).status, 401);
    assert.equal((await request("/meetings", { method: "POST" })).status, 401);
    assert.equal((await request("/login", {
        method: "POST", body: { username: { $ne: "" }, password: "correct-password" },
    })).status, 400);
    assert.equal((await request("/login", {
        method: "POST", requestOrigin: "https://untrusted.example",
        body: { username: "testuser", password: "correct-password" },
    })).status, 403);

    assert.equal((await request("/register", {
        method: "POST", body: { name: "New User", username: "newuser", password: "short" },
    })).status, 400);
    assert.equal((await request("/register", {
        method: "POST", body: { name: "New User", username: "newuser", password: "new-password" },
    })).status, 201);

    const login = () => request("/login", {
        method: "POST", body: { username: "testuser", password: "correct-password" },
    });
    const response = await login();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), origin);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
    const cookieHeader = response.headers.get("set-cookie");
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=Lax/i);
    assert.match(cookieHeader, /Max-Age=86400/i);
    const cookie = cookieHeader.split(";")[0];
    assert.equal(account.sessionTokenHash, hashSessionToken(cookie.split("=")[1]));
    assert.deepEqual(await response.json(), {
        user: { id: "account-1", username: "testuser", name: "Test User" },
    });

    assert.equal((await request("/session", { cookie })).status, 200);
    assert.equal((await request("/logout", {
        method: "POST", cookie, requestOrigin: "https://untrusted.example",
    })).status, 403);
    assert.equal((await request("/session", { cookie })).status, 200);
    const created = await request("/meetings", { method: "POST", cookie });
    assert.equal(created.status, 201);
    const { meetingCode } = await created.json();
    assert.match(meetingCode, /^[A-Za-z0-9_-]{22}$/);
    assert.equal((await request("/add_to_activity", {
        method: "POST", cookie, body: { meeting_code: "invalid" },
    })).status, 404);
    assert.equal((await request("/add_to_activity", {
        method: "POST", cookie, body: { meeting_code: meetingCode, user_id: "forged" },
    })).status, 201);
    assert.deepEqual(await (await request("/get_all_activity", { cookie })).json(), [
        { user_id: "testuser", meetingCode },
    ]);

    const nextLogin = await login();
    const nextCookie = nextLogin.headers.get("set-cookie").split(";")[0];
    assert.notEqual(cookie, nextCookie);
    assert.equal((await request("/session", { cookie })).status, 401);
    assert.equal((await request("/session", { cookie: nextCookie })).status, 200);
    account.sessionExpiresAt = new Date(Date.now() - 1);
    assert.equal((await request("/session", { cookie: nextCookie })).status, 401);

    const finalLogin = await login();
    const finalCookie = finalLogin.headers.get("set-cookie").split(";")[0];
    const logout = await request("/logout", { method: "POST", cookie: finalCookie });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.get("set-cookie"), /Expires=/i);
    assert.equal((await request("/session", { cookie: finalCookie })).status, 401);
});

test("room invitations expire and chat retention is bounded", () => {
    const rooms = new RoomRegistry();
    const room = rooms.create("host");
    for (let i = 0; i < MAX_CHAT_MESSAGES + 5; i++) {
        rooms.addMessage(room, { data: String(i) });
    }
    assert.equal(room.messages.length, MAX_CHAT_MESSAGES);
    assert.equal(room.messages[0].data, "5");
    room.participants.set("socket", {});
    rooms.leave(room, "socket");
    assert.equal(room.messages.length, 0);
    room.emptySince = Date.now() - 31 * 60 * 1000;
    assert.equal(rooms.get(room.code), undefined);
});

test("rate limits requests independently by key", () => {
    const allow = createRateLimiter(2, 60_000);
    assert.equal(allow("one"), true);
    assert.equal(allow("one"), true);
    assert.equal(allow("one"), false);
    assert.equal(allow("two"), true);
});
