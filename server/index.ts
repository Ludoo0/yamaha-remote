// Start per Bun oder Docker. Die fertige Programmdatei startet über standalone.ts.
import { start } from './app.ts';

export const server = start(Number(process.env.PORT ?? 4320));
