# reference/

Podklady a dočasné zdroje informací pro vývoj: exporty knih pravidel, tabulky, poznámky, ukázková data.

- Obsah této složky se **necommituje** (`.gitignore` pouští jen tento soubor) – patří sem i materiály chráněné
  autorským právem, které do repozitáře nesmí.
- AI agenti z ní smí **číst** (ověření tabulek, příprava dat), ale obsah knih **nekopírují do repozitáře** – do kódu
  jdou jen herní čísla nutná pro výpočty (např. XP podle CR).
- Aplikace z této složky nic nenačítá. Data pro běh modulů patří do `data/modules/<id>/`
  (např. JSON s nestvůrami do `data/modules/dnd-5-5/monsters/`).
