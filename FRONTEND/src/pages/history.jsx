import { useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, IconButton, Typography } from "@mui/material";
import HomeIcon from "@mui/icons-material/Home";
import { AuthContext } from "../contexts/AuthContext.jsx";

export default function History() {
    const { getHistoryOfUser } = useContext(AuthContext);
    const [meetings, setMeetings] = useState([]);
    const [error, setError] = useState("");
    const navigate = useNavigate();

    useEffect(() => {
        let active = true;
        getHistoryOfUser().then(history => {
            if (active) setMeetings(history);
        }).catch(() => {
            if (active) setError("Could not load your meeting history.");
        });
        return () => { active = false; };
    }, [getHistoryOfUser]);

    return (
        <div>
            <IconButton aria-label="Home" onClick={() => navigate("/home")}><HomeIcon /></IconButton>
            {error && <p role="alert">{error}</p>}
            {meetings.map(meeting => (
                <Card key={meeting._id} variant="outlined">
                    <CardContent>
                        <Typography gutterBottom color="text.secondary">Code: {meeting.meetingCode}</Typography>
                        <Typography color="text.secondary">Date: {new Date(meeting.date).toLocaleDateString("en-GB")}</Typography>
                    </CardContent>
                </Card>
            ))}
        </div>
    );
}
