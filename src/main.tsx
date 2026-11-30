import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Defer and batch ResizeObserver callbacks to the next animation frame so
// React Flow's dimension observers never lose entries or trigger Chromium's
// "ResizeObserver loop completed with undelivered notifications" error.
if (typeof window !== 'undefined' && typeof window.ResizeObserver !== 'undefined') {
  const NativeResizeObserver = window.ResizeObserver;
  window.ResizeObserver = class SafeResizeObserver extends NativeResizeObserver {
    private rafId: number | null = null;
    private pendingEntries = new Map<Element, ResizeObserverEntry>();

    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        for (const entry of entries) {
          this.pendingEntries.set(entry.target, entry);
        }
        if (this.rafId === null) {
          this.rafId = window.requestAnimationFrame(() => {
            this.rafId = null;
            const batch = Array.from(this.pendingEntries.values());
            this.pendingEntries.clear();
            if (batch.length > 0) {
              callback(batch, observer);
            }
          });
        }
      });
    }

    override unobserve(target: Element): void {
      this.pendingEntries.delete(target);
      super.unobserve(target);
    }

    override disconnect(): void {
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.pendingEntries.clear();
      super.disconnect();
    }
  };
}

createRoot(document.getElementById('root')!).render(<App />);
