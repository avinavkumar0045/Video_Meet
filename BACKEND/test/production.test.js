import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApplication } from "../src/app.js";
import { allowedOrigins } from "../src/security/requestPolicy.js";

test("production SPA preserves APIs, missing assets, cache policy and readiness", async t => {
    process.env.CLIENT_URL = "https://meeting.example";
    const frontendDirectory = await mkdtemp(path.join(tmpdir(), "meeting-production-"));
    t.after(() => rm(frontendDirectory, { recursive: true, force: true }));
    await mkdir(path.join(frontendDirectory, "assets"));
    await mkdir(path.join(frontendDirectory, "model"));
    await writeFile(path.join(frontendDirectory, "index.html"), "<!doctype html><title>Meeting fixture</title>");
    await writeFile(path.join(frontendDirectory, "assets/app-abc.js"), "/* fixture */");
    await writeFile(path.join(frontendDirectory, "model/labels.json"), '["idle"]');
    let ready = false;
    const server = createServer(createApplication({ frontendDirectory, production: true, isReady: () => ready }));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = route => fetch(base + route, { headers: { Accept: "text/html" } });
    for (const route of ["/", "/home", "/auth", "/history", "/abcdefghijklmnopqrstuv"]) {
        const response = await get(route);
        assert.equal(response.status, 200);
        assert.match(await response.text(), /Meeting fixture/);
        assert.equal(response.headers.get("cache-control"), "no-cache");
    }
    for (const route of ["/api/missing", "/socket.io/missing", "/assets/missing.js", "/model/missing.json", "/.env"]) {
        assert.equal((await get(route)).status, 404, route);
    }
    assert.equal((await get("/api/v1/users/session")).status, 401);
    assert.equal((await get("/healthz")).status, 200);
    assert.equal((await get("/readyz")).status, 503);
    ready = true;
    assert.equal((await get("/readyz")).status, 200);
    ready = false;
    assert.equal((await get("/readyz")).status, 503);
    assert.match((await get("/assets/app-abc.js")).headers.get("cache-control"), /immutable/);
    assert.equal((await get("/model/labels.json")).headers.get("cache-control"), "no-cache");
    assert.equal((await fetch(base + "/home", { method: "POST" })).status, 404);
    assert.equal((await fetch(base + "/home", { headers: { Origin: "https://untrusted.example" } })).status, 403);
});

test("production requires a build and explicit HTTPS client origins", () => {
    const previous = { ...process.env };
    try {
        process.env.NODE_ENV = "production";
        delete process.env.CLIENT_URL;
        delete process.env.RENDER_EXTERNAL_URL;
        assert.throws(allowedOrigins, /CLIENT_URL/);
        process.env.RENDER_EXTERNAL_URL = "https://meeting.onrender.com";
        assert.ok(allowedOrigins().has(process.env.RENDER_EXTERNAL_URL));
        process.env.CLIENT_URL = "http://localhost:5173";
        assert.throws(allowedOrigins, /HTTPS/);
        process.env.CLIENT_URL = "https://meeting.example";
        assert.throws(() => createApplication({ frontendDirectory: path.join(tmpdir(), "missing-meeting-build") }), /production build/);
    } finally {
        for (const key of ["NODE_ENV", "CLIENT_URL", "RENDER_EXTERNAL_URL"]) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    }
});
