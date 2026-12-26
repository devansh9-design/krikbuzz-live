// Which view is on screen. The address decides, so links, reloads and Back work by themselves.

import { useSyncExternalStore } from 'react';

export const VIEWS = [
  { id: 'live', name: 'Live' },
  { id: 'replay', name: 'Replay' },
  { id: 'scorecard', name: 'Scorecard' },
  { id: 'predict', name: 'Predict' },
  { id: 'chat', name: 'Chat' },
  { id: 'ask', name: 'Ask' },
] as const;
export type ViewId = (typeof VIEWS)[number]['id'];

/** From a part of an address, such as "#chat". Anything else opens Live. */
export const viewOf = (hash: string): ViewId => VIEWS.find(({ id }) => `#${id}` === hash)?.id ?? 'live';

function subscribe(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export const useView = (): ViewId => useSyncExternalStore(subscribe, () => viewOf(window.location.hash));
