import { createContext, useContext, type ReactNode } from "react";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { FAVORITES_STORAGE_KEY, RECENT_STORAGE_KEY } from "../utils/constants";
interface AppContextValue {
  favorites: string[];
  toggleFavorite: (movieId: string) => void;
  recent: string[];
  addRecent: (movieId: string) => void;
}
const AppContext = createContext<AppContextValue | null>(null);
export function AppProvider({ children }: { children: ReactNode }) {
  const [favorites, setFavorites] = useLocalStorage<string[]>(FAVORITES_STORAGE_KEY, []);
  const [recent, setRecent] = useLocalStorage<string[]>(RECENT_STORAGE_KEY, []);
  const value: AppContextValue = {
    favorites,
    toggleFavorite: id => setFavorites(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]),
    recent,
    addRecent: id => setRecent(current => [id, ...current.filter(item => item !== id)].slice(0, 12))
  };
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
export function useAppContext() {
  const context = useContext(AppContext);
  if (!context) throw new Error("useAppContext must be used inside AppProvider");
  return context;
}