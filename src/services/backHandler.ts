type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/**
 * Register a back button / edge swipe handler.
 * Handlers are invoked in LIFO order (last registered first).
 * If a handler returns true, the back event is considered consumed.
 */
export function registerBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const idx = handlers.indexOf(handler);
    if (idx !== -1) handlers.splice(idx, 1);
  };
}

export function handleBackGesture(): boolean {
  for (let i = handlers.length - 1; i >= 0; i--) {
    try {
      if (handlers[i]()) {
        return true;
      }
    } catch (e) {
      console.warn('Error in back handler', e);
    }
  }
  return false;
}
