import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "../components/layout/Layout";
import HomePage from "../pages/Home/HomePage";
import MovieDetailPage from "../pages/Detail/MovieDetailPage";
import SearchPage from "../pages/Search/SearchPage";
import WatchPage from "../pages/Watch/WatchPage";
import ProfilePage from "../pages/Profile/ProfilePage";
import StudioPage from "../pages/Studio/StudioPage";
export default function AppRouter() {
 return <Layout><Routes><Route path="/" element={<HomePage/>}/><Route path="/movie/:slug" element={<MovieDetailPage/>}/><Route path="/search" element={<SearchPage/>}/><Route path="/watch/:slug" element={<WatchPage/>}/><Route path="/profile" element={<ProfilePage/>}/><Route path="/studio" element={<StudioPage/>}/><Route path="*" element={<Navigate to="/" replace/>}/></Routes></Layout>;
}