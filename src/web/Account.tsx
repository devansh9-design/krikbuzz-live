import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { logIn, messageOf, signUp } from './api.js';
import { clearSession, getSession, loadSession, saveSession, subscribe } from './session.js';
import { WhoFor } from './WhoFor.js';

export function Account() {
  const session = useSyncExternalStore(subscribe, getSession);
  const area = useRef<HTMLElement>(null);

  useEffect(() => {
    loadSession();
    window.addEventListener('storage', loadSession);
    return () => window.removeEventListener('storage', loadSession);
  }, []);

  // The button just used disappears, so keyboard and screen-reader users are moved here.
  const moveFocus = () => area.current?.focus();

  return (
    <section ref={area} className="account" aria-label="Account" tabIndex={-1}>
      {session ? (
        <p className="user">
          <span>
            <strong>{session.name}</strong> ({session.role})
          </span>
          <button
            type="button"
            className="other"
            onClick={() => {
              clearSession();
              moveFocus();
            }}
          >
            Log out
          </button>
        </p>
      ) : (
        <details>
          <summary>
            Log in<span className="hidden"> or sign up</span>
          </summary>
          <AccountForm onDone={moveFocus} />
        </details>
      )}
    </section>
  );
}

function AccountForm({ onDone }: { onDone(): void }) {
  const [isNew, setIsNew] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSending) return;
    const form = new FormData(event.currentTarget);
    const text = (field: string) => String(form.get(field) ?? '');
    const login = { email: text('email'), password: text('password') };
    setIsSending(true);
    setError(null);
    try {
      const origin = window.location.origin;
      saveSession(await (isNew ? signUp(origin, { ...login, name: text('name') }) : logIn(origin, login)));
      onDone();
    } catch (problem) {
      setError(messageOf(problem));
      setIsSending(false);
    }
  }

  return (
    <form onSubmit={submit} aria-busy={isSending}>
      {isNew && (
        <label>
          Name
          <input name="name" autoComplete="name" required maxLength={50} />
        </label>
      )}
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required maxLength={254} />
      </label>
      <label>
        Password{isNew && ' (6 characters or more)'}
        <input
          name="password"
          type="password"
          autoComplete={isNew ? 'new-password' : 'current-password'}
          required
          minLength={isNew ? 6 : undefined}
          maxLength={128}
        />
      </label>
      {isNew && <WhoFor />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        {/* aria-disabled keeps the focus here while sending, which disabled would lose. */}
        <button type="submit" aria-disabled={isSending}>
          {isSending ? 'Please wait…' : isNew ? 'Sign up' : 'Log in'}
        </button>
        <button
          type="button"
          className="link"
          aria-disabled={isSending}
          onClick={() => {
            if (isSending) return;
            setIsNew(!isNew);
            setError(null);
          }}
        >
          {isNew ? 'I have an account' : 'Create an account'}
        </button>
      </div>
      <p role="status" className="hidden">
        {isSending && 'Please wait'}
      </p>
    </form>
  );
}
