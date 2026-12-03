// @ts-check
import { defineConfig } from 'astro/config';

// MarineElect Sim: static Astro build on Cloudflare Pages, served at sim.sujikumar.com.
export default defineConfig({
  site: 'https://sim.sujikumar.com',
  output: 'static',
  outDir: './dist',
  build: { format: 'directory', inlineStylesheets: 'auto' },
  trailingSlash: 'ignore',
});
