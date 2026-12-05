/** Rozhraní úložiště a chybové třídy žijí v SDK modulů (moduly je potřebují typově); jádro je importuje odsud. */
export { ConflictError, NotFoundError, ValidationError, type AssetInput, type GameEvent, type GameEventInput, type StorageProvider } from '@solo-rpg/module-sdk/server'
