import { Router, type Request, type Response } from 'express';
import {
  getConfiguredPlayerRepository,
  PlayerInputError,
  type CreatePlayerInput,
  type PlayerRepository,
  type UpdatePlayerLoadoutInput,
} from '../db/repository.ts';

type RepositoryProvider = () => PlayerRepository | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readCreatePlayerInput(value: unknown): CreatePlayerInput | null {
  if (
    !isRecord(value) ||
    typeof value.callsign !== 'string' ||
    typeof value.preferredCharacter !== 'string' ||
    typeof value.preferredTactical !== 'string'
  ) {
    return null;
  }
  return {
    callsign: value.callsign,
    preferredCharacter: value.preferredCharacter,
    preferredTactical: value.preferredTactical,
  };
}

function readLoadoutInput(value: unknown): UpdatePlayerLoadoutInput | null {
  if (!isRecord(value)) return null;
  const input: UpdatePlayerLoadoutInput = {};
  if ('callsign' in value) {
    if (typeof value.callsign !== 'string') return null;
    input.callsign = value.callsign;
  }
  if ('preferredCharacter' in value) {
    if (typeof value.preferredCharacter !== 'string') return null;
    input.preferredCharacter = value.preferredCharacter;
  }
  if ('preferredTactical' in value) {
    if (typeof value.preferredTactical !== 'string') return null;
    input.preferredTactical = value.preferredTactical;
  }
  return input;
}

function readBearerToken(request: Request): string | null {
  const authorization = request.headers.authorization;
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer ([0-9a-f]{64})$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

function handleUnexpectedError(
  response: Response,
  error: unknown,
  publicMessage: string
): void {
  console.error(`[api/stats] ${publicMessage}`, error);
  response.status(500).json({ error: publicMessage });
}

function resolveRepository(
  response: Response,
  repositoryProvider: RepositoryProvider
): PlayerRepository | null | undefined {
  try {
    return repositoryProvider();
  } catch (error) {
    handleUnexpectedError(response, error, 'Player persistence is unavailable.');
    return undefined;
  }
}

export function createStatsRouter(
  repositoryProvider: RepositoryProvider = getConfiguredPlayerRepository
): Router {
  const router = Router();

  router.post('/players', async (request, response) => {
    const repository = resolveRepository(response, repositoryProvider);
    if (repository === undefined) return;
    if (!repository) {
      response.status(503).json({ error: 'Player persistence is not configured.' });
      return;
    }

    const input = readCreatePlayerInput(request.body);
    if (!input) {
      response.status(400).json({ error: 'Callsign, preferredCharacter, and preferredTactical are required.' });
      return;
    }

    try {
      const player = await repository.createPlayer(input);
      response.status(201).json(player);
    } catch (error) {
      if (error instanceof PlayerInputError) {
        response.status(400).json({ error: error.message });
        return;
      }
      handleUnexpectedError(response, error, 'Unable to create player profile.');
    }
  });

  router.get('/me', async (request, response) => {
    const repository = resolveRepository(response, repositoryProvider);
    if (repository === undefined) return;
    if (!repository) {
      response.status(503).json({ error: 'Player persistence is not configured.' });
      return;
    }
    const token = readBearerToken(request);
    if (!token) {
      response.status(401).json({ error: 'A valid bearer token is required.' });
      return;
    }

    try {
      const profile = await repository.getPlayerByToken(token);
      if (!profile) {
        response.status(401).json({ error: 'A valid bearer token is required.' });
        return;
      }
      response.json(profile);
    } catch (error) {
      handleUnexpectedError(response, error, 'Unable to load player profile.');
    }
  });

  router.put('/me/loadout', async (request, response) => {
    const repository = resolveRepository(response, repositoryProvider);
    if (repository === undefined) return;
    if (!repository) {
      response.status(503).json({ error: 'Player persistence is not configured.' });
      return;
    }
    const token = readBearerToken(request);
    if (!token) {
      response.status(401).json({ error: 'A valid bearer token is required.' });
      return;
    }
    const input = readLoadoutInput(request.body);
    if (!input) {
      response.status(400).json({ error: 'Loadout fields must be strings.' });
      return;
    }

    try {
      const profile = await repository.updatePlayerLoadout(token, input);
      if (!profile) {
        response.status(401).json({ error: 'A valid bearer token is required.' });
        return;
      }
      response.json(profile);
    } catch (error) {
      if (error instanceof PlayerInputError) {
        response.status(400).json({ error: error.message });
        return;
      }
      handleUnexpectedError(response, error, 'Unable to update player loadout.');
    }
  });

  router.get('/leaderboard', async (request, response) => {
    const repository = resolveRepository(response, repositoryProvider);
    if (repository === undefined) return;
    if (!repository) {
      response.status(503).json({ error: 'Player persistence is not configured.' });
      return;
    }
    const rawLimit = request.query.limit;
    let limit = 25;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit)) {
        response.status(400).json({ error: 'Limit must be a positive integer.' });
        return;
      }
      const parsedLimit = Number(rawLimit);
      if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
        response.status(400).json({ error: 'Limit must be a positive integer.' });
        return;
      }
      limit = Math.min(100, parsedLimit);
    }

    try {
      response.json(await repository.getLeaderboard({ limit }));
    } catch (error) {
      handleUnexpectedError(response, error, 'Unable to load leaderboard.');
    }
  });

  return router;
}
