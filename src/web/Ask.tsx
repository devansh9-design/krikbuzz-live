import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { EXAMPLES } from '../shared/ask.js';
import { chatLength, cleanChatText, isBlank, MAX_CHAT_LENGTH } from '../shared/chat.js';
import { oversAfter } from '../shared/rules.js';
import type { AskResponse, Ball } from '../shared/types.js';
import { AiNotice } from './AiNotice.js';
import { askMatch, codeOf, getBallsAfter, messageOf, retryAfterOf } from './api.js';
import { getSession, subscribe } from './session.js';

export function Ask({ matchId }: { matchId: string }) {
  const session = useSyncExternalStore(subscribe, getSession);
  // Kept here, so that a login that expires meanwhile doesn't lose the text.
  const [draft, setDraft] = useState('');
  return (
    <>
      {session ? <AskForm draft={draft} setDraft={setDraft} matchId={matchId} /> : <p>Log in at the top of the page to ask about this match.</p>}
      <AiNotice id="ask-notice" what="Questions" />
    </>
  );
}

export interface Answered extends AskResponse {
  question: string;
  /** The last ball the answer includes. Null before the first ball, undefined if it couldn't be loaded. */
  ball: Ball | null | undefined;
}

/** Such as "Correct after 12.3 overs of the first innings". */
export function correctAt(ball: Ball | null | undefined): string | null {
  if (ball === undefined) return null;
  // Its match is over, so the current one has no ball yet.
  if (ball === null || ball.result) return 'Correct before the first ball';
  return `Correct after ${oversAfter(ball)} overs of the ${ball.innings === 1 ? 'first' : 'second'} innings`;
}

export function Answer({ answered: { question, answer, answerSource, refused, ball } }: { answered: Answered }) {
  const at = correctAt(ball);
  return (
    <div className="answer">
      <p className="muted" dir="auto">{question}</p>
      <p>{answer}</p>
      {!refused && (
        <p className="muted">
          <span className="source">{answerSource === 'ai' ? 'AI understood' : 'Automatic'}</span> {at}
        </p>
      )}
    </div>
  );
}

async function ask(matchId: string, question: string): Promise<Answered> {
  const { origin } = window.location;
  const response = await askMatch(origin, matchId, question);
  const { asOfSeq, refused } = response;
  if (refused) return { ...response, question, ball: undefined };
  if (asOfSeq === 0) return { ...response, question, ball: null };
  // The answer is still right without it.
  const [ball] = await getBallsAfter(origin, matchId, asOfSeq - 1, 1).catch(() => []);
  return { ...response, question, ball };
}

function AskForm({ draft, setDraft, matchId }: { draft: string; setDraft(text: string): void; matchId: string }) {
  const [isAsking, setIsAsking] = useState(false);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Seconds until the next question may be asked. */
  const [wait, setWait] = useState(0);
  const length = chatLength(draft);
  const isTooLong = length > MAX_CHAT_LENGTH;
  const isBusy = isAsking || wait > 0;
  const cannotAsk = isBusy || isTooLong || isBlank(draft);

  useEffect(() => {
    if (wait === 0) return;
    const timer = setTimeout(() => {
      setWait(wait - 1);
      if (wait === 1) setProblem(null);
    }, 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function send(question: string) {
    setIsAsking(true);
    setProblem(null);
    setAnswered(null);
    try {
      setAnswered(await ask(matchId, cleanChatText(question)));
    } catch (error) {
      const seconds = codeOf(error) === 'rate_limited' ? (retryAfterOf(error) ?? 60) : 0;
      setWait(seconds);
      setProblem(seconds > 0 ? `You are asking too fast. Wait ${seconds} seconds.` : `No answer. ${messageOf(error)}`);
    } finally {
      setIsAsking(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!cannotAsk) void send(draft);
  }

  function askExample(question: string) {
    if (isBusy) return;
    setDraft(question);
    void send(question);
  }

  return (
    <form className="ask-form columns" onSubmit={submit} aria-busy={isAsking}>
      <div className="examples" role="group" aria-label="Example questions">
        {EXAMPLES.map((question) => (
          <button key={question} type="button" className="example" aria-disabled={isBusy} onClick={() => askExample(question)}>
            {question}
          </button>
        ))}
      </div>
      <div className="column">
        <label>
          Your question
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            // Not disabled, which would lose the focus.
            readOnly={isAsking}
            autoComplete="off"
            enterKeyHint="send"
            aria-invalid={isTooLong}
            aria-describedby="ask-count ask-notice"
          />
        </label>
        <div className="actions">
          <span id="ask-count" className={isTooLong ? 'error' : 'muted'}>
            {length}/{MAX_CHAT_LENGTH} characters{isTooLong && ', too long'}
          </span>
          <button type="submit" aria-disabled={cannotAsk}>
            {isAsking ? 'Asking…' : wait > 0 ? `Wait ${wait} s` : 'Ask'}
          </button>
        </div>
        <div role="status">
          {isAsking && <p>Finding the answer…</p>}
          {answered && <Answer answered={answered} />}
        </div>
        {problem && <p className="error" role="alert">{problem}</p>}
      </div>
    </form>
  );
}
