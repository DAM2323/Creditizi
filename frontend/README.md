# Creditizi frontend

Vite + React + TypeScript app with supplier, merchant and customer views. It
connects a CIP-30 wallet through MeshJS `BrowserWallet` (Eternl, Lace, Nami,
...) and builds transactions with `CreditLineContract` from `../off-chain/src`,
bundled with the blueprint in `../blueprint/plutus.json`. No builder logic is
duplicated here.

## Run on preprod

```bash
export VITE_KOIOS_API_KEY=...          # free token from https://koios.rest
export VITE_SETTINGS_POLICY_ID=...      # deployed Settings reference
export VITE_SETTINGS_TOKEN_NAME=...     # hex, may be empty
just frontend                           # from the repo root
```

Then open the printed local URL (default http://localhost:5173), switch the
wallet to preprod and connect.

- Provider: a free Koios token (https://koios.rest), or a Blockfrost preprod
  project id if you already have one. The unprefixed
  `BLOCKFROST_PROJECT_ID` / `KOIOS_API_KEY` used by `off-chain` also work.
  Values are read from the process environment (or an untracked `.env.local`)
  when the server starts, never from a tracked file. The dev server inlines
  them into the page it serves, so use a preprod key and do not publish a
  build made with it.
- Settings reference: the policy id and token name of the deployed Settings
  instance (and optionally its address, otherwise derived from the policy id)
  come from `VITE_SETTINGS_*`, or from an untracked
  `public/creditizi.config.json` (see `public/creditizi.config.example.json`).
  The line script parameters are derived from them, nothing is hard-coded.
- Copy `.env.example` to `.env.local` for a file based setup.

Settings is read only: fee, treasury and the paused flag are shown; there is no
propose or apply UI. While paused, Open and Release are disabled.

## Commands (`frontend/Justfile`)

| Command | What it does |
|---|---|
| `just -f frontend/Justfile dev` | what `just frontend` runs |
| `just -f frontend/Justfile build` | type-check and bundle into `dist/` |
| `just -f frontend/Justfile test` | offline unit tests of the pure helpers |
| `just -f frontend/Justfile clean` | remove `node_modules` and `dist` |

Frontend tests are not part of the root `just test`.

## Layout

- `src/lib/config.ts` environment and JSON configuration
- `src/lib/chain.ts` provider, wallet and contract construction
- `src/lib/format.ts` pure display helpers (schedule, fee split, states)
- `src/views/` supplier, merchant and customer views
