# MarineElect Sim

Ship simulation for marine engineers, in the browser: manoeuvring trials, propulsion and engine matching, and power plant dynamics.

Live: https://sim.sujikumar.com

| Page | Method | Checked against |
|---|---|---|
| Manoeuvring trials (`/manoeuvring/`) | 3-DOF MMG model (Yasukawa & Yoshimura 2015); hull coefficients from main particulars (Yoshimura & Masumoto 2011); added mass (Clarke 1983); MMG rudder with propeller race; four-quadrant propeller for the crash stop; RK4, 0.5 s | IMO MSC.137(76): advance, tactical diameter, initial turning, 10/10 and 20/20 overshoots, stopping track reach |
| Propulsion & engine (`/propulsion/`) | ITTC-1957 friction, Watanabe form factor, Holtrop correlation allowance, user C_R; Taylor wake, Holtrop thrust deduction and η_R; Wageningen B-series 39/47-term polynomials; speed–power; engine layout with sea and light-running margins; Keller cavitation; pitch matching; bollard pull | Engine MCR / rpm limits, Keller minimum area ratio |
| Power plant dynamics (`/power-plant/`) | Swing equation, droop governors with power management, engine and turbocharger lag with load-step capability, one-axis generator with PI AVR, motor starting, preferential trip, standby start, emergency generator and blackout recovery — on the MarineElect demo ships | IACS UR M3 and E13, SOLAS II-1/42–43 |
| Guide (`/guide/`) | Every formula, limit and reference | |

The ships for the power plant come from the MarineElect demo fleet (shared engine code in `src/lib/mel/`).

Regression-based manoeuvring predictions are typically within 10–30 % of trials; class approval relies on model tests, trials and makers' data.

## Development

```
npm install
npm run dev
npm test
npm run build      # astro check + build + CSP headers and sitemap
```

Cloudflare Pages: build command `npm run build`, output directory `dist`, `NODE_VERSION=22`.

Third-party data: Wageningen B-series coefficient tables transcribed from ShipSIM (BSD-3-Clause) — see `LICENSE-THIRD-PARTY.md`.

Built by [Suji Kumar C](https://sujikumar.com).
