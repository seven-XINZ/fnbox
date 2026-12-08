import { getWeather, geocode, saveConfig, weatherStatus } from '../lib/weather.js';

export default function routes(ctx) {
  return [
    { method: 'GET', path: '/api/weather', perm: 'dashboard.read', handler: async (req, res) => ctx.json(res, { ok: true, ...weatherStatus(ctx), ...(await getWeather(ctx)) }) },
    { method: 'GET', path: '/api/weather/geocode', perm: 'settings.write', handler: async (req, res, _p, { qs }) => ctx.json(res, { ok: true, list: await geocode(qs.get('q')) }) },
    { method: 'POST', path: '/api/weather/refresh', perm: 'dashboard.read', handler: async (req, res) => ctx.json(res, { ok: true, ...(await getWeather(ctx, { force: true })) }) },
    {
      method: 'PUT', path: '/api/settings/weather', perm: 'settings.write',
      handler: async (req, res, _p, { session }) => {
        const body = await ctx.readJson(req);
        const weather = saveConfig(ctx, body, session);
        ctx.json(res, { ok: true, weather, ...(await getWeather(ctx, { at: Date.now() })) });
      },
    },
  ];
}
