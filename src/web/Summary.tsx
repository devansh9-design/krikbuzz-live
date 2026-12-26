import { useId, useMemo } from 'react';
import type { Ball } from '../shared/types.js';
import { BallMarks } from './Score.js';
import { Column, rate, Sum } from './Scorecard.js';
import { summaryOf } from './summary-of.js';

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Who is batting and bowling, and how the innings is going. Not a live region: it changes with every ball. */
export function Summary({ balls }: { balls: readonly Ball[] }) {
  // The Live and Replay views each have one.
  const id = useId();
  const summary = useMemo(() => summaryOf(balls), [balls]);
  if (!summary) return null;
  const { batters, bowlers, partnership, lastWicket, lastFive, recent, chase } = summary;
  return (
    <section aria-labelledby={id} className="panel summary">
      <h3 id={id}>Match summary</h3>
      {chase && (
        <p className="chase">
          <strong>
            Need {count(chase.runs, 'run')} from {count(chase.balls, 'ball')}
          </strong>
          , required rate {chase.requiredRate.toFixed(2)}
        </p>
      )}
      {batters.length > 0 && (
        <table className="batters">
          <caption className="hidden">Current batters</caption>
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
            {batters.map(({ line, facesNext }) => (
              <tr key={line?.player ?? 'new'}>
                <th scope="row" className="name" colSpan={line ? undefined : 6}>
                  {line?.player ?? 'New batter coming in'}
                  {facesNext && (
                    <>
                      <span aria-hidden="true">*</span>
                      <span className="hidden">, faces next</span>
                    </>
                  )}
                </th>
                {line && (
                  <>
                    <td>
                      <strong>{line.runs}</strong>
                    </td>
                    <td>{line.balls}</td>
                    <td>{line.fours}</td>
                    <td>{line.sixes}</td>
                    <td>{rate(line.strikeRate)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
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
                  {player} <span className="muted">{index === 0 ? 'current' : 'previous'}</span>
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
      {(partnership || lastWicket || lastFive) && (
        <dl className="sums">
          {partnership && (
            <Sum label="Partnership">
              <strong>{partnership.runs}</strong> ({count(partnership.balls, 'ball')})
            </Sum>
          )}
          {lastWicket && (
            <Sum label="Last wicket">
              {lastWicket.player} {lastWicket.howOut}{' '}
              <strong>
                {lastWicket.runs} ({lastWicket.balls})
              </strong>
              , {lastWicket.score}/{lastWicket.wicket} in {lastWicket.overs} overs
            </Sum>
          )}
          {lastFive && (
            <Sum label="Last 5 overs">
              <strong>{count(lastFive.runs, 'run')}</strong>, {count(lastFive.wickets, 'wicket')}
            </Sum>
          )}
        </dl>
      )}
      {recent.length > 0 && (
        <div>
          <h4>Recent</h4>
          <ol className="recent">
            {recent.map((over) => (
              <li key={over[0]!.over}>
                <span className="muted">Over {over[0]!.over}</span>
                <BallMarks balls={over} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
