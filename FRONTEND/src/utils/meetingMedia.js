const stopStream = stream => stream?.getTracks().forEach(track => track.stop());

/** Owns local camera, microphone and screen capture for one meeting. */
export class MeetingMedia {
    constructor({
        devices, onChange, onError, createStream = tracks => new MediaStream(tracks),
        createAudioContext = () => new AudioContext(),
    }) {
        this.devices = devices;
        this.onChange = onChange;
        this.onError = onError;
        this.createStream = createStream;
        this.createAudioContext = createAudioContext;
        this.cameraStream = createStream([]);
        this.screenStream = createStream([]);
        this.camera = null;
        this.microphone = null;
        this.screen = null;
        this.screenAudio = null;
        this.mixer = null;
        this.mixedAudio = null;
        this.generation = 0;
        this.closed = false;
        this.queue = Promise.resolve();
    }

    snapshot() {
        return {
            cameraOn: Boolean(this.camera),
            audioOn: Boolean(this.microphone),
            screenOn: Boolean(this.screen),
            screenAvailable: Boolean(this.devices?.getDisplayMedia),
            cameraStream: this.cameraStream,
            screenStream: this.screenStream,
            tracks: { video: this.screen || this.camera, audio: this.mixedAudio || this.microphone || this.screenAudio },
        };
    }

    clearMixer() {
        this.mixedAudio?.stop();
        this.mixedAudio = null;
        this.mixer?.close().catch(() => {});
        this.mixer = null;
    }

    updateAudioMix() {
        this.clearMixer();
        if (this.closed || !this.microphone || !this.screenAudio) return;
        try {
            this.mixer = this.createAudioContext();
            const destination = this.mixer.createMediaStreamDestination();
            for (const track of [this.microphone, this.screenAudio]) {
                this.mixer.createMediaStreamSource(this.createStream([track])).connect(destination);
            }
            this.mixedAudio = destination.stream.getAudioTracks()[0];
            const mixer = this.mixer;
            mixer.resume().catch(() => {
                if (this.mixer !== mixer) return;
                this.clearMixer();
                if (!this.closed) this.onChange(this.snapshot());
            });
        } catch (error) {
            this.clearMixer();
            this.onError?.(error);
        }
    }

    notify() {
        if (!this.closed) this.onChange(this.snapshot());
    }

    setTrack(property, track) {
        const previous = this[property];
        const preview = property === "camera" ? this.cameraStream : property === "screen" ? this.screenStream : null;
        if (previous && previous !== track) {
            preview?.removeTrack(previous);
            previous.onended = null;
            previous.stop();
        }
        this[property] = track;
        if (track) {
            if (previous !== track) preview?.addTrack(track);
            track.onended = () => {
                if (this[property] !== track) return;
                preview?.removeTrack(track);
                this[property] = null;
                if (property === "screen") this.setTrack("screenAudio", null);
                if (property === "microphone" || property === "screenAudio" || property === "screen") this.updateAudioMix();
                this.notify();
            };
        }
        if (property === "microphone" || property === "screenAudio") this.updateAudioMix();
    }

    enqueue(operation) {
        const task = this.queue.then(async () => {
            if (!this.closed) await operation();
        });
        this.queue = task.catch(error => {
            if (!this.closed) this.onError?.(error);
        });
        return this.queue;
    }

    async capture(constraints, generation) {
        const stream = await this.devices.getUserMedia(constraints);
        if (this.closed || generation !== this.generation) {
            stopStream(stream);
            return null;
        }
        return stream;
    }

    prepare() {
        return this.enqueue(async () => {
            if (!this.devices?.getUserMedia) {
                this.notify();
                return;
            }
            const generation = this.generation;
            let stream;
            try {
                stream = await this.capture({ video: true, audio: true }, generation);
            } catch {
                for (const [property, kind] of [["camera", "video"], ["microphone", "audio"]]) {
                    if (this.closed || generation !== this.generation) return;
                    try {
                        const individual = await this.capture({ [kind]: true }, generation);
                        const track = individual?.getTracks().find(item => item.kind === kind);
                        if (track) this.setTrack(property, track);
                    } catch {
                        // Joining without a camera or microphone is supported.
                    }
                }
            }
            if (stream) {
                this.setTrack("camera", stream.getVideoTracks()[0] || null);
                this.setTrack("microphone", stream.getAudioTracks()[0] || null);
            }
            this.notify();
        });
    }

    toggleDevice(property, kind) {
        return this.enqueue(async () => {
            if (this[property]) {
                this.setTrack(property, null);
            } else {
                if (!this.devices?.getUserMedia) throw new Error("Media devices are unavailable.");
                const stream = await this.capture({ [kind]: true }, this.generation);
                const track = stream?.getTracks().find(item => item.kind === kind);
                if (track) this.setTrack(property, track);
            }
            this.notify();
        });
    }

    toggleCamera() {
        return this.toggleDevice("camera", "video");
    }

    toggleMicrophone() {
        return this.toggleDevice("microphone", "audio");
    }

    // getDisplayMedia must run directly within the user's click activation.
    async toggleScreen() {
        if (this.closed || this.screenPending) return;
        if (this.screen) {
            this.setTrack("screen", null);
            this.setTrack("screenAudio", null);
            this.notify();
            return;
        }
        if (!this.devices?.getDisplayMedia) return;
        const generation = this.generation;
        this.screenPending = true;
        try {
            const stream = await this.devices.getDisplayMedia({ video: true, audio: true });
            if (this.closed || generation !== this.generation) {
                stopStream(stream);
                return;
            }
            const screenTrack = stream.getVideoTracks()[0];
            if (!screenTrack) {
                stopStream(stream);
                throw new Error("Screen capture did not provide a video track.");
            }
            this.setTrack("screen", screenTrack);
            this.setTrack("screenAudio", stream.getAudioTracks()[0] || null);
            this.notify();
        } catch (error) {
            if (!this.closed && error.name !== "NotAllowedError") this.onError?.(error);
        } finally {
            this.screenPending = false;
        }
    }

    close() {
        this.closed = true;
        this.generation++;
        for (const property of ["camera", "microphone", "screen", "screenAudio"]) {
            this.setTrack(property, null);
        }
    }
}
