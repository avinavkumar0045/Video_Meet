import { Router } from "express";
import {
    addToHistory, getUserHistory, login, register, getSession, logout, createMeeting,
} from "../controllers/user.controller.js";
import { requireSession } from "../security/session.js";
import { rateLimitRequests } from "../security/requestPolicy.js";

const router = Router();

router.post("/login", rateLimitRequests(10, 60_000), login);
router.post("/register", rateLimitRequests(5, 60_000), register);
router.post("/logout", logout);
router.get("/session", requireSession, getSession);
router.post("/meetings", rateLimitRequests(10, 60_000), requireSession, createMeeting);
router.post("/add_to_activity", requireSession, rateLimitRequests(30, 60_000), addToHistory);
router.get("/get_all_activity", requireSession, getUserHistory);

export default router;
