type Handler = (payload: unknown) => void;

class EventBusImpl {
  private handlers = new Map<string, Set<Handler>>();

  on(event: string, handler: Handler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => { set.delete(handler); };
  }

  emit(event: string, payload: unknown): void {
    const set = this.handlers.get(event);
    if (set) {
      for (const h of set) {
        try { h(payload); } catch { /* logged elsewhere */ }
      }
    }
  }

  removeAll(): void {
    this.handlers.clear();
  }
}

export const eventBus = new EventBusImpl();
export type EventBus = EventBusImpl;
