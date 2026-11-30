import React, { useEffect, useRef, useState } from 'react'
import io from "socket.io-client";
import  styles from "../styles/videoComponent.module.css";
import {Box,Badge, TextField, Stack, Button, IconButton } from '@mui/material';

import VideocamIcon from '@mui/icons-material/Videocam';
import VideocamOffIcon from '@mui/icons-material/VideocamOff';
// import { Box, TextField, Stack, Button } from '@mui/material';
import { SocialDistance } from '@mui/icons-material';
import CallEndIcon from '@mui/icons-material/CallEnd'
import MicIcon from '@mui/icons-material/Mic'
import MicOffIcon from '@mui/icons-material/MicOff'
import ScreenShareIcon from '@mui/icons-material/ScreenShare';
import StopScreenShareIcon from '@mui/icons-material/StopScreenShare'
import ChatIcon from '@mui/icons-material/Chat';
import VideocamOffRoundedIcon from '@mui/icons-material/VideocamOffRounded';
import PanToolIcon from '@mui/icons-material/PanTool';
import { useNavigate } from 'react-router-dom';
import { SignRecognizer } from '../utils/signRecognizer.js';

const server_url = "http://localhost:8000";

var connections = {};

const peerConfigConnections  = {
    "iceServers":[
        {"urls": "stun:stun.l.google.com:19302"}
    ]
}

export default function VideoMeetComponent() {

    var socketRef = useRef();
    let socketIdRef = useRef();

    let localVideoRef = useRef();

    let [videoAvailable , setVideoAvailable] = useState(true); // if available hardware wise

    let [audioAvailable , setAudioAvailable] = useState(true); // if available hardware wise

    let[video , setVideo] = useState([]); // video on offf

    let[audio , setAudio] = useState(); // audio on off
    let[screen, setScreen] = useState(); // sereensharing on off

    let [showModal  , setModal] = useState(true); // some pop us and all
    let showModalRef = useRef(true); /* Added: Ref to track modal state accurately inside socket listeners */

    let [screenAvailable , setScreenAvailable] = useState();

    let[messages, setMessages] = useState([]); // messages jo aayenge

    let[message , setMessage] = useState(""); /// jo likhenge

    /* Changed: Replaced hardcoded message counter with a simple boolean unread dot */
    let[hasUnread , setHasUnread] = useState(false);

    let[askForUsername , setAskForUsername] = useState(true);

    let[username , setUsername] = useState("");

    let [remoteUsers, setRemoteUsers] = useState({});
    let [remoteCameraStates, setRemoteCameraStates] = useState({});

    /* AI Sign Language Feature state */
    let [aiEnabled, setAiEnabled] = useState(false);
    let [aiLoading, setAiLoading] = useState(false);
    let [aiStatus, setAiStatus] = useState({ state: "off", bufferProgress: 0 });
    let [detectedGesture, setDetectedGesture] = useState("");
    let [sentenceWords, setSentenceWords] = useState([]);
    const recognizerRef = useRef(null);
    const skeletonCanvasRef = useRef(null);

    const videoRef  = useRef([]);

    let[videos , setVideos] = useState([]);

    const getPermissions = async() =>{
        try{
            const videoPermission = await navigator.mediaDevices.getUserMedia({video : true});

            if(videoPermission){
                setVideoAvailable(true);
                console.log("Video Permission Granted");
            }else{
                setVideoAvailable(false);
                console.log("Video Permission denied");
            }

            const audioPermission = await navigator.mediaDevices.getUserMedia({audio : true});

            if(audioPermission){
                setAudioAvailable(true);
                console.log("Audio Permission granted");
            }else{
                setAudioAvailable(false);
                console.log("Audio Permission denied");
            }
            if(navigator.mediaDevices.getDisplayMedia){
                setScreenAvailable(true);
            }else{
                setScreenAvailable(false);
            }

            if(audioAvailable || videoAvailable){
                const userMediaStream = await navigator.mediaDevices.getUserMedia({video:videoAvailable , audio : audioAvailable});

                if(userMediaStream){
                    window.localStream = userMediaStream;
                    if(localVideoRef.current){
                        localVideoRef.current.srcObject = userMediaStream;
                    }

                }
            }

        } catch(err){
            console.log(err);

        }
    }

    useEffect(() =>{
        console.log("Hello");
        getPermissions();

    } , [])

    let getUserMediaSuccess = (stream) =>{
        try{
            window.localStream.getTracks().forEach(track=> track.stop())

        }catch(e){
            console.log(e)
        }

        window.localStream= stream;
        localVideoRef.current.srcObject= stream;


        for(let id in connections){
            if(id == socketIdRef.current) continue 

            connections[id].addStream(window.localStream)

            connections[id].createOffer().then((description)=>{
                console.log(description)
                connections[id].setLocalDescription(description)
                .then(()=>{
                    socketRef.current.emit("signal", id , JSON.stringify({"sdp" : connections[id].localDescription}))
                })
                .catch(e => console.log(e))
            })
        }

        stream.getTracks().forEach(track => track.onended = () =>{
            setVideo(false) ; // keep in same order only
            setAudio(false);

            try{
                let tracks = localVideoRef.current.srcObject.getTracks()
                tracks.forEach(track => track.stop())

            }catch(e) { console.log(e)}

            // Todo blackSilence
            let blackSilence = (...args) => new MediaStream([black(...args), silence()]);
            window.localStream = blackSilence();
            localVideoRef.current.srcObject = window.localStream

            for(let id in connections){
                connections[id].addStream (window.localStream)
                connections[id].createOffer().then ((description)=>{
                    connections[id].setLocalDescription(description)
                    .then(()=>{
                        socketRef.current.emit("signal", id , JSON.stringify({"sdp":connections[id].localDescription}))
                    })
                    .catch(e => console.log(e));
                })
            }
        })
    }

    let silence = () =>{
        let ctx = new AudioContext()
        let oscillator = ctx.createOscillator();

        let dst = oscillator.connect(ctx.createMediaStreamDestination());

        oscillator.start();
        ctx.resume();
        return Object.assign(dst.stream.getAudioTracks()[0] ,{ enabled : false})

    }

    let black = ({width = 640, height = 480} = {}) =>{
        let canvas = Object.assign(document.createElement("canvas"), {width , height});

        canvas.getContext('2d').fillRect(0,0,width ,height);

        let stream = canvas.captureStream();
        return Object.assign(stream.getVideoTracks()[0], {enabled : false})
    }
    

    let getUserMedia = () => {
        if((video && videoAvailable ) || (audio && audioAvailable)){
            navigator.mediaDevices.getUserMedia({video : video, audio : audio})
            .then(getUserMediaSuccess) // responsible for stoping the stream if I stoped it and send only the audio stream and vice versa
            .then((stream)=>{})
            .catch((e)=> console.log(e))
        }else{
            try{
                let tracks = localVideoRef.current.srcObject.getTracks();
                tracks.forEach(tracks => tracks.stop());
            } catch(e){}
        }
    }
    useEffect(() =>{
        if(video !== undefined && audio !== undefined){
            getUserMedia();
            console.log("SET STATE HAS ", video , audio);
        }
    } , [audio , video] )

    let gotMessageFromServer= (fromId , message)=>{
        var signal = JSON.parse(message)

        if(fromId !== socketIdRef.current){
            if(signal.sdp){
                connections[fromId].setRemoteDescription(new RTCSessionDescription(signal.sdp)).then(()=>{
                    if(signal.sdp.type === "offer"){
                        connections[fromId].createAnswer().then((description)=> {
                            connections[fromId].setLocalDescription(description).then(()=>{
                                socketRef.current.emit("signal", fromId , JSON.stringify({"sdp": connections[fromId].localDescription}))
                            }).catch(e => console.log(e))
                        }).catch(e => console.log(e))
                    }
                }).catch(e => console.log(e))
            }

            if(signal.ice){
                connections[fromId].addIceCandidate(new RTCIceCandidate(signal.ice)).catch(e => console.log(e))
            }
        }
    }

    let addMessage = (data, sender, socketIdSender ) =>{
        
        setMessages((prevMessages)=>[
            ...prevMessages,
            {sender: sender, data :data}
        ])       
        if(socketIdSender !== socketIdRef.current){
            /* Changed: Only show the unread dot if the chat panel is currently closed */
            if(!showModalRef.current) {
                setHasUnread(true);
            }
        }
    }

    let connectToSocketServer = () =>{
        socketRef.current = io.connect(server_url, {secure : false})
        socketRef.current.on('signal',gotMessageFromServer);

        socketRef.current.on("connect", ()=>{
            socketRef.current.emit("join-call", window.location.href, username, videoAvailable)
            socketIdRef.current = socketRef.current.id

            socketRef.current.on("chat-message",addMessage)

            socketRef.current.on("user-left", (id)=>{
                setVideos((videos)=>videos.filter((video)=>video.socketId !== id))
            })

            socketRef.current.on("update-camera-state", (id, isVideoOn) => {
                setRemoteCameraStates(prev => ({ ...prev, [id]: isVideoOn }));
            });

            socketRef.current.on("user-joined", (id , clients, usersDict, cameraDict)=>{
                if(usersDict) setRemoteUsers(usersDict);
                if(cameraDict) setRemoteCameraStates(cameraDict);

                clients.forEach((socketListId)=>{

                    connections[socketListId] = new RTCPeerConnection(peerConfigConnections) // for connection

                    connections[socketListId].onicecandidate = function(event) { // ice = interactive connection protocol
                        if(event.candidate != null ){
                            socketRef.current.emit("signal", socketListId , JSON.stringify({'ice': event.candidate}))
                        }
                    }

                    connections[socketListId].onaddstream = (event) =>{
                        console.log("BEFORE:", videoRef.current);
                        console.log("FINDING ID: ", socketListId);
                        let videoExists = videoRef.current.find(video => video.socketId === socketListId);

                        if(videoExists){
                            console.log("FOUND EXISTING");

                             // Update the stream of the existing video
                            setVideos(videos => {
                                const updatedVideos = videos.map(video =>
                                    video.socketId == socketListId ? { ...video, stream : event.stream} : video // give new stream else video
                                );
                                videoRef.current = updatedVideos; // new videos 
                                return updatedVideos;
                            });

                        } else{

                            console.log("CREATING NEW");
                            let newVideo = {
                                socketId : socketListId,
                                stream : event.stream,
                                autoPlay: true,
                                playsInLine: true,
                            };
                            setVideos(videos =>{
                                const updatedVideos = [...videos , newVideo];
                                videoRef.current = updatedVideos;
                                return updatedVideos;
                            });
                        }
                    };

                    if((window.localStream !== undefined) && (window.localStream !== null)){
                        connections[socketListId].addStream(window.localStream);
                    } else{
                        // BLACKSILENCE

                        let blackSilence = (...args) => new MediaStream([black(...args), silence()]);
                        window.localStream = blackSilence();
                        connections[socketListId].addStream(window.localStream);
                    }
                })

                if(id === socketIdRef.current){
                    for(let id2 in connections ){
                        if(id2 === socketIdRef.current) continue // apne hi sath kya connection banana

                        try{
                            connections[id2] .addStream(window.localStream);
                        } catch(e){ }

                        connections[id2].createOffer().then((description)=>{
                            connections[id2].setLocalDescription(description)
                            .then(() =>{
                                socketRef.current.emit("signal", id2 , JSON.stringify({"sdp":connections[id2].localDescription}))
                            })
                            .catch(e => console.log(e));
                            
                        })
                    }
                }
            })    
        })


    }

    let getMedia = ()=>{
        setVideo(videoAvailable);
        setAudio(audioAvailable);
        connectToSocketServer();
    }

    let routeTo = useNavigate();


    let connect = () => {
        setAskForUsername(false);
        getMedia();
    }

    let handleVideo = () =>{
        const newState = !video;
        setVideo(newState);
        socketRef.current.emit("camera-toggle", newState);
    }

    let handleAudio = ()=>{
        setAudio(!audio);
    }

    let getDisplayMediaSuccess = (stream) =>{
        try{
            window.localStream.getTracks().forEach(track => track.stop())
        } catch(e){console.log(e)}

        window.localStream= stream;
        localVideoRef.current.srcObject = stream;

        for(let id in connections){
            if(id === socketIdRef.current) continue;

            connections[id].addStream(window.localStream)
            connections[id].createOffer().then((description)=>[
                connections[id].setLocalDescription(description)
                .then(() =>{
                    socketRef.current.emit("signal",id ,JSON.stringify({"sdp":connections[id].localDescription}))
                })
                .catch(e => console.log(e))
            ])
        }
        stream.getTracks().forEach(track => track.onended = () =>{
            setScreen(false) ; // keep in same order only
            

            try{
                let tracks = localVideoRef.current.srcObject.getTracks()
                tracks.forEach(track => track.stop())

            }catch(e) { console.log(e)}

            // Todo blackSilence
            let blackSilence = (...args) => new MediaStream([black(...args), silence()]);
            window.localStream = blackSilence();
            localVideoRef.current.srcObject = window.localStream;

            getUserMedia();
        })
    }

    let getDisplayMedia = () =>{
        if(screen){
            if(navigator.mediaDevices.getDisplayMedia){
                navigator.mediaDevices.getDisplayMedia({video:true , audio:true} )
                .then(getDisplayMediaSuccess)
                .then((stream) => {})
                .catch((e)=> console.log(e))
            }
        }
    }

    useEffect(()=>{
        if(screen !== undefined){
            getDisplayMedia();

        }
    },[screen])

    let handleScreen = () =>{
        setScreen(!screen)
    }

    let handleChat = () =>{
        let newState = !showModal;
        setModal(newState);
        showModalRef.current = newState; /* Changed: Keep ref in sync for the socket listener */
        if(newState) setHasUnread(false); /* Changed: Clear the unread dot when opening chat */
    }

    let sendMessage = () =>{
        socketRef.current.emit("chat-message" , message , username);
        setMessage("");
    }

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

    /* AI Sign Language Toggle: initializes SignRecognizer on first use, starts/stops prediction loop */
    let handleAiToggle = async () => {
        if (aiLoading) return;
        if (!aiEnabled) {
            setAiLoading(true);
            try {
                if (!recognizerRef.current) {
                    recognizerRef.current = new SignRecognizer(
                        (gesture) => {
                            const formatted = gesture.replace("_", " ").toUpperCase();
                            setDetectedGesture(gesture);
                            if (window.gestureTimeout) clearTimeout(window.gestureTimeout);
                            window.gestureTimeout = setTimeout(() => setDetectedGesture(""), 3000);

                            // Append to live Sentence Builder (auto-clears after 6s pause)
                            setSentenceWords(prev => [...prev.slice(-7), formatted]);
                            if (window.sentenceTimeout) clearTimeout(window.sentenceTimeout);
                            window.sentenceTimeout = setTimeout(() => setSentenceWords([]), 6000);

                            socketRef.current.emit("chat-message", `[AI Sign]: ${formatted}`, username);
                        },
                        {
                            onStatusChange: (status) => setAiStatus(status),
                            onLandmarks: (landmarks) => drawHandSkeleton(landmarks)
                        }
                    );
                    await recognizerRef.current.initialize();
                }
                recognizerRef.current.start(localVideoRef.current);
                setAiEnabled(true);
            } catch (err) {
                console.error("Failed to initialize AI SignRecognizer:", err);
                setAiStatus({ state: "off", bufferProgress: 0 });
            } finally {
                setAiLoading(false);
            }
        } else {
            if (recognizerRef.current) recognizerRef.current.stop();
            drawHandSkeleton(null);
            setAiEnabled(false);
            setAiStatus({ state: "off", bufferProgress: 0 });
            setDetectedGesture("");
        }
    };

    let handleEndCall = ()=>{
        try{
            let tracks =  localVideoRef.current.srcObject.getTracks();
            tracks.forEach(track => track.stop())
        }catch (e){}
            window.location.href = "/home"


        
    }

    return (
        <div>
            {askForUsername === true? 
              <div className={styles.lobbyContainer}>
                <div className={styles.lobbyBox}>
                    <div>
                        <video className={styles.lobbyVideoPreview} ref={localVideoRef} autoPlay muted></video>
                    </div>
                    <div className={styles.lobbyForm}>
                        <h2>Join Lobby</h2>
                        <input
                            type="text"
                            placeholder="Enter your name"
                            value={username}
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
                        <button className="btn-primary" onClick={connect} style={{width: "100%"}}>
                            Connect
                        </button>
                    </div>
                </div>
              </div> : 
                  
                  <div className={styles.meetVideoContainer}>


                    {showModal ? <div className={styles.chatRoom}>
                        <div className={styles.chatContainer}> 
                        <h1>Chat</h1>

                        <div className={styles.chattingDisplay}>
                            { messages.length > 0 ? messages.map((item ,index)=>{
                                const isOwn = item.sender === username;
                                return (
                                    <div className={`${styles.chatMessage} ${isOwn ? styles.ownMessage : ''}`} key={index}>
                                        <p className={styles.sender}>{item.sender}</p>
                                        <p className={styles.text}>{item.data}</p>
                                    </div>
                                )
                            }) : <p style={{color: "var(--text-muted)", fontSize: "14px"}}>No messages yet</p>}
                        </div>


                        <div className={styles.chattingArea}>
                          <input 
                              type="text"
                              value={message}
                              onChange={(e) => setMessage(e.target.value)}
                              placeholder="Type a message..."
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
                        <IconButton  onClick={handleVideo} style={{ color: "white"}}>
                            {(video === true)? <VideocamIcon/> : <VideocamOffIcon/>}
                        </IconButton>
                        <IconButton   onClick={handleEndCall} style={{ color: "red"}}>
                            <CallEndIcon /> 
                        </IconButton>
                        <IconButton  onClick={handleAudio} style={{ color: "white"}}>
                            {(audio === true)? <MicIcon/> : <MicOffIcon/>}
                        </IconButton>
                        <IconButton
                            onClick={handleAiToggle}
                            disabled={aiLoading}
                            style={{ color: aiEnabled ? "#35E878" : aiLoading ? "#60A5FA" : "white" }}
                            title={aiLoading ? "Loading AI Model..." : "Toggle Sign Language AI"}
                        >
                            <PanToolIcon />
                        </IconButton>

                        {screenAvailable === true ? // if screen share
                        <IconButton onClick={handleScreen} style={{ color: "white"}}>
                            {screen === true ? <ScreenShareIcon></ScreenShareIcon> : <StopScreenShareIcon></StopScreenShareIcon>}
                        </IconButton> : <></>}

                        <Badge color="error" variant="dot" invisible={!hasUnread}>
                            <IconButton onClick={handleChat} style={{ color : "white"}}>
                                <ChatIcon/>
                            </IconButton>
                        </Badge>

                    </div>

                    <div className={styles.conferenceView}>
                        
                        <div className={styles.videoWrapper}>
                            <video ref={localVideoRef} autoPlay muted></video>
                            <canvas ref={skeletonCanvasRef} className={styles.skeletonCanvas}></canvas>
                            {(aiLoading || aiEnabled) && (
                                <div className={styles.aiStatusPill}>
                                    <span className={`${styles.aiStatusDot} ${aiStatus.state === "tracking" ? styles.aiDotActive : aiStatus.state === "buffering" ? styles.aiDotBuffering : ""}`}></span>
                                    {aiLoading
                                        ? "Loading AI..."
                                        : aiStatus.state === "buffering"
                                            ? `Buffering (${aiStatus.frames || 0}/30)`
                                            : aiStatus.state === "tracking"
                                                ? "AI Tracking"
                                                : "Show Hand"}
                                </div>
                            )}
                            <div className={styles.nameOverlay}>{username} (You)</div>
                            {sentenceWords.length > 0 && (
                                <div className={styles.sentenceBar}>
                                    {sentenceWords.join(" • ")}
                                </div>
                            )}
                            {detectedGesture && <div className={styles.aiOverlay}>{detectedGesture.replace("_", " ").toUpperCase()}</div>}
                            {!video && <div className={styles.cameraOffOverlay}><VideocamOffRoundedIcon /></div>}
                        </div>

                        {videos.map((videoObj)=>(
                                <div key={videoObj.socketId} className={styles.videoWrapper}>
                                    <video 
                                        data-socket = {videoObj.socketId}
                                        ref={ref=>{
                                            if(ref && videoObj.stream){
                                                ref.srcObject = videoObj.stream;
                                            }
                                        }}
                                        autoPlay
                                        >
                                    </video>
                                    <div className={styles.nameOverlay}>{remoteUsers[videoObj.socketId] || videoObj.socketId}</div>
                                    {remoteCameraStates[videoObj.socketId] === false && <div className={styles.cameraOffOverlay}><VideocamOffRoundedIcon /></div>}
                                </div>
                        ))}
                    </div>
                  </div>
            
             }
        </div>
    )  
}
