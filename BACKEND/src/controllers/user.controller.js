import bcrypt from "bcrypt";
import { User } from "../models/user.model.js";
import { Meeting } from "../models/meeting.model.js";
import { meetingRooms, validMeetingCode } from "./roomRegistry.js";
import {
    SESSION_COOKIE, SESSION_DURATION_MS, cookieOptions,
    issueSession, readSessionToken, revokeSession,
} from "../security/session.js";

const dummyPasswordHash = bcrypt.hashSync("invalid-account-password", 10);
const validText = (value, maximum) => typeof value === "string"
    && value.trim().length > 0 && value.length <= maximum;
const validPassword = value => typeof value === "string" && value.length > 0
    && Buffer.byteLength(value, "utf8") <= 72;

export async function login(req, res) {
    const { username, password } = req.body || {};
    if (!validText(username, 100) || !validPassword(password)) {
        return res.status(400).json({ message: "Enter a valid username and password." });
    }

    const user = await User.findOne({ username }).select("+password");
    const correct = await bcrypt.compare(password, user?.password || dummyPasswordHash);
    if (!user || !correct) return res.status(401).json({ message: "Invalid username or password." });

    const session = await issueSession(user);
    res.cookie(SESSION_COOKIE, session.token, { ...cookieOptions(), maxAge: SESSION_DURATION_MS });
    res.status(200).json({ user: session.user });
}

export async function register(req, res) {
    const { name, username, password } = req.body || {};
    if (!validText(name, 80) || typeof username !== "string"
        || !/^[A-Za-z0-9_.-]{3,40}$/.test(username.trim())
        || !validPassword(password) || password.length < 8) {
        return res.status(400).json({ message: "Use a valid name, a 3–40 character username and a password of at least 8 characters (maximum 72 bytes)." });
    }

    try {
        await User.create({
            name: name.trim(),
            username: username.trim(),
            password: await bcrypt.hash(password, 10),
        });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ message: "Username already exists." });
        throw error;
    }
    res.status(201).json({ message: "User registered." });
}

export function getSession(req, res) {
    const { id, username, name } = req.session;
    res.json({ user: { id, username, name } });
}

export async function logout(req, res) {
    await revokeSession(readSessionToken(req.headers.cookie));
    res.clearCookie(SESSION_COOKIE, cookieOptions());
    res.sendStatus(204);
}

export async function getUserHistory(req, res) {
    const meetings = await Meeting.find({ user_id: req.session.username }).sort({ date: -1 });
    res.json(meetings);
}

export async function addToHistory(req, res) {
    const { meeting_code } = req.body || {};
    if (!validMeetingCode(meeting_code) || !meetingRooms.get(meeting_code)) {
        return res.status(404).json({ message: "Meeting code is invalid or expired." });
    }
    await Meeting.create({ user_id: req.session.username, meetingCode: meeting_code });
    res.status(201).json({ message: "Added code to history." });
}

export function createMeeting(req, res) {
    const room = meetingRooms.create(req.session.id);
    if (!room) return res.status(503).json({ message: "Meeting capacity reached. Try again later." });
    res.status(201).json({ meetingCode: room.code });
}
