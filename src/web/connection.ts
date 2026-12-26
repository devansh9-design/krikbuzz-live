import { useEffect, useState, useSyncExternalStore } from 'react';
import type { FeedState } from './feed.js';

/** How long the page may load, or try to reconnect, before it falls back to what is saved. */
const LOADING_MS = 3000;
const RECONNECTING_MS = 10_000;

function subscribe(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

/** What the device says. "Online" doesn't mean that the server can be reached. */
export const useDeviceOnline = (): boolean => useSyncExternalStore(subscribe, () => navigator.onLine);

/** True when there is no live match to follow: no connection, or a server that is still waking up. */
export function useOffline({ view, connection, error }: FeedState): boolean {
  const isDeviceOnline = useDeviceOnline();
  const isLive = connection === 'live';
  const wait = connection === 'reconnecting' ? RECONNECTING_MS : LOADING_MS;
  const [isLate, setIsLate] = useState(false);

  useEffect(() => {
    setIsLate(false);
    if (isLive) return;
    const timer = setTimeout(() => setIsLate(true), wait);
    return () => clearTimeout(timer);
  }, [isLive, wait]);

  return !isLive && (!isDeviceOnline || isLate || (view === null && error !== null));
}

/** Such as "14:32", with the date if that wasn't today. */
export function savedText(savedAt: number, now = new Date()): string {
  const date = new Date(savedAt);
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const isToday = date.toDateString() === now.toDateString();
  return isToday ? time : `${time} on ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}
