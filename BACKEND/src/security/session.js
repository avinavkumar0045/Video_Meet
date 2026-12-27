import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { User } from "../models/user.model.js";

export const SESSION_COOKIE = "mann_session";
export const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;
export const sessionEvents = new EventEmitter();

export const hashSessionToken = token => crypto.createHash("sha256").update(token).digest("hex");

export function readSessionToken(cookieHeader) {
    if (typeof cookieHeader !== "string") return undefined;
    const cookie = cookieHeader.split(";").map(part => part.trim())
        .find(part => part.startsWith(`${SESSION_COOKIE}=`));
    if (!cookie) return undefined;
    const token = cookie.slice(SESSION_COOKIE.length + 1);
    return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function publicUser(user) {
    return { id: String(user._id), username: user.username, name: user.name };
}

export function cookieOptions() {
    return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" };
}

export async function issueSession(user) {
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    const previous = await User.findOneAndUpdate(
        { _id: user._id },
        {
            $set: { sessionTokenHash: hashSessionToken(token), sessionExpiresAt: expiresAt },
            $unset: { token: "" },
        },
        { new: false }
    ).select("+sessionTokenHash");
    if (!previous) throw new Error("User disappeared during login.");
    if (previous.sessionTokenHash) sessionEvents.emit("revoked", previous.sessionTokenHash);
    return { token, expiresAt, user: publicUser(user) };
}

export async function findSession(token) {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
    const tokenHash = hashSessionToken(token);
    const user = await User.findOne({
        sessionTokenHash: tokenHash,
        sessionExpiresAt: { $gt: new Date() },
    }).select("+sessionExpiresAt").lean();
    if (!user) return null;
    return { ...publicUser(user), tokenHash, expiresAt: user.sessionExpiresAt };
}

export async function revokeSession(token) {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return;
    const tokenHash = hashSessionToken(token);
    await User.updateOne({ sessionTokenHash: tokenHash }, {
        $unset: { sessionTokenHash: "", sessionExpiresAt: "", token: "" },
    });
    sessionEvents.emit("revoked", tokenHash);
}

export async function requireSession(req, res, next) {
    const token = readSessionToken(req.headers.cookie);
    const session = await findSession(token);
    if (!session) {
        if (token !== undefined) res.clearCookie(SESSION_COOKIE, cookieOptions());
        return res.status(401).json({ message: "Please sign in." });
    }
    req.session = session;
    next();
}
