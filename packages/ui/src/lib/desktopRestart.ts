import { z } from 'zod';

export const restartAnswerSchema = z
  .object({ status: z.enum(['restarting', 'declined', 'postponed', 'superseded', 'installs-on-quit']) })
  .catch({ status: 'restarting' });
