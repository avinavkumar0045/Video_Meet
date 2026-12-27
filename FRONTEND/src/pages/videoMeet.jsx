import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { Badge, IconButton } from "@mui/material";
import VideocamIcon from "@mui/icons-material/Videocam";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import CallEndIcon from "@mui/icons-material/CallEnd";
import MicIcon from "@mui/icons-material/Mic";
import MicOffIcon from "@mui/icons-material/MicOff";
import ScreenShareIcon from "@mui/icons-material/ScreenShare";
import StopScreenShareIcon from "@mui/icons-material/StopScreenShare";
import ChatIcon from "@mui/icons-material/Chat";
import VideocamOffRoundedIcon from "@mui/icons-material/VideocamOffRounded";
import PanToolIcon from "@mui/icons-material/PanTool";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import { useParams } from "react-router-dom";
import { AuthContext } from "../contexts/AuthContext.jsx";
import { useMeetingMedia } from "../hooks/useMeetingMedia.js";
import { useMeetingSession } from "../hooks/useMeetingSession.js";
import styles from "../styles/videoComponent.module.css";

function StreamVideo({ stream, muted = false }) {
    const ref = useRef(null);
    useEffect(() => {
        if (ref.current) ref.current.srcObject = stream;
    }, [stream]);
    return <video ref={ref} autoPlay playsInline muted={muted} />;
}

export default function VideoMeetComponent() {
    const { url: meetingCode } = useParams();
    const { userData } = useContext(AuthContext);
    const media = useMeetingMedia(meetingCode);
    const session = useMeetingSession(meetingCode, media.tracks);
    const [username, setUsername] = useState("");
    const [inviteStatus, setInviteStatus] = useState("");
    const [localError, setLocalError] = useState("");
    const [showModal, setModal] = useState(true);
    const [hasUnread, setHasUnread] = useState(false);
    const [message, setMessage] = useState("");
    const [chatError, setChatError] = useState("");
    const [aiEnabled, setAiEnabled] = useState(false);
    const [aiLoading, setAiLoading] = useState(false);
    const [aiStatus, setAiStatus] = useState({ state: "off", bufferProgress: 0 });
    const [aiMetrics, setAiMetrics] = useState(null);
    const [aiDiagnostics] = useState(() => new URLSearchParams(window.location.search).get("aiDebug") === "1");
    const [detectedGesture, setDetectedGesture] = useState("");
    const [sentenceWords, setSentenceWords] = useState([]);
    const [captionsEnabled, setCaptionsEnabled] = useState(true);
    const [captionHistory, setCaptionHistory] = useState([]);
    const [showCaptions, setShowCaptions] = useState(true);
    const captionsEnabledRef = useRef(true);
    const localVideoRef = useRef(null);
    const skeletonCanvasRef = useRef(null);
    const recognizerRef = useRef(null);
    const gestureTimeout = useRef(null);
    const sentenceTimeout = useRef(null);
    const aiGeneration = useRef(0);
    const sendRef = useRef(session.sendMessage);
    const statusRef = useRef(session.status);
    const isLobby = !["connected", "reconnecting"].includes(session.status);
    const joining = session.status === "joining";
    const joinError = localError || session.error || media.error;
    const { stop: stopMedia } = media;

    useEffect(() => {
        if (localVideoRef.current) localVideoRef.current.srcObject = media.cameraStream;
    }, [media.cameraStream, isLobby]);

    useEffect(() => {
        sendRef.current = session.sendMessage;
        statusRef.current = session.status;
    }, [session.sendMessage, session.status]);

    useEffect(() => {
        if (session.status === "failed") stopMedia();
    }, [session.status, stopMedia]);

    useEffect(() => {
        const last = session.messages.at(-1);
        if (showModal) setHasUnread(false);
        else if (last && last.socketId !== session.socketId) setHasUnread(true);
    }, [showModal, session.messages, session.socketId]);

    const stopAi = useCallback(() => {
        aiGeneration.current++;
        recognizerRef.current?.dispose();
        recognizerRef.current = null;
        clearTimeout(gestureTimeout.current);
        clearTimeout(sentenceTimeout.current);
        setAiEnabled(false);
        setAiLoading(false);
        setDetectedGesture("");
        setSentenceWords([]);
        setAiStatus({ state: "off", bufferProgress: 0 });
        setAiMetrics(null);
    }, []);

    useEffect(() => {
        if (!media.cameraOn || session.status !== "connected") stopAi();
    }, [media.cameraOn, session.status, stopAi]);

    useEffect(() => () => {
        aiGeneration.current++;
        clearTimeout(gestureTimeout.current);
        clearTimeout(sentenceTimeout.current);
        recognizerRef.current?.dispose();
        recognizerRef.current = null;
    }, []);

    const connect = async () => {
        if (joining || userData === undefined || !media.ready) return;
        if (!/^[A-Za-z0-9_-]{22}$/.test(meetingCode || "")) {
            setLocalError("Meeting code is invalid or expired. Ask the host for an invitation.");
            return;
        }
        if (!userData && !username.trim()) {
            setLocalError("Enter your guest name.");
            return;
        }
        setLocalError("");
        if (session.status === "failed") await media.prepare();
        session.connect(username);
    };

    const handleChat = () => setModal(previous => !previous);

    const sendMessage = () => {
        if (!message.trim()) return;
        const outgoing = message;
        session.sendMessage(outgoing, error => {
            setChatError(error || "");
            if (!error) setMessage(current => current === outgoing ? "" : current);
        });
    };

    /* Lightweight 2D canvas renderer for MediaPipe 21-point hand skeletons (supports 1 or 2 hands) */
    const drawHandSkeleton = (handsList) => {
        const canvas = skeletonCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        const videoEl = localVideoRef.current;
        if (videoEl && videoEl.videoWidth && videoEl.videoHeight) {
            if (canvas.width !== videoEl.videoWidth || canvas.height !== videoEl.videoHeight) {
                canvas.width = videoEl.videoWidth;
                canvas.height = videoEl.videoHeight;
            }
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (!handsList || handsList.length === 0) return;

        const connections = [
            [0,1],[1,2],[2,3],[3,4],
            [0,5],[5,6],[6,7],[7,8],
            [5,9],[9,10],[10,11],[11,12],
            [9,13],[13,14],[14,15],[15,16],
            [13,17],[17,18],[18,19],[19,20],[0,17]
        ];

        handsList.forEach((landmarks, handIdx) => {
            ctx.strokeStyle = handIdx === 0 ? "rgba(79, 124, 255, 0.85)" : "rgba(124, 92, 255, 0.85)";
            ctx.lineWidth = 2.5;
            connections.forEach(([i, j]) => {
                const p1 = landmarks[i];
                const p2 = landmarks[j];
                ctx.beginPath();
                ctx.moveTo(p1.x * canvas.width, p1.y * canvas.height);
                ctx.lineTo(p2.x * canvas.width, p2.y * canvas.height);
                ctx.stroke();
            });

            ctx.fillStyle = "#35E878";
            landmarks.forEach((pt) => {
                ctx.beginPath();
                ctx.arc(pt.x * canvas.width, pt.y * canvas.height, 4, 0, Math.PI * 2);
                ctx.fill();
            });
        });
    };

    const handleAiToggle = async () => {
        if (aiLoading || !media.cameraOn || session.status !== "connected") return;
        if (aiEnabled) {
            stopAi();
            return;
        }

        const generation = ++aiGeneration.current;
        setAiLoading(true);
        let recognizer = recognizerRef.current;
        try {
            if (!recognizer) {
                const { SignRecognizer } = await import("../utils/signRecognizer.js");
                if (generation !== aiGeneration.current) return;
                const parameters = new URLSearchParams(window.location.search);
                recognizer = new SignRecognizer(gesture => {
                    if (statusRef.current !== "connected" || generation !== aiGeneration.current) return;
                    const formatted = gesture.replace("_", " ").toUpperCase();
                    setDetectedGesture(gesture);
                    clearTimeout(gestureTimeout.current);
                    gestureTimeout.current = setTimeout(() => setDetectedGesture(""), 3000);
                    setSentenceWords(previous => [...previous.slice(-7), formatted]);
                    setCaptionHistory(previous => [
                        ...previous.slice(-99),
                        { id: crypto.randomUUID(), text: formatted, createdAt: Date.now() },
                    ]);
                    clearTimeout(sentenceTimeout.current);
                    sentenceTimeout.current = setTimeout(() => setSentenceWords([]), 6000);
                    if (captionsEnabledRef.current) sendRef.current(`[AI Sign]: ${formatted}`, error => setChatError(error || ""));
                }, {
                    onStatusChange: status => {
                        if (generation === aiGeneration.current) setAiStatus(status);
                    },
                    onLandmarks: drawHandSkeleton,
                    onMetrics: aiDiagnostics ? setAiMetrics : null,
                    backend: parameters.get("aiBackend") === "cpu" ? "cpu" : "auto",
                    execution: parameters.get("aiExecution") === "main" ? "main" : "auto",
                });
                recognizerRef.current = recognizer;
            }
            await recognizer.initialize();
            if (generation !== aiGeneration.current) return;
            recognizer.start(localVideoRef.current);
            setAiEnabled(true);
        } catch {
            recognizer?.dispose();
            if (recognizerRef.current === recognizer) recognizerRef.current = null;
            if (generation === aiGeneration.current) setLocalError("Could not initialize sign recognition.");
        } finally {
            if (generation === aiGeneration.current) setAiLoading(false);
        }
    };

    const copyInvite = async () => {
        try {
            await navigator.clipboard.writeText(`${window.location.origin}/${meetingCode}`);
            setInviteStatus("Invitation link copied.");
        } catch {
            setInviteStatus("Copy the invitation from the browser address bar.");
        }
    };

    const handleEndCall = () => {
        session.leave();
        stopAi();
        stopMedia();
        window.location.href = userData ? "/home" : "/";
    };

    return (
        <div>
            {isLobby ?
              <div className={styles.lobbyContainer}>
                <div className={styles.lobbyBox}>
                    <div>
                        <video className={styles.lobbyVideoPreview} ref={localVideoRef} autoPlay muted playsInline></video>
                    </div>
                    <div className={styles.lobbyForm}>
                        <h2>Join Lobby</h2>
                        <input
                            aria-label="Your display name"
                            type="text"
                            placeholder="Enter your name"
                            value={userData ? userData.name : username}
                            readOnly={Boolean(userData)}
                            maxLength={80}
                            onChange={e => setUsername(e.target.value)}
                            style={{
                                width: "100%",
                                height: "52px",
                                background: "var(--surface-primary)",
                                border: "1px solid var(--border-primary)",
                                borderRadius: "var(--radius-md)",
                                padding: "0 16px",
                                color: "var(--text-primary)",
                                fontSize: "15px",
                                outline: "none"
                            }}
                            onFocus={(e) => { e.target.style.borderColor = "var(--brand-blue)" }}
                            onBlur={(e) => { e.target.style.borderColor = "var(--border-primary)" }}
                        />
                        {/^[A-Za-z0-9_-]{22}$/.test(meetingCode || "") && (
                            <button className="btn-secondary" onClick={copyInvite}>Copy invitation link</button>
                        )}
                        {inviteStatus && <p role="status" aria-live="polite">{inviteStatus}</p>}
                        {joinError && <p role="alert">{joinError}</p>}
                        <button className="btn-primary" onClick={connect} disabled={joining || userData === undefined || !media.ready} style={{width: "100%"}}>
                            {joining ? "Connecting…" : !media.ready ? "Preparing devices…" : "Connect"}
                        </button>
                    </div>
                </div>
              </div> : 
                  
                  <div className={styles.meetVideoContainer}>


                    {showModal ? <div className={styles.chatRoom}>
                        <div className={styles.chatContainer}> 
                        <h1>Chat</h1>
                        <p className={styles.captionPrivacy}>AI captions are estimates. Confirm important messages with the signer.</p>

                        <div className={styles.chattingDisplay}>
                        <fieldset className={styles.captionSettings}>
                            <legend>Sign captions</legend>
                            <label><input type="checkbox" checked={captionsEnabled} onChange={event => {
                                captionsEnabledRef.current = event.target.checked;
                                setCaptionsEnabled(event.target.checked);
                            }} /> Add new recognized signs to meeting chat</label>
                            <button type="button" onClick={() => setCaptionHistory([])}>Clear local caption history</button>
                            <button type="button" onClick={() => setShowCaptions(value => !value)} aria-expanded={showCaptions} aria-controls="sign-caption-history">{showCaptions ? "Hide" : "Show"} caption history</button>
                            {showCaptions && <ol id="sign-caption-history" aria-label="Recent recognized signs">
                                {captionHistory.map(caption => <li key={caption.id}><time dateTime={new Date(caption.createdAt).toISOString()}>{new Date(caption.createdAt).toLocaleTimeString()}</time> {caption.text}</li>)}
                            </ol>}
                        </fieldset>

                        { session.messages.length > 0 ? session.messages.map((item ,index)=>{
                                const isOwn = item.socketId === session.socketId;
                                return (
                                    <div className={`${styles.chatMessage} ${isOwn ? styles.ownMessage : ''}`} key={index}>
                                        <p className={styles.sender}>{item.sender}</p>
                                        <p className={styles.text}>{item.data}</p>
                                    </div>
                                )
                            }) : <p style={{color: "var(--text-muted)", fontSize: "14px"}}>No messages yet</p>}
                        </div>


                        {chatError && <p role="alert">{chatError}</p>}
                        <div className={styles.chattingArea}>
                        <input
                            aria-label="Message to the meeting"
                              type="text"
                              value={message}
                              onChange={(e) => setMessage(e.target.value)}
                              placeholder="Type a message..."
                              maxLength={2000}
                              onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                              style={{
                                  flexGrow: 1,
                                  background: "transparent",
                                  border: "none",
                                  color: "var(--text-primary)",
                                  fontSize: "14px",
                                  outline: "none"
                              }}
                          />
                          <button 
                              onClick={sendMessage}
                              style={{
                                  background: "var(--brand-purple)",
                                  color: "white",
                                  border: "none",
                                  borderRadius: "var(--radius-sm)",
                                  padding: "6px 12px",
                                  fontWeight: "600",
                                  cursor: "pointer"
                              }}
                          >Send</button>
                        </div>

                        </div>

                    </div> : <></>}

                    <div className={styles.buttonContainers}>
                        <IconButton onClick={copyInvite} title={inviteStatus || "Copy invitation link"}
                            aria-label="Copy invitation link" style={{ color: "white" }}>
                            <ContentCopyIcon />
                        </IconButton>
                        <IconButton  onClick={media.toggleCamera} aria-label={media.cameraOn ? "Turn camera off" : "Turn camera on"} style={{ color: "white"}}>
                            {media.cameraOn? <VideocamIcon/> : <VideocamOffIcon/>}
                        </IconButton>
                        <IconButton onClick={handleEndCall} aria-label="Leave meeting" style={{ color: "red"}}>
                            <CallEndIcon /> 
                        </IconButton>
                        <IconButton  onClick={media.toggleMicrophone} aria-label={media.audioOn ? "Mute microphone" : "Unmute microphone"} style={{ color: "white"}}>
                            {media.audioOn? <MicIcon/> : <MicOffIcon/>}
                        </IconButton>
                        <IconButton
                            onClick={handleAiToggle}
                            aria-label={aiEnabled ? "Turn off sign recognition" : "Turn on sign recognition"}
                            aria-pressed={aiEnabled}
                            disabled={aiLoading || !media.cameraOn || session.status !== "connected"}
                            style={{ color: aiEnabled ? "#35E878" : aiLoading ? "#60A5FA" : "white" }}
                            title={aiLoading ? "Loading AI Model..." : "Toggle Sign Language AI"}
                        >
                            <PanToolIcon />
                        </IconButton>

                        {media.screenAvailable ? // if screen share
                        <IconButton onClick={media.toggleScreen} aria-label={media.screenOn ? "Stop screen sharing" : "Share screen"} style={{ color: "white"}}>
                            {media.screenOn ? <StopScreenShareIcon /> : <ScreenShareIcon />}
                        </IconButton> : <></>}

                        <Badge color="error" variant="dot" invisible={!hasUnread}>
                            <IconButton onClick={handleChat} aria-label={showModal ? "Close meeting chat" : "Open meeting chat"}>
                                <ChatIcon/>
                            </IconButton>
                        </Badge>

                    </div>

                    <div className={styles.conferenceView}>
                        
                        <div className={styles.videoWrapper}>
                            <video ref={localVideoRef} autoPlay muted playsInline></video>
                            <canvas ref={skeletonCanvasRef} className={styles.skeletonCanvas}></canvas>
                            {(aiLoading || aiEnabled) && (
                                <div className={styles.aiStatusPill} role="status" aria-live="polite">
                                    <span className={`${styles.aiStatusDot} ${aiStatus.state === "tracking" ? styles.aiDotActive : aiStatus.state === "buffering" ? styles.aiDotBuffering : ""}`}></span>
                                    {aiLoading
                                        ? "Loading AI..."
                                        : aiStatus.state === "buffering"
                                            ? `Buffering (${aiStatus.frames || 0}/30)`
                                            : aiStatus.state === "tracking"
                                                ? "AI Tracking"
                                                : aiStatus.state === "error" ? "AI unavailable" : "Show Hand"}
                                </div>
                            )}
                            <div className={styles.nameOverlay}>{session.displayName} (You)</div>
                            {aiDiagnostics && aiMetrics && (
                                <details style={{ position: "absolute", top: 48, left: 8, zIndex: 4, background: "#101820", padding: 8 }}>
                                    <summary>AI performance (local diagnostics)</summary>
                                    <pre style={{ fontSize: 11, maxHeight: 220, overflow: "auto" }}>{JSON.stringify(aiMetrics, null, 2)}</pre>
                                </details>
                            )}
                            {sentenceWords.length > 0 && (
                                <div className={styles.sentenceBar}>
                                    {sentenceWords.join(" • ")}
                                </div>
                            )}
                            {detectedGesture && <div className={styles.aiOverlay} role="status" aria-live="polite">{detectedGesture.replace("_", " ").toUpperCase()}</div>}
                            {!media.cameraOn && <div className={styles.cameraOffOverlay}><VideocamOffRoundedIcon /></div>}
                        </div>

                        {media.screenOn && (
                            <div className={styles.videoWrapper}>
                                <StreamVideo stream={media.screenStream} muted />
                                <div className={styles.nameOverlay}>Your screen (sharing)</div>
                            </div>
                        )}

                        {session.videos.map((videoObj)=>(
                                <div key={videoObj.socketId} className={styles.videoWrapper}>
                                    <StreamVideo stream={videoObj.stream} />
                                    <div className={styles.nameOverlay}>{session.users[videoObj.socketId] || videoObj.socketId}</div>
                                    {session.cameraStates[videoObj.socketId] === false && <div className={styles.cameraOffOverlay}><VideocamOffRoundedIcon /></div>}
                                </div>
                        ))}
                    </div>
                  </div>
            
             }
        </div>
    )  
}
