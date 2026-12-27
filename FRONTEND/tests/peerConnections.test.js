import assert from "node:assert/strict";
import { test } from "node:test";
import { PeerConnections } from "../src/utils/peerConnections.js";

class FakePeer {
    constructor() {
        this.signalingState = "stable";
        this.remoteDescription = null;
        this.localDescription = null;
        this.senders = [];
        this.candidates = [];
        this.history = [];
    }

    addTransceiver(kind) {
        const sender = { kind, track: null, async replaceTrack(track) { this.track = track; } };
        this.senders.push(sender);
        return { sender };
    }

    async setLocalDescription(description) {
        if (description?.type === "rollback") {
            this.history.push("rollback");
            this.signalingState = "stable";
            return;
        }
        const type = this.signalingState === "have-remote-offer" ? "answer" : "offer";
        this.localDescription = { type, sdp: "local" };
        this.history.push(type);
        this.signalingState = type === "offer" ? "have-local-offer" : "stable";
    }

    async setRemoteDescription(description) {
        this.remoteDescription = description;
        this.history.push("remote-" + description.type);
        this.signalingState = description.type === "offer" ? "have-remote-offer" : "stable";
    }

    async addIceCandidate(candidate) {
        assert.ok(this.remoteDescription, "Remote description must precede ICE");
        this.candidates.push(candidate);
    }

    close() { this.signalingState = "closed"; }
}

function fixture(localId = "a") {
    const sent = [];
    const errors = [];
    const manager = new PeerConnections({
        localId,
        sendSignal: (id, signal) => sent.push({ id, signal }),
        onStream: () => {},
        onError: error => errors.push(error),
        createPeer: () => new FakePeer(),
        createStream: () => ({}),
    });
    return { manager, sent, errors };
}

test("one peer per remote participant, two stable senders, and track replacement", async () => {
    const { manager } = fixture();
    manager.syncParticipants(["a", "b", "c"]);
    const first = manager.peers.get("b").pc;
    manager.syncParticipants(["a", "b", "c", "d"]);
    assert.equal(manager.peers.get("b").pc, first);
    assert.equal(manager.peers.size, 3);
    const camera = { kind: "video" };
    const mic = { kind: "audio" };
    await manager.setTracks({ video: camera, audio: mic });
    assert.deepEqual(first.senders.map(sender => sender.track), [mic, camera]);
    const screen = { kind: "video" };
    await manager.setTracks({ video: screen, audio: mic });
    assert.equal(first.senders.length, 2);
    assert.deepEqual(first.senders.map(sender => sender.track), [mic, screen]);
    manager.syncParticipants(["a", "c", "d"]);
    assert.equal(first.signalingState, "closed");
    manager.close();
    assert.equal(manager.peers.size, 0);
});

test("early candidate is queued until the peer and remote description exist", async () => {
    const { manager, sent, errors } = fixture();
    const candidate = { candidate: "ice" };
    await manager.receive("b", { ice: candidate });
    manager.syncParticipants(["a", "b"]);
    await manager.receive("b", { sdp: { type: "offer", sdp: "remote" } });
    const pc = manager.peers.get("b").pc;
    assert.deepEqual(pc.candidates, [candidate]);
    assert.equal(sent.at(-1).signal.sdp.type, "answer");
    assert.deepEqual(errors, []);
    manager.close();
});

test("simultaneous offers use polite rollback and impolite ignore", async () => {
    const polite = fixture("z");
    polite.manager.syncParticipants(["a", "z"]);
    const politePc = polite.manager.peers.get("a").pc;
    await politePc.onnegotiationneeded();
    await polite.manager.receive("a", { sdp: { type: "offer", sdp: "remote" } });
    assert.deepEqual(politePc.history, ["offer", "rollback", "remote-offer", "answer"]);
    assert.equal(polite.sent.at(-1).signal.sdp.type, "answer");

    const impolite = fixture("a");
    impolite.manager.syncParticipants(["a", "z"]);
    const impolitePc = impolite.manager.peers.get("z").pc;
    await impolitePc.onnegotiationneeded();
    await impolite.manager.receive("z", { sdp: { type: "offer", sdp: "remote" } });
    assert.deepEqual(impolitePc.history, ["offer"]);
    await impolite.manager.receive("z", { sdp: { type: "answer", sdp: "remote" } });
    assert.equal(impolitePc.signalingState, "stable");
    polite.manager.close();
    impolite.manager.close();
});
