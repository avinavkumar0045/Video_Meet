import { cp, mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
const frontend = new URL("../FRONTEND/", import.meta.url);
const pkg = JSON.parse(await readFile(new URL("node_modules/@mediapipe/tasks-vision/package.json", frontend)));
const manifest = JSON.parse(await readFile(new URL("../vision-assets.json", import.meta.url)));
if (pkg.version !== manifest.sdkVersion) throw new Error("MediaPipe SDK and vision assets do not match.");
const destination = new URL(`public/vision/${pkg.version}/wasm/`, frontend);
await mkdir(destination, { recursive: true });
await cp(new URL("node_modules/@mediapipe/tasks-vision/wasm/", frontend), destination, { recursive: true });
const digest = data => createHash("sha256").update(data).digest("hex");
for (const [name, asset] of Object.entries(manifest.assets)) {
    const target = new URL(`public/vision/${pkg.version}/${name}`, frontend);
    let bytes;
    try { bytes = await readFile(target); } catch { /* Missing downloaded model is fetched below. */ }
    if (bytes && digest(bytes) === asset.sha256) continue;
    if (!asset.url) throw new Error(`Installed vision asset mismatch: ${name}`);
    console.log(`Downloading pinned vision model ${name}...`);
    const response = await fetch(asset.url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`Vision model download failed: ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    if (digest(bytes) !== asset.sha256) throw new Error(`Vision model checksum mismatch: ${name}`);
    const temporary = new URL(`${target.href}.tmp`);
    try {
        await writeFile(temporary, bytes);
        await rename(temporary, target);
    } finally { await rm(temporary, { force: true }); }
}
console.log(`Prepared and verified MediaPipe ${pkg.version} runtime and detector assets.`);
