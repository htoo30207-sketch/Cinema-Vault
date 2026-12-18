import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "../components/layout/Layout";
import MovieDetailPage from "../pages/Detail/MovieDetailPage";
import SearchPage from "../pages/Search/SearchPage";
import WatchPage from "../pages/Watch/WatchPage";
import ProfilePage from "../pages/Profile/ProfilePage";
import StudioPage from "../pages/Studio/StudioPage";
import AIRecapTimelineStudio from "../pages/Studio/AIRecapTimelineStudio";
import AdminPage from "../pages/Admin/AdminPage";

export default function AppRouter() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<StudioPage />} />
        <Route path="/studio" element={<StudioPage />} />
        <Route path="/studio/timeline" element={<AIRecapTimelineStudio />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/library" element={<Navigate to="/search" replace />} />
        <Route path="/movie/:slug" element={<MovieDetailPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/watch/:slug" element={<WatchPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
