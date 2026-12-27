import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { chatLength, cleanChatText, isBlank, MAX_CHAT_LENGTH } from '../shared/chat.js';
import type { ChatMessage } from '../shared/types.js';
import { AiNotice } from './AiNotice.js';
import { codeOf, messageOf, retryAfterOf, sendChat } from './api.js';
import type { ChatState } from './chat-feed.js';
import { LoadError } from './LoadError.js';
import { getSession, subscribe } from './session.js';

export function Chat({ chat: { messages, error }, matchId, isShown, onRetry, onSent }: {
  chat: ChatState;
  matchId: string;
  isShown: boolean;
  onRetry(): void;
  onSent(message: ChatMessage): void;
}) {
  const session = useSyncExternalStore(subscribe, getSession);
  // Kept here, so that a login that expires while sending doesn't lose the text.
  const [draft, setDraft] = useState('');
  return (
    <>
      {!messages && !error && <p role="status">Loading chat…</p>}
      {error && <LoadError text={error} onRetry={onRetry} />}
      <div className="columns">
        {messages && <Messages messages={messages} isShown={isShown} />}
        <div className="column">
          {session ? (
            <ChatForm draft={draft} setDraft={setDraft} matchId={matchId} onSent={onSent} />
          ) : (
            <p>Log in at the top of the page to chat.</p>
          )}
          <AiNotice id="chat-notice" what="Messages" />
        </div>
      </div>
    </>
  );
}

/** Within this many pixels of the end, the reader counts as being at the bottom. */
const NEAR_BOTTOM_PX = 24;

export function Messages({ messages, isShown = true }: { messages: ChatMessage[]; isShown?: boolean }) {
  const list = useRef<HTMLDivElement>(null);
  /** The list's full height before the newest messages were added. */
  const heightBefore = useRef(0);

  useLayoutEffect(() => {
    // A hidden list has no size. Opening the view then shows the newest messages.
    if (!isShown) {
      heightBefore.current = 0;
      return;
    }
    const box = list.current!;
    // Measured now, because a scroll event can arrive later than a message.
    const wasAtBottom = heightBefore.current - box.scrollTop - box.clientHeight <= NEAR_BOTTOM_PX;
    if (wasAtBottom) box.scrollTop = box.scrollHeight;
    heightBefore.current = box.scrollHeight;
  }, [messages, isShown]);

  return (
    // It scrolls, so it must be reachable by keyboard.
    <div ref={list} className="messages" role="log" aria-label="Chat messages" tabIndex={0}>
      {messages.length === 0 && <p>No messages yet. Say hello!</p>}
      {messages.map(({ id, userName, text, createdAt }) => (
        // React shows text as it is, so HTML in a message is never run.
        <p key={id}>
          <strong dir="auto">{userName}</strong>{' '}
          <time dateTime={createdAt}>{timeOf(createdAt)}</time>
          <span className="text" dir="auto">{text}</span>
        </p>
      ))}
    </div>
  );
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

type Problem = { kind: 'message'; text: string } | { kind: 'too_fast'; seconds: number };

function ChatForm({ draft, setDraft, matchId, onSent }: {
  draft: string;
  setDraft(text: string): void;
  matchId: string;
  onSent(message: ChatMessage): void;
}) {
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** Seconds until the next message may be sent. */
  const [wait, setWait] = useState(0);
  const length = chatLength(draft);
  const isTooLong = length > MAX_CHAT_LENGTH;
  const cannotSend = isSending || wait > 0 || isTooLong || isBlank(draft);

  useEffect(() => {
    if (wait === 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (cannotSend) return;
    setIsSending(true);
    setProblem(null);
    try {
      onSent(await sendChat(window.location.origin, matchId, cleanChatText(draft)));
      setDraft('');
    } catch (error) {
      if (codeOf(error) === 'rate_limited') {
        const seconds = retryAfterOf(error) ?? 10;
        setWait(seconds);
        setProblem({ kind: 'too_fast', seconds });
      } else if (codeOf(error) === 'message_blocked') {
        setProblem({ kind: 'message', text: `${messageOf(error)} Nobody else can see it. You can change it and try again.` });
      } else {
        setProblem({ kind: 'message', text: `Not sent. ${messageOf(error)}` });
      }
    } finally {
      setIsSending(false);
    }
  }

  return (
    <form className="chat-form" onSubmit={submit} aria-busy={isSending}>
      <label>
        Message
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          // Not disabled, which would lose the focus.
          readOnly={isSending}
          autoComplete="off"
          enterKeyHint="send"
          aria-invalid={isTooLong}
          aria-describedby="chat-count chat-notice"
        />
      </label>
      <div className="actions">
        <span id="chat-count" className={isTooLong ? 'error' : 'muted'}>
          {length}/{MAX_CHAT_LENGTH} characters{isTooLong && ', too long'}
        </span>
        <button type="submit" aria-disabled={cannotSend}>
          {isSending ? 'Sending…' : 'Send'}
        </button>
      </div>
      <p role="status" className="hidden">{isSending && 'Sending'}</p>
      {problem?.kind === 'message' && <p className="error" role="alert">{problem.text}</p>}
      {problem?.kind === 'too_fast' && (
        <p className="error" role="alert">
          You are sending messages too fast.{' '}
          {/* Read out once, not every second. */}
          <span className="hidden">Wait {problem.seconds} seconds.</span>
          <span aria-hidden="true">{wait > 0 ? `Wait ${wait} s.` : 'You can send again now.'}</span>
        </p>
      )}
    </form>
  );
}
