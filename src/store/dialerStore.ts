import { create } from 'zustand'

interface DialerState {
  queue: string[]
  addToQueue: (leadId: string) => boolean
  addManyToQueue: (leadIds: string[]) => number
  removeFromQueue: (leadId: string) => void
  clearQueue: () => void
}

export const useDialerStore = create<DialerState>((set, get) => ({
  queue: [],
  addToQueue: (leadId) => {
    if (get().queue.includes(leadId)) return false
    set((s) => ({ queue: [...s.queue, leadId] }))
    return true
  },
  addManyToQueue: (leadIds) => {
    const existing = new Set(get().queue)
    const fresh = leadIds.filter((id) => !existing.has(id))
    if (fresh.length === 0) return 0
    set((s) => ({ queue: [...s.queue, ...fresh] }))
    return fresh.length
  },
  removeFromQueue: (leadId) => set((s) => ({ queue: s.queue.filter((id) => id !== leadId) })),
  clearQueue: () => set({ queue: [] }),
}))
