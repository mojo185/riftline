# RIFTLINE

Offroad racegame in de browser. Drie races, elk met twee tijden: Dual Peaks en Neon Divide van heden naar toekomst, en Dual Peaks 1960 van heden naar verleden. Door scheuren in de baan rijd je de andere tijd in, en een tweede scheur brengt je altijd terug naar het heden. Onderweg flits je soms even door het heden. Elk breekbaar bouwwerk staat in beide tijden. Wat in de vroegste tijd breekt, is ook in de latere tijd stuk, andersom niet. De route verandert in de volgende ronde.

Speel op https://mojo185.github.io/riftline/

## Besturing

| | Toetsenbord | Controller |
|---|---|---|
| Gas, rem | Pijltjes, WASD of ZQSD | Triggers |
| Sturen | Pijltjes, WASD of ZQSD | Linkerstick |
| Boost | Shift | A |
| Handrem | Spatie | B of RB |
| Herstel | R | Y |
| Pauze | Esc | Start |

Op een telefoon gaat het gas vanzelf en staan de knoppen op het scherm.

Boost geeft een kwart meer topsnelheid, maar maakt de motor heet. Bij een volle balk ontploft hij. Loslaten koelt, springen koelt sneller en water het snelst.

## Samen rijden

Maak een kamer en deel de code van vijf tekens. Er passen acht spelers in een kamer; bots vullen de lege plaatsen. De toestellen vinden elkaar via openbare Nostr-relays en praten daarna rechtstreeks via WebRTC ([Trystero](https://github.com/dmotz/trystero), MIT). Er is geen eigen server. Op sommige mobiele of bedrijfsnetwerken lukt een rechtstreekse verbinding niet; daar is een TURN-server voor nodig.

## Ontwikkelen

```
npm install
npm run dev
npm test
npm run build
```

De rijtechniek (`src/body.ts`), de deuken (`src/dents.ts`) en de tempobewaker (`src/pace.ts`) komen uit [Dustbreak](https://github.com/mojo185/dustbreak).

Een baan is een `TrackDef` (`src/trackdata.ts` voor Dual Peaks, `src/neondata.ts` voor Neon Divide) met een eigen wereld (`src/world.ts` met `src/dualworld.ts` en `src/pastworld.ts`, en `src/neonworld.ts`). `src/sim.ts`, `src/track.ts`, `src/terrain.ts` en `src/sections.ts` bevatten de spelregels en draaien zonder beeld. De rest tekent, klinkt en leest de besturing. De modellen en texturen komen uit `tools/` (Blender). Elke push naar `main` test, bouwt en publiceert de game.

## Herkomst

De auto's Wesp, Valk en Bizon zijn eigen ontwerpen (`tools/vehicles.py`). Bomen, rotsen, wegdek, baksteen, containerlak en luchten zijn afgeleid van [Poly Haven](https://polyhaven.com) (CC0). De weergave gebruikt [three.js](https://threejs.org) (MIT).
