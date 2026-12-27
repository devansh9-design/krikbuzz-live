import { useId } from 'react';
import type { Ball } from '../shared/types.js';
import { PlayerName } from './PlayerPanel.js';
import { BallMarks, count, RunsFor, type Figures, type Score } from './Score.js';
import { Column, rate, Sum } from './Scorecard.js';

/**
 * What the board, the rates and the over above it leave out, so no figure is on screen twice.
 * Not a live region: it changes with every ball.
 */
export function Summary({ match, figures: { summary }, latest, previousResult = null }: {
  match: Score;
  figures: Figures;
  latest: Ball | null;
  previousResult?: string | null;
}) {
  // The Live and Replay views each have one.
  const id = useId();
  const { bowlers = [], lastWicket, lastFive, recent = [] } = summary ?? {};
  // The latest over has its own tiles.
  const earlier = recent.filter((over) => over[0]!.over !== latest?.over);
  return (
    <section aria-labelledby={id} className="panel summary">
      <h3 id={id}>Match summary</h3>
      {bowlers.length > 0 && (
        <table className="bowlers">
          <caption className="hidden">Current and previous bowler</caption>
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
            {bowlers.map(({ player, overs, maidens, runs, wickets, economy }, index) => (
              <tr key={player}>
                <th scope="row" className="name">
                  <PlayerName name={player} /> <span className="muted">{index === 0 ? 'current' : 'previous'}</span>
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
      )}
      {(lastWicket || lastFive) && (
        <dl className="sums">
          {lastWicket && (
            // The board has the runs, under "Last out".
            <Sum label="Last wicket">
              <PlayerName key={lastWicket.player} name={lastWicket.player} /> {lastWicket.howOut}, off {count(lastWicket.balls, 'ball')},{' '}
              <RunsFor runs={lastWicket.score} wickets={lastWicket.wicket} /> in {lastWicket.overs} overs
            </Sum>
          )}
          {lastFive && (
            <Sum label="Last 5 overs">
              <strong>{count(lastFive.runs, 'run')}</strong>, {count(lastFive.wickets, 'wicket')}
            </Sum>
          )}
        </dl>
      )}
      {earlier.length > 0 && (
        <div>
          <h4>Recent balls</h4>
          <ol className="recent">
            {earlier.map((over) => (
              <li key={over[0]!.over}>
                <span className="muted">Over {over[0]!.over}</span>
                <BallMarks balls={over} />
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="muted">
        <p>
          {match.team1} v {match.team2}
          {match.venue && `, ${match.venue}`}
        </p>
        {previousResult && <p>Previous match: {previousResult}</p>}
      </div>
    </section>
  );
}
