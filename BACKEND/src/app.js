import { config } from "dotenv";
import express from "express";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import cors from "cors";
import { connectToSocket } from "./controllers/SocketManager.js";
import userRoutes from "./routes/users.routes.js";
import { allowedOrigins, originIsAllowed } from "./security/requestPolicy.js";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
const defaultFrontendDirectory = fileURLToPath(new URL("../../FRONTEND/dist", import.meta.url));

export function createApplication({
    frontendDirectory = defaultFrontendDirectory,
    isReady = () => mongoose.connection.readyState === 1,
    production = process.env.NODE_ENV === "production",
} = {}) {
    const app = express();
    const origins = allowedOrigins();
    app.disable("x-powered-by");
    const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
    if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5) {
        throw new Error("Invalid TRUST_PROXY_HOPS.");
    }
    if (proxyHops) app.set("trust proxy", proxyHops);
    const indexPath = path.join(frontendDirectory, "index.html");
    if (production && !existsSync(indexPath)) throw new Error("Run the production build before starting.");

    app.use((req, res, next) => {
        res.set("Cache-Control", "no-store");
        res.set("Referrer-Policy", "no-referrer");
        res.set("X-Content-Type-Options", "nosniff");
        if (!originIsAllowed(req.headers.origin, origins)) {
            return res.status(403).json({ message: "Origin is not allowed." });
        }
        next();
    });
    app.use(cors({ origin: [...origins], credentials: true }));
    app.use(express.json({ limit: "40kb" }));
    app.use(express.urlencoded({ limit: "40kb", extended: false }));
    app.get("/healthz", (_req, res) => res.json({ status: "ok" }));
    app.get("/readyz", (_req, res) => {
        const ready = isReady() && (!production || existsSync(indexPath));
        res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready" });
    });
    app.use("/api/v1/users", userRoutes);
    // Reserved service paths must never fall through to the SPA document.
    app.use(["/api", "/socket.io", "/healthz", "/readyz"], (_req, res) => {
        res.status(404).json({ message: "Not found." });
    });
    app.use(express.static(frontendDirectory, {
        index: false,
        dotfiles: "deny",
        setHeaders(res, filename) {
            const relative = path.relative(frontendDirectory, filename);
            res.setHeader("Cache-Control", relative.startsWith(`assets${path.sep}`)
                ? "public, max-age=31536000, immutable" : "no-cache");
        },
    }));
    app.use((req, res, next) => {
        if (!["GET", "HEAD"].includes(req.method) || !req.accepts("html")) return next();
        const spaRoute = ["/", "/home", "/auth", "/history"].includes(req.path)
            || /^\/[A-Za-z0-9_-]{22}\/?$/.test(req.path);
        if (!spaRoute || !existsSync(indexPath)) return next();
        res.set("Cache-Control", "no-cache");
        res.sendFile(indexPath);
    });
    app.use((_req, res) => res.status(404).json({ message: "Not found." }));
    app.use((err, _req, res, _next) => {
        if (err.status === 400 || err.status === 413) {
            return res.status(err.status).json({ message: "Invalid request body." });
        }
        console.error("Request failed.");
        res.status(500).json({ message: "Something went wrong. Please try again." });
    });
    return app;
}

async function start() {
    if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is required");
    let draining = false;
    const app = createApplication({ isReady: () => !draining && mongoose.connection.readyState === 1 });
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    const server = createServer(app);
    const io = connectToSocket(server);
    const port = process.env.PORT || 8000;
    server.listen(port, "0.0.0.0", () => console.log(`Listening on port ${port}`));
    server.on("error", () => {
        console.error("HTTP server failed to listen.");
        shutdown(1);
    });
    async function shutdown(exitCode = 0) {
        if (draining) return;
        draining = true;
        const deadline = setTimeout(() => process.exit(1), 10000);
        deadline.unref();
        io.disconnectSockets(true);
        await new Promise(resolve => io.close(resolve));
        await mongoose.disconnect();
        clearTimeout(deadline);
        process.exitCode = exitCode;
    }
    process.once("SIGTERM", () => shutdown());
    process.once("SIGINT", () => shutdown());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    start().catch(() => {
        console.error("Backend startup failed. Check the database connection and server configuration.");
        process.exitCode = 1;
    });
}
