const DEFAULT_CONFIG = {
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

const remoteIceFragments = description => new Set(
    [...(description?.sdp || "").matchAll(/^a=ice-ufrag:(\S+)/gm)].map(match => match[1].trim())
);

/** Owns one RTCPeerConnection per admitted remote participant. */
export class PeerConnections {
    constructor({
        localId, sendSignal, onStream, onRemove, onError,
        createPeer = config => new RTCPeerConnection(config),
        createStream = () => new MediaStream(),
        config = DEFAULT_CONFIG,
    }) {
        this.localId = localId;
        this.sendSignal = sendSignal;
        this.onStream = onStream;
        this.onRemove = onRemove;
        this.onError = onError;
        this.createPeer = createPeer;
        this.createStream = createStream;
        this.config = config;
        this.peers = new Map();
        this.earlySignals = new Map();
        this.tracks = { audio: null, video: null };
    }

    enqueue(peer, operation) {
        const task = peer.queue.then(async () => {
            if (!peer.closed) await operation();
        });
        peer.queue = task.catch(error => {
            if (!peer.closed) this.onError?.(error);
        });
        return peer.queue;
    }

    syncParticipants(ids) {
        const remoteIds = new Set(ids.filter(id => id !== this.localId));
        for (const id of this.peers.keys()) {
            if (!remoteIds.has(id)) this.remove(id);
        }
        for (const id of remoteIds) {
            if (!this.peers.has(id)) this.add(id);
            const signals = this.earlySignals.get(id) || [];
            this.earlySignals.delete(id);
            for (const signal of signals) this.receive(id, signal);
        }
    }

    add(id) {
        const pc = this.createPeer(this.config);
        const peer = {
            pc, polite: this.localId > id, ignoreOffer: false, closed: false,
            queue: Promise.resolve(), candidates: [], senders: {}, stream: this.createStream(),
            restartTimer: null, restartAttempted: false,
        };
        this.peers.set(id, peer);

        pc.onnegotiationneeded = () => this.enqueue(peer, async () => {
            if (pc.signalingState !== "stable") return;
            await pc.setLocalDescription();
            if (!peer.closed) this.sendSignal(id, { sdp: pc.localDescription });
        });
        pc.onicecandidate = event => {
            if (event.candidate && !peer.closed) this.sendSignal(id, { ice: event.candidate });
        };
        pc.ontrack = event => {
            const oldTrack = peer.stream.getTracks().find(track => track.kind === event.track.kind);
            if (oldTrack && oldTrack.id !== event.track.id) peer.stream.removeTrack(oldTrack);
            if (!peer.stream.getTracks().some(track => track.id === event.track.id)) {
                peer.stream.addTrack(event.track);
            }
            this.onStream(id, peer.stream);
        };
        pc.onconnectionstatechange = () => this.handleConnectionState(peer);

        // Fixed audio/video transceivers allow null tracks and device changes without new senders.
        for (const kind of ["audio", "video"]) {
            peer.senders[kind] = pc.addTransceiver(kind, { direction: "sendrecv" }).sender;
        }
        this.enqueue(peer, () => this.replacePeerTracks(peer, this.tracks));
        return peer;
    }

    handleConnectionState(peer) {
        clearTimeout(peer.restartTimer);
        const { pc } = peer;
        if (pc.connectionState === "connected") {
            peer.restartAttempted = false;
            return;
        }
        if (peer.restartAttempted || !["disconnected", "failed"].includes(pc.connectionState)) return;
        peer.restartTimer = setTimeout(() => {
            if (peer.closed || !["disconnected", "failed"].includes(pc.connectionState)) return;
            peer.restartAttempted = true;
            try {
                pc.restartIce();
            } catch (error) {
                this.onError?.(error);
            }
        }, pc.connectionState === "failed" ? 0 : 5000);
    }

    async replacePeerTracks(peer, tracks) {
        for (const kind of ["audio", "video"]) {
            const sender = peer.senders[kind];
            if (sender.track !== tracks[kind]) await sender.replaceTrack(tracks[kind]);
        }
    }

    setTracks(tracks) {
        this.tracks = { audio: tracks.audio || null, video: tracks.video || null };
        return Promise.all([...this.peers.values()].map(peer =>
            this.enqueue(peer, () => this.replacePeerTracks(peer, this.tracks))
        ));
    }

    async addCandidate(peer, candidate) {
        const fragments = remoteIceFragments(peer.pc.remoteDescription);
        if (!peer.pc.remoteDescription || (candidate.usernameFragment && fragments.size
            && !fragments.has(candidate.usernameFragment))) {
            if (peer.candidates.length < 128) peer.candidates.push(candidate);
            return;
        }
        await peer.pc.addIceCandidate(candidate);
    }

    async flushCandidates(peer) {
        const pending = peer.candidates;
        peer.candidates = [];
        for (const candidate of pending) {
            try {
                await this.addCandidate(peer, candidate);
            } catch (error) {
                if (!peer.closed) this.onError?.(error);
            }
        }
    }

    receive(id, message) {
        const peer = this.peers.get(id);
        if (!peer) {
            if (!this.earlySignals.has(id) && this.earlySignals.size < 16) this.earlySignals.set(id, []);
            const pending = this.earlySignals.get(id);
            if (pending && pending.length < 128) pending.push(message);
            return Promise.resolve();
        }
        if (peer.closed) return Promise.resolve();
        return this.enqueue(peer, async () => {
            const signal = typeof message === "string" ? JSON.parse(message) : message;
            const { pc } = peer;
            if (signal.sdp) {
                const description = signal.sdp;
                const collision = description.type === "offer" && pc.signalingState !== "stable";
                peer.ignoreOffer = collision && !peer.polite;
                if (peer.ignoreOffer) return;
                if (collision && pc.signalingState === "have-local-offer") {
                    await pc.setLocalDescription({ type: "rollback" });
                }
                await pc.setRemoteDescription(description);
                await this.flushCandidates(peer);
                if (description.type === "offer") {
                    await pc.setLocalDescription();
                    if (!peer.closed) this.sendSignal(id, { sdp: pc.localDescription });
                }
            } else if (signal.ice) {
                if (peer.ignoreOffer) {
                    if (peer.candidates.length < 128) peer.candidates.push(signal.ice);
                } else {
                    await this.addCandidate(peer, signal.ice);
                }
            }
        });
    }

    remove(id) {
        const peer = this.peers.get(id);
        if (!peer) return;
        peer.closed = true;
        clearTimeout(peer.restartTimer);
        peer.pc.onnegotiationneeded = null;
        peer.pc.onicecandidate = null;
        peer.pc.ontrack = null;
        peer.pc.onconnectionstatechange = null;
        peer.pc.close();
        this.peers.delete(id);
        this.onRemove?.(id);
    }

    close() {
        this.earlySignals.clear();
        for (const id of this.peers.keys()) this.remove(id);
    }
}
