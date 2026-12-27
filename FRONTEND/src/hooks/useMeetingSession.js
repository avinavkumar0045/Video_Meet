import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { PeerConnections } from "../utils/peerConnections.js";
import { SERVER_URL } from "../utils/serverConfig.js";

export function useMeetingSession(meetingCode, tracks) {
    const socketRef = useRef(null);
    const peersRef = useRef(null);
    const tracksRef = useRef(tracks);
    const [status, setStatus] = useState("lobby");
    const [error, setError] = useState("");
    const [displayName, setDisplayName] = useState("");
    const [socketId, setSocketId] = useState("");
    const [messages, setMessages] = useState([]);
    const [users, setUsers] = useState({});
    const [cameraStates, setCameraStates] = useState({});
    const [videos, setVideos] = useState([]);

    const closePeers = useCallback(() => {
        peersRef.current?.close();
        peersRef.current = null;
    }, []);

    const dispose = useCallback(() => {
        socketRef.current?.removeAllListeners();
        socketRef.current?.disconnect();
        socketRef.current = null;
        closePeers();
    }, [closePeers]);

    const resetRemote = useCallback(() => {
        closePeers();
        setVideos([]);
        setUsers({});
        setCameraStates({});
        setMessages([]);
    }, [closePeers]);

    useEffect(() => {
        setStatus("lobby");
        resetRemote();
        return () => dispose();
    }, [meetingCode, dispose, resetRemote]);

    useEffect(() => {
        tracksRef.current = tracks;
        peersRef.current?.setTracks(tracks);
        if (socketRef.current?.connected) socketRef.current.emit("camera-toggle", Boolean(tracks.video));
    }, [tracks]);

    const connect = useCallback(name => {
        dispose();
        resetRemote();
        setStatus("joining");
        setError("");
        const socket = io(SERVER_URL || undefined, {
            withCredentials: true, autoConnect: false, forceNew: true,
            reconnection: true, reconnectionAttempts: 5, reconnectionDelay: 1000, timeout: 10000,
        });
        socketRef.current = socket;
        let joined = false;

        const fail = message => {
            if (socketRef.current !== socket) return;
            dispose();
            resetRemote();
            setError(message);
            setStatus("failed");
        };

        socket.on("connect", () => {
            resetRemote();
            setSocketId(socket.id);
            const peers = new PeerConnections({
                localId: socket.id,
                sendSignal: (id, signal) => {
                    if (socket.connected) socket.emit("signal", id, JSON.stringify(signal));
                },
                onStream: (id, stream) => setVideos(previous => {
                    const existing = previous.find(video => video.socketId === id);
                    return existing
                        ? previous.map(video => video.socketId === id ? { socketId: id, stream } : video)
                        : [...previous, { socketId: id, stream }];
                }),
                onRemove: id => setVideos(previous => previous.filter(video => video.socketId !== id)),
                onError: () => setError("A peer connection encountered a media or network error."),
            });
            peersRef.current = peers;
            peers.setTracks(tracksRef.current);
            socket.timeout(10000).emit("join-call", meetingCode, name, Boolean(tracksRef.current.video), (err, result) => {
                if (socketRef.current !== socket || !socket.connected) return;
                if (err || !result?.ok) return fail(result?.message || "Joining the meeting timed out.");
                joined = true;
                setDisplayName(result.displayName);
                setError("");
                setStatus("connected");
                socket.emit("camera-toggle", Boolean(tracksRef.current.video));
            });
        });

        socket.on("user-joined", (_id, clients, userMap, cameraMap) => {
            setUsers(userMap);
            setCameraStates(cameraMap);
            peersRef.current?.syncParticipants(clients);
        });
        socket.on("user-left", id => {
            peersRef.current?.remove(id);
            setUsers(previous => {
                const next = { ...previous };
                delete next[id];
                return next;
            });
            setCameraStates(previous => {
                const next = { ...previous };
                delete next[id];
                return next;
            });
        });
        socket.on("signal", (id, message) => peersRef.current?.receive(id, message));
        socket.on("update-camera-state", (id, enabled) => setCameraStates(previous => ({ ...previous, [id]: enabled })));
        socket.on("chat-message", (data, sender, id) => setMessages(previous => [...previous, { data, sender, socketId: id }]));
        socket.on("disconnect", () => {
            resetRemote();
            if (socket.active) {
                setStatus("reconnecting");
                setError("Connection lost. Reconnecting…");
            } else {
                fail("Meeting disconnected. Rejoin with your invitation.");
            }
        });
        socket.on("connect_error", err => {
            if (!joined || !socket.active) fail(err.message || "Unable to connect to the meeting.");
        });
        socket.io.on("reconnect_failed", () => fail("Could not reconnect. Rejoin with your invitation."));
        socket.connect();
    }, [meetingCode, dispose, resetRemote]);

    const sendMessage = useCallback((message, callback) => {
        const socket = socketRef.current;
        if (!socket?.connected) {
            callback?.("Not connected to the meeting.");
            return;
        }
        socket.timeout(5000).emit("chat-message", message, (err, result) => {
            callback?.(err || !result?.ok ? result?.message || "Message could not be sent." : null);
        });
    }, []);

    const leave = useCallback(() => {
        dispose();
        resetRemote();
        setStatus("lobby");
    }, [dispose, resetRemote]);

    return { status, error, displayName, socketId, messages, users, cameraStates, videos, connect, leave, sendMessage };
}
