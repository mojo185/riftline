# RIFTLINE

Offroad racegame in de browser. Eén baan (Dual Peaks), twee tijdlijnen: Present en Future. Portals brengen je naar de andere tijdlijn. Wat je deze ronde breekt, verandert de route van de volgende ronde.

Speel op https://mojo185.github.io/riftline/

## Besturing

| | Toetsenbord | Controller |
|---|---|---|
| Gas, rem | Pijltjes, WASD of ZQSD | Triggers |
| Sturen | Pijltjes, WASD of ZQSD | Linkerstick |
| Handrem | Spatie | A |
| Herstel | R | Y |
| Pauze | Esc | Start |

Op een telefoon staan de knoppen op het scherm.

## Ontwikkelen

```
npm install
npm run dev
npm test
npm run build
```

`src/sim.ts`, `src/track.ts`, `src/terrain.ts` en `src/sections.ts` bevatten de spelregels en draaien zonder beeld. De rest tekent, klinkt en leest de besturing. De modellen en texturen komen uit `tools/` (Blender). Elke push naar `main` test, bouwt en publiceert de game.

## Herkomst

De auto's Wesp, Valk en Bizon zijn eigen ontwerpen (`tools/vehicles.py`). Bomen, rotsen, grond en luchten zijn afgeleid van [Poly Haven](https://polyhaven.com) (CC0). De weergave gebruikt [three.js](https://threejs.org) (MIT).
