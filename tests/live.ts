/** Prüft die Regeln gegen die echte, öffentliche OpenRouter-Modellliste: node tests/live.ts */
import { build } from 'vite';
await build({ configFile: false, logLevel: 'error', build: { ssr: 'worker/router/catalog.ts', outDir: 'node_modules/.live', emptyOutDir: true }, plugins: [{ name: 't', enforce: 'pre', transform: (c, id) => (/\.(sql|txt)$/.test(id) ? `export default ${JSON.stringify(c)}` : null) }] });
await build({ configFile: false, logLevel: 'error', build: { ssr: 'worker/settings.ts', outDir: 'node_modules/.live', emptyOutDir: false }, plugins: [{ name: 't', enforce: 'pre', transform: (c, id) => (/\.(sql|txt)$/.test(id) ? `export default ${JSON.stringify(c)}` : null) }] });
await build({ configFile: false, logLevel: 'error', build: { ssr: 'worker/providers/openai.ts', outDir: 'node_modules/.live', emptyOutDir: false } });
const at = (f: string) => import(`${process.cwd()}/node_modules/.live/${f}.js`);
const { matchRule, judgeFree } = await at('catalog'), { DEFAULT_RULES } = await at('settings'), { openrouter } = await at('openai');
for (const m of await openrouter({ OPENROUTER_API_KEY: '' }).listModels()) { const r = matchRule(DEFAULT_RULES, 'openrouter', m.id), f = judgeFree('openrouter', m, r); console.log(f.free ? 'frei   ' : 'GESPERRT', `Qualität ${r?.quality ?? 0}`, m.id, m.context, m.maxOutput); }
