/** One bounded RPC at a time; termination rejects pending work immediately. */
export class RecognitionWorkerClient {
    constructor(worker) {
        this.worker = worker;
        this.nextId = 0;
        this.pending = null;
        worker.onmessage = ({ data }) => {
            if (data.id !== this.pending?.id) return;
            const { resolve, reject, timer } = this.pending;
            clearTimeout(timer);
            this.pending = null;
            if (data.error) reject(new Error(data.error));
            else resolve(data.result);
        };
        worker.onerror = event => {
            event.preventDefault?.();
            this.dispose(new Error("Recognition worker failed."));
        };
        worker.onmessageerror = () => this.dispose(new Error("Invalid recognition worker message."));
    }

    request(type, payload = {}, transfers = [], timeout = 30000) {
        if (!this.worker) return Promise.reject(new Error("Recognition worker was closed."));
        if (this.pending) return Promise.reject(new Error("Recognition worker is busy."));
        return new Promise((resolve, reject) => {
            const id = ++this.nextId;
            const timer = setTimeout(() => this.dispose(new Error("Recognition worker timed out.")), timeout);
            this.pending = { id, resolve, reject, timer };
            try { this.worker.postMessage({ id, type, ...payload }, transfers); }
            catch (error) { this.dispose(error); }
        });
    }

    dispose(error = new Error("Recognition was cancelled.")) {
        if (this.pending) {
            clearTimeout(this.pending.timer);
            this.pending.reject(error);
            this.pending = null;
        }
        if (this.worker) {
            this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
            this.worker.terminate();
            this.worker = null;
        }
    }
}
