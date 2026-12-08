import type { GameEngine } from '../src/games.js';

// Test-only adapter. Not a game implementation or a production scoring policy.
export const engine: GameEngine = {
  levels: [{ levelId: 'fixture-level', conditions: {} }],
  validateState: (_game, state) => Object.keys(state).every(key => key === 'completed')
    && (state.completed === undefined || typeof state.completed === 'boolean'),
  finalScore: (_game, state) => state.completed === true ? 100 : NaN,
};
