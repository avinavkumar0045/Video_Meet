import assert from "node:assert/strict";
import { test } from "node:test";
import { MeetingMedia } from "../src/utils/meetingMedia.js";

function track(kind, id) {
    return { kind, id, stopped: false, stop() { this.stopped = true; }, onended: null };
}

function stream(initial = []) {
    const tracks = [...initial];
    return {
        getTracks: () => [...tracks],
        getVideoTracks: () => tracks.filter(item => item.kind === "video"),
        getAudioTracks: () => tracks.filter(item => item.kind === "audio"),
        addTrack: item => tracks.push(item),
        removeTrack: item => {
            const index = tracks.indexOf(item);
            if (index >= 0) tracks.splice(index, 1);
        },
    };
}

test("screen share preserves microphone and camera, then restores camera", async () => {
    const camera = track("video", "camera");
    const microphone = track("audio", "mic");
    const screen = track("video", "screen");
    let state;
    const media = new MeetingMedia({
        devices: {
            getUserMedia: async () => stream([camera, microphone]),
            getDisplayMedia: async () => stream([screen]),
        },
        createStream: stream,
        onChange: current => { state = current; },
    });

    await media.prepare();
    assert.equal(state.tracks.video, camera);
    assert.equal(state.tracks.audio, microphone);
    const preview = state.cameraStream;
    await media.toggleScreen();
    assert.equal(state.tracks.video, screen);
    assert.equal(state.tracks.audio, microphone);
    assert.equal(state.cameraStream, preview);
    assert.equal(state.cameraStream.getVideoTracks()[0], camera);
    assert.equal(camera.stopped, false);
    screen.onended();
    assert.equal(state.tracks.video, camera);
    assert.equal(state.screenOn, false);
    media.close();
    assert.equal(camera.stopped, true);
    assert.equal(microphone.stopped, true);
});

test("camera and microphone toggles release only their own tracks", async () => {
    const camera = track("video", "camera");
    const replacement = track("video", "new-camera");
    const mic = track("audio", "mic");
    let state;
    const media = new MeetingMedia({
        devices: { getUserMedia: async options => options.audio ? stream([camera, mic]) : stream([replacement]) },
        createStream: stream, onChange: current => { state = current; },
    });
    await media.prepare();
    await media.toggleCamera();
    assert.equal(camera.stopped, true);
    assert.equal(state.tracks.video, null);
    assert.equal(state.tracks.audio, mic);
    await media.toggleCamera();
    assert.equal(state.tracks.video, replacement);
    await media.toggleMicrophone();
    assert.equal(mic.stopped, true);
    assert.equal(state.tracks.audio, null);
    assert.equal(replacement.stopped, false);
    media.close();
});

test("permission denial still supports audio-only meetings", async () => {
    const mic = track("audio", "mic");
    let state;
    const media = new MeetingMedia({
        devices: {
            getUserMedia: async options => {
                if (options.video) throw new Error("Denied");
                return stream([mic]);
            },
        },
        createStream: stream, onChange: current => { state = current; },
    });
    await media.prepare();
    assert.equal(state.cameraOn, false);
    assert.equal(state.audioOn, true);
    media.close();
});

test("late permission response is stopped after leaving", async () => {
    const late = track("video", "late");
    let resolveCapture;
    const media = new MeetingMedia({
        devices: { getUserMedia: () => new Promise(resolve => { resolveCapture = resolve; }) },
        createStream: stream, onChange: () => assert.fail("Disposed media must not update the UI."),
    });
    const pending = media.prepare();
    await Promise.resolve();
    media.close();
    resolveCapture(stream([late]));
    await pending;
    assert.equal(late.stopped, true);
});

test("sharing system audio mixes it with the microphone and releases the mixer", async () => {
    const camera = track("video", "camera");
    const mic = track("audio", "mic");
    const screen = track("video", "screen");
    const systemAudio = track("audio", "system");
    const mixed = track("audio", "mixed");
    let mixerClosed = false;
    let state;
    const media = new MeetingMedia({
        devices: {
            getUserMedia: async () => stream([camera, mic]),
            getDisplayMedia: async () => stream([screen, systemAudio]),
        },
        createStream: stream,
        createAudioContext: () => ({
            createMediaStreamDestination: () => ({ stream: stream([mixed]) }),
            createMediaStreamSource: () => ({ connect() {} }),
            resume: async () => {},
            close: async () => { mixerClosed = true; },
        }),
        onChange: current => { state = current; },
    });
    await media.prepare();
    await media.toggleScreen();
    assert.equal(state.tracks.audio, mixed);
    assert.equal(mic.stopped, false);
    await media.toggleScreen();
    assert.equal(state.tracks.audio, mic);
    assert.equal(systemAudio.stopped, true);
    assert.equal(mixed.stopped, true);
    assert.equal(mixerClosed, true);
    media.close();
});
