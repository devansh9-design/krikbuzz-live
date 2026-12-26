import { useMemo, type ReactNode } from 'react';
import { scorecardOf, type Extras, type InningsCard } from '../shared/scorecard.js';
import type { FeedView } from './feed.js';

const NAMES = { 1: 'First innings', 2: 'Second innings' } as const;

export function Scorecard({ view: { match, balls } }: { view: FeedView }) {
  const cards = useMemo(() => scorecardOf(balls), [balls]);
  if (cards.length === 0) return <p>No ball has been bowled in this match yet. The scorecard starts with the first one.</p>;
  return (
    <>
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
    </>
  );
}

function Innings({ card: { innings, battingTeam, batting, extras, total, fallOfWickets, bowling } }: { card: InningsCard }) {
  return (
    <section aria-labelledby={`innings-${innings}`} className="panel">
      <h3 id={`innings-${innings}`}>
        {NAMES[innings]}: {battingTeam}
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
                {player} <span className="muted">{howOut ?? 'not out'}</span>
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
          <strong>
            {total.runs}/{total.wickets}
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
                {score}/{wicket}
              </strong>{' '}
              {player}, {overs} overs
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
            <Column short="R" full="Runs" />
            <Column short="W" full="Wickets" />
            <Column short="Econ" full="Economy" />
          </tr>
        </thead>
        <tbody>
          {bowling.map(({ player, overs, runs, wickets, economy }) => (
            <tr key={player}>
              <th scope="row" className="name">{player}</th>
              <td>{overs}</td>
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
function Column({ short, full }: { short: string; full: string }) {
  return (
    <th scope="col">
      <span aria-hidden="true">{short}</span>
      <span className="hidden">{full}</span>
    </th>
  );
}

function Sum({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const rate = (value: number | null) => value?.toFixed(2) ?? '-';

/** Such as "(wides 3, byes 1)". */
function detailsOf({ wides, noBalls, byes, legByes }: Extras): string {
  const parts = Object.entries({ wides, 'no-balls': noBalls, byes, 'leg-byes': legByes })
    .filter(([, runs]) => runs > 0)
    .map(([name, runs]) => `${name} ${runs}`);
  return parts.length === 0 ? '' : `(${parts.join(', ')})`;
}
