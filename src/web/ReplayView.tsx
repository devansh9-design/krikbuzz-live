import { useRef, useState, type FormEvent } from 'react';
import type { Match } from '../shared/types.js';
import { Commentary } from './Commentary.js';
import { LoadError } from './LoadError.js';
import { MatchPicker } from './MatchPicker.js';
import { SPEEDS, type OverName, type Replay, type ReplayState, type Speed } from './replay.js';
import { Board, CurrentOver, Rates, useFigures } from './Score.js';
import { Summary } from './Summary.js';

interface Props {
  replay: ReplayState;
  player: Replay;
  /** The match being played live now. */
  current: Match;
  isShown: boolean;
  /** It is the match being played live now. */
  isCurrent: boolean;
  /** Starts a replay of the match being played live now. */
  onCurrent(): void;
}

/** Only its status is announced, never the balls: they are read when the user goes to them. */
export function ReplayView({ replay, player, current, isShown, isCurrent, onCurrent }: Props) {
  const { ball, score, loading, error } = replay;
  const status = useRef<HTMLParagraphElement>(null);
  const figures = useFigures(replay.played, score.currentInnings);

  return (
    <>
      <MatchPicker
        current={current}
        chosenSeq={replay.startSeq}
        isBusy={loading !== null}
        isShown={isShown}
        onCurrent={onCurrent}
        onFinished={player.choose}
      />
      <div className="replay columns">
        <div className="column">
          <p className="label">Replay: {isCurrent ? 'current match' : 'earlier match'}</p>
          {ball && <Board match={score} figures={figures} latest={ball} isLive={false} />}
          <p ref={status} role="status" className="change" tabIndex={-1}>
            {statusOf(replay)}
          </p>
          {error && (
            <LoadError
              text={error}
              onRetry={() => {
                player.retry();
                // The button that was pressed is about to go.
                status.current?.focus();
              }}
            />
          )}
          <div className="controls">
            {ball && <Controls replay={replay} player={player} />}
            <button
              type="button"
              className="other"
              aria-disabled={!replay.canGoEarlier}
              onClick={player.earlier}
            >
              {loading === 'earlier' ? 'Loading…' : 'Earlier match'}
            </button>
            {!isCurrent && (
              <button
                type="button"
                className="other"
                onClick={() => {
                  onCurrent();
                  // This button goes too.
                  status.current?.focus();
                }}
              >
                Current match
              </button>
            )}
            {replay.startSeq === 1 && <p className="muted">This is the first match. There is no earlier one.</p>}
          </div>
          {ball && <Rates match={score} figures={figures} />}
          {ball && <CurrentOver balls={replay.over} match={score} />}
        </div>
        {ball && (
          <div className="column">
            <Commentary balls={replay.recent} />
            <Summary match={score} figures={figures} latest={ball} />
          </div>
        )}
      </div>
    </>
  );
}

/** Never mentions how many balls there are, so that it stays the same while live balls join. */
function statusOf({ loading, error, ball, hasStopped, isComplete }: ReplayState): string {
  if (loading === 'match' || loading === 'chosen') return 'Loading the match…';
  if (loading === 'earlier') return 'Loading the earlier match…';
  if (!ball) return error ? '' : 'No ball has been bowled in this match yet. The first one will appear here.';
  if (!hasStopped) return '';
  return isComplete
    ? 'End of the match. The replay has stopped.'
    : 'The replay reached the latest ball and stopped. New balls join the end.';
}

function Controls({ replay, player }: Pick<Props, 'replay' | 'player'>) {
  const { position, total, isPlaying, speed } = replay;
  return (
    <>
      <p className="muted">
        Ball {position} of {total}
      </p>
      <div className="row">
        <button type="button" onClick={isPlaying ? player.pause : player.play}>
          {isPlaying ? 'Pause' : position === total ? 'Play again' : 'Play'}
        </button>
        <label>
          Speed
          <select value={speed} onChange={(event) => player.setSpeed(Number(event.target.value) as Speed)}>
            {SPEEDS.map((each) => (
              <option key={each} value={each}>
                {each}x
              </option>
            ))}
          </select>
        </label>
      </div>
      {/* Another match has other overs, so the choice starts again. */}
      <JumpForm key={replay.startSeq} overs={replay.overs} onJump={player.jumpTo} />
    </>
  );
}

/** Has its own button, so that moving through the list by keyboard doesn't move the replay. */
function JumpForm({ overs, onJump }: { overs: OverName[]; onJump: (over: OverName) => void }) {
  const [chosen, setChosen] = useState('1.1');

  function submit(event: FormEvent): void {
    event.preventDefault();
    const [innings, over] = chosen.split('.').map(Number);
    onJump({ innings: innings as OverName['innings'], over: over! });
  }

  return (
    <form onSubmit={submit}>
      <label>
        Jump to over
        <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
          {([1, 2] as const).map((innings) => {
            const own = overs.filter((each) => each.innings === innings);
            return (
              own.length > 0 && (
                <optgroup key={innings} label={innings === 1 ? 'First innings' : 'Second innings'}>
                  {own.map(({ over }) => (
                    <option key={over} value={`${innings}.${over}`}>
                      Innings {innings}, over {over}
                    </option>
                  ))}
                </optgroup>
              )
            );
          })}
        </select>
      </label>
      <button className="other" aria-label="Go to over">
        Go
      </button>
    </form>
  );
}
