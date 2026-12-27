import { useMemo, type ReactNode } from 'react';
import { scorecardOf, type Extras, type InningsCard } from '../shared/scorecard.js';
import { savedText } from './connection.js';
import type { FeedView } from './feed.js';
import { PlayerName, PlayerPanel } from './PlayerPanel.js';
import { RunsFor } from './Score.js';
import { viewOfSaved } from './saved.js';
import type { SavedMatch } from './storage.js';

const NAMES = { 1: 'First innings', 2: 'Second innings' } as const;

export type Choice = 'current' | 'finished';

/** The current match's scorecard, or the last finished one's. */
export function Scorecards({ view, savedAt, finished, chosen, onChoose }: {
  view: FeedView;
  /** Null when `view` is live. */
  savedAt: number | null;
  finished: SavedMatch | null;
  chosen: Choice;
  onChoose(choice: Choice): void;
}) {
  const past = chosen === 'finished' ? finished : null;
  const shown = past ? viewOfSaved(past) : view;
  const { match, latest } = shown;
  const at = past && savedAt !== null ? past.savedAt : savedAt;
  return (
    <>
      {finished && (
        <div className="choice" role="group" aria-label="Match">
          {([['current', 'Current match'], ['finished', 'Last finished match']] as const).map(([id, name]) => (
            <button key={id} type="button" className="other" aria-pressed={(past ? 'finished' : 'current') === id} onClick={() => onChoose(id)}>
              {name}
            </button>
          ))}
        </div>
      )}
      <div>
        <h3>
          {match.team1} v {match.team2}
        </h3>
        {match.venue && <p className="muted">{match.venue}</p>}
        {latest?.result && <p>{latest.result}</p>}
        {at !== null && <p className="label">Offline: saved at {savedText(at)}</p>}
      </div>
      <PlayerPanel balls={shown.balls}>
        <Scorecard view={shown} />
      </PlayerPanel>
    </>
  );
}

function Scorecard({ view: { match, balls } }: { view: FeedView }) {
  const cards = useMemo(() => scorecardOf(balls), [balls]);
  if (cards.length === 0) return <p>No ball has been bowled in this match yet. The scorecard starts with the first one.</p>;
  return (
    <div className="columns">
      {cards.map((card) => (
        <Innings key={card.innings} card={card} />
      ))}
      {cards.length === 1 && (
        <section aria-labelledby="innings-2" className="panel">
          <h3 id="innings-2">{NAMES[2]}</h3>
          <p>
            {match.currentInnings === 2
              ? `${match.battingTeam} are about to start. They need ${match.target} to win.`
              : 'Not started yet.'}
          </p>
        </section>
      )}
    </div>
  );
}

function Innings({ card: { innings, battingTeam, batting, extras, total, fallOfWickets, bowling } }: { card: InningsCard }) {
  return (
    <section aria-labelledby={`innings-${innings}`} className="panel">
      <h3 id={`innings-${innings}`} className="team">
        <span className="muted">{NAMES[innings]}<span className="hidden">:</span></span> {battingTeam}
      </h3>
      <table className="card">
        <caption>Batting</caption>
        <thead>
          <tr>
            <th scope="col" className="name">Batter</th>
            <Column short="R" full="Runs" />
            <Column short="B" full="Balls" />
            <Column short="4s" full="Fours" />
            <Column short="6s" full="Sixes" />
            <Column short="SR" full="Strike rate" />
          </tr>
        </thead>
        <tbody>
          {batting.map(({ player, runs, balls, fours, sixes, strikeRate, howOut }) => (
            <tr key={player}>
              <th scope="row" className="name">
                <PlayerName name={player} /> <span className="muted">{howOut ?? 'not out'}</span>
              </th>
              <td>
                <strong>{runs}</strong>
              </td>
              <td>{balls}</td>
              <td>{fours}</td>
              <td>{sixes}</td>
              <td>{rate(strikeRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="sums">
        <Sum label="Extras">
          <strong>{extras.total}</strong> {detailsOf(extras)}
        </Sum>
        <Sum label="Total">
          <strong className="tile">
            <RunsFor runs={total.runs} wickets={total.wickets} />
          </strong>{' '}
          ({total.overs} overs, run rate {total.runRate.toFixed(2)})
        </Sum>
      </dl>
      <h4>Fall of wickets</h4>
      {fallOfWickets.length === 0 ? (
        <p>No wicket has fallen.</p>
      ) : (
        <ol className="wickets">
          {fallOfWickets.map(({ wicket, score, player, overs }) => (
            <li key={wicket}>
              <strong>
                <RunsFor runs={score} wickets={wicket} />
              </strong>{' '}
              <PlayerName name={player} />, {overs} overs
            </li>
          ))}
        </ol>
      )}
      <table className="card">
        <caption>Bowling</caption>
        <thead>
          <tr>
            <th scope="col" className="name">Bowler</th>
            <Column short="O" full="Overs" />
            <Column short="M" full="Maidens" />
            <Column short="R" full="Runs" />
            <Column short="W" full="Wickets" />
            <Column short="Econ" full="Economy" />
          </tr>
        </thead>
        <tbody>
          {bowling.map(({ player, overs, maidens, runs, wickets, economy }) => (
            <tr key={player}>
              <th scope="row" className="name">
                <PlayerName name={player} />
              </th>
              <td>{overs}</td>
              <td>{maidens}</td>
              <td>{runs}</td>
              <td>
                <strong>{wickets}</strong>
              </td>
              <td>{rate(economy)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Short on screen, in full for a screen reader. */
export function Column({ short, full }: { short: string; full: string }) {
  return (
    <th scope="col">
      <span aria-hidden="true">{short}</span>
      <span className="hidden">{full}</span>
    </th>
  );
}

export function Sum({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export const rate = (value: number | null) => value?.toFixed(2) ?? '-';

/** Such as "(wides 3, byes 1)". */
function detailsOf({ wides, noBalls, byes, legByes }: Extras): string {
  const parts = Object.entries({ wides, 'no-balls': noBalls, byes, 'leg-byes': legByes })
    .filter(([, runs]) => runs > 0)
    .map(([name, runs]) => `${name} ${runs}`);
  return parts.length === 0 ? '' : `(${parts.join(', ')})`;
}
