# Kontext z grafu (`context-graph`)

Sestavovač kontextu pro generátory („Dějová linka a její okolí“). Bez AI vezme dějovou linku scény a její okolí
v grafu kampaně a vypíše je do textu, který generátory dostanou jako „Souvislosti z kampaně“. Architektura:
`docs/ARCHITECTURE_ENTITY_GRAPH.md` §5, `docs/ARCHITECTURE_AI_GENERATION.md` §5.

Zapíná se per kampaň (okno Moduly); zapnutím se sám vybere v 🧠 Nastavení AI → Kontext pro generátory (tam jde výběr
změnit). Tamtéž je **🧭 Ukázat
kontext pro tuto scénu** (náhled v jádru, bez volání AI).

## Co jde do kontextu (v pořadí čtení)
1. **Dějová linka** scény se stavem.
2. **Nadřazené linky** se stavem a zkráceným výčtem jejich entit.
   **Další linky téhož případu** – totéž pro nejvýš 3 naposledy hrané linky ze stejného stromu (sousední, dílčí).
3. **Co s linkou souvisí** – entity ve vazbě s linkou, s větou vazby, stavem, nadřazenými místy a vazbami mezi
   sebou.
4. **Širší okolí** – sousedé souvisejících entit (hloubka 2, novější vazby dřív). Přes entitu s víc vazbami než
   práh („hodně propojený uzel“) se dál nerozbaluje.
5. **Postavy a místo scény** – i s tím, jestli patří k lince.
6. **Poslední scény** – stavy uzavřených dílčích linek a shrnutí posledních scén linky; volná místa doplní poslední
   scény zbytku případu (u nich je napsaná linka; uzavřenou linku zastupuje její stav) (víceřádková zůstanou
   odsazená pod scénou). Scény 🚫 mimo příběh se vynechávají, i při výpočtu, kdo se na místě vyskytuje.
7. **Co ví jen vypravěč** – tajemství entit z linky, souvisejících a scény (jen když je to v nastavení zapnuté;
   kontext je pak tajný a běh generátoru taky).

**Případ** = celý strom linek od nejvyšší nadřazené. Nová linka („druhý den“) zařazená pod případ tak ví, co se stalo
v sousedních linkách. Linka jiného příběhu ani scéna bez linky z něj nedostane nic. Na zařazení se ptá dialog scény
při zakládání nové linky („Navazuje na“).

Při nedostatku rozpočtu (`budgetTokens`) se ořezává od nejméně důležitého: širší okolí → nadřazené linky →
poslední scény → tajemství → další linky případu → postavy scény → související → linka. Co se nevešlo, je ve varováních.
Varování také: scéna bez linky, linka, která na nic nenavazuje a nemá stav, scény linky bez shrnutí, zastaralé shrnutí.

## Nastavení (okno Moduly)
- **Práh hodně propojeného uzlu** (výchozí 15 vazeb).
- **Počet shrnutí posledních scén** (výchozí 8, za celý případ).
- **Posílat tajemství** (výchozí ano).

## Kód
`server/build.ts` – čistá funkce `buildGraphContext` (graf, tajemství, scény, nastavení, rozpočet → sekce, zdroje,
varování), testy `test/build.test.ts`; `server/index.ts` načte data přes `ctx.storage`. Modul nic nezapisuje.
