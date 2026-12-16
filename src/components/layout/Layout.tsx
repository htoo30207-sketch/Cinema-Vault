import type { ReactNode } from "react";
import Header from "./Header";
import BottomNav from "./BottomNav";
export default function Layout({ children }: { children: ReactNode }) {
  return <div className="cv-app-shell"><Header/><main className="cv-main">{children}</main><BottomNav/></div>;
}