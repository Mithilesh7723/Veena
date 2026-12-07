type BackHandler = () => boolean;

interface RegisteredHandler {
  handler: BackHandler;
  priority: number;
}

const handlers: RegisteredHandler[] = [];
const countListeners = new Set<(count: number) => void>();

function notifyCount() {
  const count = handlers.length;
  countListeners.forEach((cb) => cb(count));
}

export function subscribeBackHandlerCount(cb: (count: number) => void): () => void {
  countListeners.add(cb);
  cb(handlers.length);
  return () => countListeners.delete(cb);
}

/**
 * Register a back button / edge swipe handler.
 * Higher priority runs before lower priority; within the same priority, LIFO order applies.
 * Default priority 10 (tab sub-sheets); inner modal sub-views use 50-100.
 */
export function registerBackHandler(handler: BackHandler, priority = 10): () => void {
  const entry: RegisteredHandler = { handler, priority };
  handlers.push(entry);
  notifyCount();
  return () => {
    const idx = handlers.indexOf(entry);
    if (idx !== -1) {
      handlers.splice(idx, 1);
      notifyCount();
    }
  };
}

export function handleBackGesture(minPriority = -Infinity, maxPriority = Infinity): boolean {
  const eligible = handlers
    .map((entry, idx) => ({ ...entry, idx }))
    .filter((entry) => entry.priority >= minPriority && entry.priority <= maxPriority)
    .sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : b.idx - a.idx));

  for (const item of eligible) {
    try {
      if (item.handler()) {
        return true;
      }
    } catch (e) {
      console.warn('Error in back handler', e);
    }
  }
  return false;
}
