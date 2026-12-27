# WTQ Rally

Minimalist 3D Rally Pacenotes & Navigation web app (`wtqrally.vercel.app`).

Enter any destination and WTQ Rally fetches the real road geometry, analyzes every corner's curvature and evolution, builds an elevated color-coded 3D road, and guides you with a 3D rally car, floating corner badges, and a Czech/English voice co-driver.

## Features

- **Real Rally Pacenotes Engine**: Computes signed Menger curvature along real roads (OSRM + Open-Meteo elevation) to generate authentic `1–6` / `HP` grades, `+`/`-` modifiers, `OPENS` / `TIGHTENS` / `LONG` / `DON'T CUT` calls, `→` into-links, and rounded meter distances.
- **3D Road & 3D Rally Car**: Three.js WebGL scene with color-coded curvature ribbon, sculpted 3D WRC-style car (steering wheels, body roll, LED headlights, dynamic brake lights), and instant toggle between **3D Chase** and **3D Map** camera modes.
- **Minimalist Motorsport HUD**: Floating corner badges projected over the 3D road, live speedometer, remaining distance pill, expandable interactive roadbook, and CZ/EN voice co-driver.
- **Simulation + Live GPS**: Test any stage from your desk or switch to `GPS` mode in the car.

## Local Development

```bash
npm install
npm run dev
```

## Deploy to Vercel

Import `SHostCZ/wtqrally` in Vercel with project name `wtqrally` to deploy to `wtqrally.vercel.app`.
