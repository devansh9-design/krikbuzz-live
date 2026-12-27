import type { ReactNode } from 'react';
import type { Ball } from '../shared/types.js';
import { Commentary } from './Commentary.js';
import type { FeedView } from './feed.js';
import { PlayerPanel } from './PlayerPanel.js';
import { Board, CurrentOver, Rates, SavedBall, useFigures } from './Score.js';
import { Summary } from './Summary.js';

/** The live match, or a saved one, which has no commentary and can't be predicted. */
export function LiveView({ view: { match, balls, latest, over }, isSaved, commentary, predict }: {
  view: FeedView;
  /** What is on screen was saved earlier. */
  isSaved: boolean;
  /** Null without a live match. */
  commentary: readonly Ball[] | null;
  predict: ReactNode;
}) {
  const figures = useFigures(balls, match.currentInnings);
  return (
    <PlayerPanel balls={balls}>
      <div className="columns">
        <div className="column">
          <Board match={match} figures={figures} latest={latest} isLive={!isSaved} />
          <Rates match={match} figures={figures} />
          <CurrentOver balls={over} match={match} />
          {predict}
        </div>
        <div className="column">
          {commentary ? <Commentary balls={commentary} /> : latest && <SavedBall ball={latest} />}
          <Summary
            match={match}
            figures={figures}
            latest={latest}
            // Just after a match, the board has its result.
            previousResult={latest?.result ? null : match.lastResult}
          />
        </div>
      </div>
    </PlayerPanel>
  );
}
