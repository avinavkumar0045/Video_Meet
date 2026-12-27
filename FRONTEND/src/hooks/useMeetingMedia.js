import { useCallback, useEffect, useRef, useState } from "react";
import { MeetingMedia } from "../utils/meetingMedia.js";

const INITIAL = {
    cameraOn: false, audioOn: false, screenOn: false, screenAvailable: false,
    cameraStream: null, screenStream: null, tracks: { audio: null, video: null },
};

export function useMeetingMedia(meetingCode) {
    const controller = useRef(null);
    const [state, setState] = useState(INITIAL);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState("");

    const stop = useCallback(() => {
        controller.current?.close();
        controller.current = null;
        setState(INITIAL);
        setReady(true);
    }, []);

    const prepare = useCallback(async () => {
        controller.current?.close();
        setReady(false);
        setError("");
        const media = new MeetingMedia({
            devices: navigator.mediaDevices,
            onChange: setState,
            onError: () => setError("Could not access the selected media device."),
        });
        controller.current = media;
        await media.prepare();
        if (controller.current === media) setReady(true);
    }, []);

    useEffect(() => {
        if (/^[A-Za-z0-9_-]{22}$/.test(meetingCode || "")) prepare();
        else setReady(true);
        return () => {
            controller.current?.close();
            controller.current = null;
        };
    }, [meetingCode, prepare]);

    return {
        ...state, ready, error, prepare, stop,
        toggleCamera: () => controller.current?.toggleCamera(),
        toggleMicrophone: () => controller.current?.toggleMicrophone(),
        toggleScreen: () => controller.current?.toggleScreen(),
    };
}
