import { RecognitionEngine } from "./recognitionEngine.js";

let engine;
let busy = false;
self.onmessage = async ({ data }) => {
    const { id, type, frame, timestamp, options } = data;
    if (busy) {
        frame?.close();
        self.postMessage({ id, error: "Recognition is busy." });
        return;
    }
    busy = true;
    try {
        let result;
        if (type === "initialize") {
            engine = new RecognitionEngine(options);
            result = await engine.initialize();
        } else if (type === "frame") {
            if (!engine) throw new Error("Recognition is not initialized.");
            result = await engine.processFrame(frame, timestamp);
        } else {
            throw new Error("Unknown recognition request.");
        }
        self.postMessage({ id, result });
    } catch {
        self.postMessage({ id, error: "Sign recognition could not process this request." });
    } finally {
        frame?.close();
        busy = false;
    }
};
