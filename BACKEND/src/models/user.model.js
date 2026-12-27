import mongoose, { Schema } from "mongoose";

const userSchema = new Schema({
    name: { type: String, required: true },
    username: { type: String, required: true, unique: true },
    password: { type: String, required: true, select: false },
    token: { type: String, select: false }, // legacy sessions are ignored and removed on login
    sessionTokenHash: { type: String, select: false, index: true, sparse: true },
    sessionExpiresAt: { type: Date, select: false },
});

export const User = mongoose.model("User", userSchema);
