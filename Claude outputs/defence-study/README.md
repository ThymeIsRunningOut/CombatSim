# Headless Veilfangs fight harness (Dec 7 2026)

* `veil.js` — one fight: `LOADOUT=<mixed|photon_gun|...> node veil.js <saved_presets.json> <seed> <armedN> <crewHp> [maxSec]`.
  Needs the engine compiled to `/tmp/cs` (see AGENT_CONTEXT, headless testing). Puts a Personal Defence Kit on every
  housing / workplace building, arms the first `armedN` crew with kit access when combat starts, prints one JSON line
  (fight time, charges spent, crew deaths / HP lost, ammo, end HP per building).
* `runs3.jsonl` — 48 runs: mixed and Photon-only decks × armed 0 / 5 / 10 / 20 × seeds 1–6, crew HP 20.
