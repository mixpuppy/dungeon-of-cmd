import type { RoomService } from './rooms';

/** Default timeout check interval: short enough for 1-minute turn timers. */
export const TICK_MS = 5_000;

/** Periodically resolve rooms whose turn deadline has passed. Returns a stop function. */
export function startScheduler(rooms: RoomService, onError: (e: unknown) => void, ms = TICK_MS): () => void {
  const timer = setInterval(() => {
    try {
      rooms.tick();
    } catch (e) {
      onError(e);
    }
  }, ms);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Old room cleanup interval. */
export const PRUNE_MS = 60 * 60 * 1000;

/** Periodically run the old room cleanup. Returns a stop function. */
export function startPruner(prune: () => void, onError: (e: unknown) => void, ms = PRUNE_MS): () => void {
  const timer = setInterval(() => {
    try {
      prune();
    } catch (e) {
      onError(e);
    }
  }, ms);
  timer.unref?.();
  return () => clearInterval(timer);
}
