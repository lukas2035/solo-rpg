import fs from 'node:fs/promises'
import path from 'node:path'

/** Odstraní znaky nepovolené v názvech souborů (Windows + Obsidian wikilinky). */
export function safeFileName(name: string, fallback = 'bez-nazvu'): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|#^[\]]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim()
  return cleaned || fallback
}

export async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

export async function ensureDir(p: string): Promise<void> {
  await fs.mkdir(p, { recursive: true })
}

/** Atomický zápis – nejdřív do temp souboru, pak přejmenování. */
export async function writeFileAtomic(filePath: string, data: string | Buffer): Promise<void> {
  await ensureDir(path.dirname(filePath))
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, data)
  await fs.rename(tmp, filePath)
}

export async function readTextIfExists(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function listFiles(dir: string, ext?: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter(e => e.isFile() && (!ext || e.name.toLowerCase().endsWith(ext)))
      .map(e => e.name)
      .sort((a, b) => a.localeCompare(b, 'cs'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export async function removeIfExists(p: string): Promise<void> {
  await fs.rm(p, { force: true, recursive: true })
}

/** Ověří, že `target` leží uvnitř `root` (ochrana proti path traversal). */
export function assertInside(root: string, target: string): void {
  const rel = path.relative(root, target)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Cesta míří mimo vault.')
  }
}

const MIME_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
}

export function imageExtension(filename: string, mimeType?: string): string {
  const fromName = path.extname(filename).toLowerCase()
  if (/^\.(png|jpe?g|jfif|gif|webp|avif|bmp|svg)$/.test(fromName)) return fromName === '.jpeg' || fromName === '.jfif' ? '.jpg' : fromName
  if (mimeType && MIME_EXT[mimeType.toLowerCase()]) return MIME_EXT[mimeType.toLowerCase()]
  return '.png'
}

const AUDIO_MIME_EXT: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/webm': '.webm',
}

/** Přípony zvukových souborů, které knihovna zvuků přijímá */
export const AUDIO_FILE_PATTERN = /\.(mp3|ogg|oga|opus|wav|m4a|aac|flac|webm)$/i

export function audioExtension(filename: string, mimeType?: string): string {
  const fromName = path.extname(filename).toLowerCase()
  if (AUDIO_FILE_PATTERN.test(fromName)) return fromName === '.oga' ? '.ogg' : fromName
  if (mimeType && AUDIO_MIME_EXT[mimeType.toLowerCase()]) return AUDIO_MIME_EXT[mimeType.toLowerCase()]
  return '.mp3'
}

/** MIME typ zvuku podle přípony (prohlížeče posílají u některých souborů prázdný nebo obecný typ) */
export function audioMimeType(ext: string, mimeType?: string): string {
  if (mimeType?.toLowerCase().startsWith('audio/')) return mimeType
  const byExt: Record<string, string> = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.webm': 'audio/webm' }
  return byExt[ext] ?? 'audio/mpeg'
}
