import { useLayoutEffect, useRef } from 'react';

/** Something that couldn't be loaded. It is tried again by itself too, except in a replay. */
export function LoadError({ text, onRetry }: { text: string; onRetry(): void }) {
  const button = useRef<HTMLButtonElement>(null);

  // Once it has loaded, this button goes. If it had the focus, the view's heading gets it.
  useLayoutEffect(() => {
    const own = button.current!;
    const heading = own.closest('.view')?.querySelector('h2');
    return () => {
      if (document.activeElement === own) heading?.focus();
    };
  }, []);

  return (
    <div className="problem">
      <p className="error" role="alert">
        {text}
      </p>
      <button ref={button} type="button" className="other" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
