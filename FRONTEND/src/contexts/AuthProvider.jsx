import { useNavigate } from "react-router-dom";
import axios from "axios";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthContext } from "./AuthContext.jsx";
import { SERVER_URL } from "../utils/serverConfig.js";



const client = axios.create({
    baseURL: `${SERVER_URL}/api/v1/users`,
    withCredentials: true,
});

export function AuthProvider({ children }) {
    const [userData, setUserData] = useState(undefined);
    const revision = useRef(0);
    const navigate = useNavigate();

    useEffect(() => {
        const controller = new AbortController();
        const initialRevision = revision.current;
        // Older builds used persistent bearer tokens; the server now issues HttpOnly sessions.
        localStorage.removeItem("token");
        client.get("/session", { signal: controller.signal }).then(response => {
            if (!controller.signal.aborted && revision.current === initialRevision) {
                setUserData(response.data.user);
            }
        }).catch(() => {
            if (!controller.signal.aborted && revision.current === initialRevision) setUserData(null);
        });
        return () => controller.abort();
    }, []);

    const authenticatedRequest = useCallback(async request => {
        try {
            return await request();
        } catch (error) {
            if (error.response?.status === 401) {
                revision.current++;
                setUserData(null);
            }
            throw error;
        }
    }, []);

    const handleRegister = async (name, username, password) => {
        const response = await client.post("/register", { name, username, password });
        return response.data.message;
    };

    const handleLogin = async (username, password) => {
        const response = await client.post("/login", { username, password });
        revision.current++;
        setUserData(response.data.user);
        navigate("/home");
    };

    const handleLogout = async () => {
        await client.post("/logout");
        revision.current++;
        setUserData(null);
        navigate("/auth");
    };

    const getHistoryOfUser = useCallback(async () => {
        const response = await authenticatedRequest(() => client.get("/get_all_activity"));
        return response.data;
    }, [authenticatedRequest]);

    const createMeeting = async () => {
        const response = await authenticatedRequest(() => client.post("/meetings"));
        return response.data.meetingCode;
    };

    return (
        <AuthContext.Provider value={{
            userData, handleRegister, handleLogin, handleLogout, getHistoryOfUser, createMeeting,
        }}>
            {children}
        </AuthContext.Provider>
    );
}
