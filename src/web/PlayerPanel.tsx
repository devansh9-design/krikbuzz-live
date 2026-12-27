import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Ball } from '../shared/types.js';
import { playerFigures, type OverRuns } from './player-figures.js';
import { rate } from './Scorecard.js';

/** Opens a player's figures. Null in Replay, where the names stay plain text. */
const OpenPlayer = createContext<((player: string) => void) | null>(null);

/** A name that opens that player's figures, inside a PlayerPanel. */
export function PlayerName({ name }: { name: string }) {
  const open = useContext(OpenPlayer);
  if (!open) return name;
  return (
    <button type="button" className="player-name" aria-haspopup="dialog" onClick={() => open(name)}>
      {name}
    </button>
  );
}

/** Its children's player names open a panel with figures worked out from `balls`, so it needs no connection. */
export function PlayerPanel({ balls, children }: { balls: readonly Ball[]; children: ReactNode }) {
  const [player, setPlayer] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  /** The name that was pressed. */
  const opener = useRef<Element | null>(null);
  // The next match may start while the panel is open. It keeps the figures it was opened for.
  const own = useRef(balls);
  if (player === null || balls[0]?.seq === own.current[0]?.seq) own.current = balls;
  const open = useRef((name: string) => {
    opener.current = document.activeElement;
    setPlayer(name);
  }).current;

  useEffect(() => {
    if (player === null) return;
    const panel = dialog.current!;
    panel.showModal();
    // Back can change the view. A hidden view's panel would still block the page.
    const close = () => panel.close();
    window.addEventListener('hashchange', close);
    return () => window.removeEventListener('hashchange', close);
  }, [player]);

  function closed(): void {
    const name = opener.current;
    setPlayer(null);
    // A batter who got out meanwhile has left the board, and Back may have changed the view.
    if (name instanceof HTMLElement && name.checkVisibility()) name.focus();
    else document.querySelector<HTMLElement>('.view:not([hidden]) h2')!.focus();
  }

  return (
    <OpenPlayer value={open}>
      {children}
      <dialog ref={dialog} className="player-panel" aria-labelledby={player === null ? undefined : 'player-panel-title'} onClose={closed}>
        {player !== null && <Figures player={player} balls={own.current} onClose={() => dialog.current!.close()} />}
      </dialog>
    </OpenPlayer>
  );
}

/** Not a live region: it changes with every ball. */
function Figures({ player, balls, onClose }: { player: string; balls: readonly Ball[]; onClose(): void }) {
  const { batting, bowling } = useMemo(() => playerFigures(balls, player), [balls, player]);
  return (
    <>
      <div className="head">
        <h2 id="player-panel-title">{player}</h2>
        <button type="button" className="other" onClick={onClose}>
          Close
        </button>
      </div>
      {batting && (
        <section aria-label="Batting">
          <h3>Batting</h3>
          <p>{batting.howOut ?? 'not out'}</p>
          <dl className="figures">
            <Figure label="Runs" value={batting.runs} />
            <Figure label="Balls" value={batting.balls} />
            <Figure label="4s" value={batting.fours} />
            <Figure label="6s" value={batting.sixes} />
            <Figure label="Strike rate" value={rate(batting.strikeRate)} />
            <Figure label="Dot balls" value={batting.dots} />
          </dl>
          <Overs overs={batting.byOver} none="No ball faced yet." />
        </section>
      )}
      {bowling && (
        <section aria-label="Bowling">
          <h3>Bowling</h3>
          <dl className="figures bowling">
            <Figure label="Overs" value={bowling.overs} />
            <Figure label="Maidens" value={bowling.maidens} />
            <Figure label="Runs" value={bowling.runs} />
            <Figure label="Wickets" value={bowling.wickets} />
            <Figure label="Economy" value={rate(bowling.economy)} />
            <Figure label="Dot balls" value={bowling.dots} />
            <Figure label="Wides" value={bowling.wides} />
            <Figure label="No-balls" value={bowling.noBalls} />
          </dl>
          <Overs overs={bowling.byOver} none="No ball bowled yet." />
        </section>
      )}
      {!batting && !bowling && <p>No figures in this match yet.</p>}
    </>
  );
}

function Figure({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="tile">{value}</dd>
    </div>
  );
}

function Overs({ overs, none }: { overs: OverRuns[]; none: string }) {
  return (
    <>
      <h4>Runs by over</h4>
      {overs.length === 0 ? (
        <p>{none}</p>
      ) : (
        <ol className="by-over">
          {overs.map(({ over, runs }) => (
            <li key={over}>
              <span className="muted">Over {over}</span>{' '}
              <span className="tile">
                {runs}
                <span className="hidden"> {runs === 1 ? 'run' : 'runs'}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
