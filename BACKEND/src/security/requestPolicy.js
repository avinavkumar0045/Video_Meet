export function allowedOrigins() {
    const configured = process.env.CLIENT_URL || process.env.RENDER_EXTERNAL_URL;
    if (!configured && process.env.NODE_ENV === "production") {
        throw new Error("CLIENT_URL is required in production.");
    }
    const origins = (configured || "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000")
        .split(",").map(origin => origin.trim()).filter(Boolean);
    if (!origins.length) throw new Error("At least one client origin is required.");
    for (const origin of origins) {
        const url = new URL(origin);
        if (url.origin !== origin || !["http:", "https:"].includes(url.protocol)
            || (process.env.NODE_ENV === "production" && url.protocol !== "https:")) {
            throw new Error("Client origins must be exact origins; production requires HTTPS.");
        }
    }
    return new Set(origins);
}

export function originIsAllowed(origin, origins) {
    // Same-origin requests and non-browser clients may omit Origin.
    return origin === undefined || origins.has(origin);
}

export function createRateLimiter(limit, windowMs) {
    const buckets = new Map();
    let lastPrune = 0;

    return key => {
        const now = Date.now();
        if (now - lastPrune >= windowMs) {
            for (const [id, bucket] of buckets) {
                if (bucket.expiresAt <= now) buckets.delete(id);
            }
            lastPrune = now;
        }
        let bucket = buckets.get(key);
        if (!bucket || bucket.expiresAt <= now) {
            bucket = { count: 0, expiresAt: now + windowMs };
            buckets.set(key, bucket);
        }
        if (bucket.count >= limit) return false;
        bucket.count++;
        return true;
    };
}

export function rateLimitRequests(limit, windowMs) {
    const allow = createRateLimiter(limit, windowMs);
    return (req, res, next) => {
        if (!allow(req.ip)) {
            return res.status(429).json({ message: "Too many requests. Please try again later." });
        }
        next();
    };
}
