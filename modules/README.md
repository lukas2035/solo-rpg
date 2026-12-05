# Moduly

Rozšíření aplikace, která se zapínají **per kampaň**. Závazný návrh je v
[`docs/ARCHITECTURE_MODULES.md`](../docs/ARCHITECTURE_MODULES.md) – než tu cokoli změníš, přečti si ho.

## Složení modulu

```
modules/<id>/
  manifest.ts        id, název, popis, nastavení, data, použití AI – izomorfní (bez Reactu a Node API)
  shared/            Zod schémata a typy modulu – izomorfní
  server/index.ts    defineServerModule({...}) – služby, routy, hooky AI vypravěče
  client/index.tsx   defineClientModule({...}) – komponenty do slotů, panely, nastavení
  test/              testy modulu (běží v `npm.cmd run test -w solo-rpg-be`)
  README.md          co modul dělá, jaká data drží, které sloty a hooky používá
```

## Registrace
Založ složku a doplň **tři řádky** – po jednom do `manifests.ts`, `server.ts` a `client.ts` v této složce.
Odebrání modulu = smazat složku a ty tři řádky; build a testy jádra pak musí projít beze změny.

## Co modul smí importovat (§3.4)
- svou vlastní složku,
- `@solo-rpg/shared` a `@solo-rpg/module-sdk` (`/server`, `/client`, `/ui`),
- npm balíčky uvedené v `modules/package.json`; Node API (`node:*`) jen v `server/` a `test/`.

Dále: `server/` neimportuje `client/` a naopak; `shared/` a `manifest.ts` neimportují ani jedno, ani React či Node.
Jiný modul nesmí importovat – výjimkou je `modules/<jiný>/shared/`, je-li `<jiný>` v `manifest.requires`.
Nic z `solo-rpg-be`, `solo-rpg-fe` ani z dalších `packages/`. Výjimka: testy v `test/` smějí relativně importovat
ze `solo-rpg-be/src/` (integrační a zlaté testy nad úložištěm a sestavením promptu, §3.4 bod 6).

Data si modul ukládá jen do úložiště modulů (`useModuleData`, `ctx.data`), nikdy do `fields` entit jádra.
Pravidla hlídá `scripts/check-module-boundaries.mjs` (součást `npm.cmd run lint`).

## Chybí v jádru místo nebo hook? (§8.6 – závazné)
**Nikdy** nevkládej komponentu modulu, jeho import ani podmínku „je modul zapnutý“ do souborů jádra.
Vždy dva oddělené kroky:

1. **Nejdřív obecný slot / hook v jádru** (samostatný commit, bez zmínky o modulu):
   - pojmenuj ho podle **místa v aplikaci** (`character.portraitBadge`), ne podle modulu (`dnd.levelBadge`);
   - props navrhni pro **libovolný** modul (kontext místa: id entity, druh, `form`);
   - přidej ho do `SlotId` v `packages/module-sdk/src/client.tsx` (hook do `NarratorHooks` v `server.ts`),
     vlož `<ModuleSlot name="…" />` do komponenty jádra a doplň katalog v
     [`docs/ARCHITECTURE_MODULES.md`](../docs/ARCHITECTURE_MODULES.md) §8.3 (hooky §6.3);
   - ověř, že bez modulů se aplikace nezměnila.
2. **Teprve pak modul**, který slot nebo hook použije.

Předtím zkontroluj, jestli nestačí **panel modulu** v levém okně modulů (`panels`, §8.4) – pokryje většinu
samostatných nástrojů bez nového slotu.
