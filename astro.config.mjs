import { defineConfig } from 'astro/config';

// Die Oberfläche wird statisch gebaut; API, Live-Status und MCP liefert server/index.ts.
const backend = `http://localhost:${process.env.PORT ?? 4320}`;

export default defineConfig({
  devToolbar: { enabled: false },
  vite: { server: { proxy: { '/api': backend, '/mcp': backend } } },
});
