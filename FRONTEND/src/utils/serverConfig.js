// Empty means same origin in production and Vite's proxy during development.
export const SERVER_URL = (import.meta.env.VITE_BACKEND_URL || "").replace(/\/$/, "");
