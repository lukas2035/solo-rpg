/** Výchozí připojení k Postgresu z docker-compose.yml – bez závislostí, aby ho mohl načíst i vitest.config.ts */
export const DEFAULT_DATABASE_URL = 'postgres://solo:solo@localhost:5432/solo_rpg'
