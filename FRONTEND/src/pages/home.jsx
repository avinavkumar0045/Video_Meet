import React, { useContext, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthContext } from '../contexts/AuthContext';
import styles from '../styles/home.module.css';
import { Video, Hash, Bell, LogOut, History } from 'lucide-react';

export default function HomeComponent() {
    let navigate = useNavigate();
    const [meetingCode, setMeetingCode] = useState(""); 
    const [showJoinInput, setShowJoinInput] = useState(false);
    
    const { createMeeting, handleLogout } = useContext(AuthContext);
    const [error, setError] = useState("");
    const [creating, setCreating] = useState(false);

    const handleJoinVideoCall = () => {
        const code = meetingCode.trim();
        if (!/^[A-Za-z0-9_-]{22}$/.test(code)) {
            setError("Enter the complete meeting invitation code.");
            return;
        }
        navigate(`/${code}`);
    };

    const handleCreateVideoCall = async () => {
        if (creating) return;
        setCreating(true);
        setError("");
        try {
            const code = await createMeeting();
            navigate(`/${code}`);
        } catch (error) {
            setError(error.response?.data?.message || "Could not create a meeting. Please try again.");
        } finally {
            setCreating(false);
        }
    };

    const logout = async () => {
        try {
            await handleLogout();
        } catch {
            setError("Could not sign out. Please try again.");
        }
    };

    return (
        <div className={styles.container}>
            <nav className={styles.nav}>
                <div className={styles.logo} onClick={() => navigate("/")} style={{cursor: "pointer"}}>
                    <span style={{ color: '#FF9933' }}>Mann </span>
                    <span style={{ color: '#FFFFFF' }}>Ki </span>
                    <span style={{ color: '#138808' }}>Baat</span>
                </div>

                <div className={styles.navActions}>
                    <button className={styles.iconBtn} onClick={() => navigate("/history")} title="History">
                        <History size={22} />
                    </button>
                    <button className={styles.iconBtn} title="Notifications">
                        <Bell size={22} />
                    </button>
                    <button className={styles.iconBtn} onClick={logout} title="Logout">
                        <LogOut size={22} />
                    </button>
                    <button className={styles.avatar} onClick={() => navigate("/profile")}>
                        U
                    </button>
                </div>
            </nav>

            <main className={styles.main}>
                <div className={styles.greeting}>
                    <p>Good evening,</p>
                    <h1>Welcome Back 👋</h1>
                    <p className={styles.subtitle}>Ready to connect? Start a meeting or join with a code.</p>
                </div>

                {error && <p role="alert">{error}</p>}
                <div className={styles.actionCards}>
                    <div className={`${styles.card} ${styles.startCard}`} onClick={handleCreateVideoCall}>
                        <div className={styles.startIcon}>
                            <Video size={24} />
                        </div>
                        <div>
                            <h3 className={styles.cardTitle}>{creating ? "Creating meeting…" : "Start a Meeting"}</h3>
                            <p className={styles.cardDesc}>Create a new meeting instantly</p>
                        </div>
                    </div>

                    <div className={`${styles.card} ${styles.joinCard}`} onClick={() => setShowJoinInput(true)}>
                        <div className={styles.joinIcon}>
                            <Hash size={24} />
                        </div>
                        <div>
                            <h3 className={styles.cardTitle}>Join with Code</h3>
                            <p className={styles.cardDesc}>Enter a meeting code to join</p>
                        </div>
                        
                        {showJoinInput && (
                            <div className={styles.joinInputGroup} onClick={(e) => e.stopPropagation()}>
                                <input 
                                    type="text" 
                                    className={styles.joinInput} 
                                    placeholder="Meeting invitation code"
                                    value={meetingCode}
                                    onChange={(e) => setMeetingCode(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && handleJoinVideoCall()}
                                    autoFocus
                                />
                                <button className={styles.joinBtn} onClick={handleJoinVideoCall}>
                                    Join
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </main>
        </div>
    );
}
