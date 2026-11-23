import { create } from 'zustand'

interface UiState {
  sidebarOpen: boolean
  openSidebar: () => void
  closeSidebar: () => void
}

/** Shared by Header (toggle) and Sidebar (mobile drawer). */
export const useUiStore = create<UiState>((set) => ({
  sidebarOpen: false,
  openSidebar: () => set({ sidebarOpen: true }),
  closeSidebar: () => set({ sidebarOpen: false }),
}))
