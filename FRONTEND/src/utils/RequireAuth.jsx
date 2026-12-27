import { useContext } from "react";
import { Navigate } from "react-router-dom";
import { AuthContext } from "../contexts/AuthContext.jsx";

export default function RequireAuth({ children }) {
    const { userData } = useContext(AuthContext);
    if (userData === undefined) return <p role="status">Checking session…</p>;
    if (userData === null) return <Navigate to="/auth" replace />;
    return children;
}
