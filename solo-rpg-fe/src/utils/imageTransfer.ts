/** Obrázky mezi přetaženými nebo vloženými soubory */
export const imageFilesFrom = (files: FileList | null | undefined): File[] => Array.from(files ?? []).filter(f => f.type.startsWith('image/'))

/** Vytáhne URL obrázku z přetaženého obsahu z webu */
export function imageUrlFromTransfer(data: DataTransfer): string | null {
  const html = data.getData('text/html')
  const srcMatch = html.match(/<img[^>]+src="([^"]+)"/i)
  const url = (srcMatch?.[1] || data.getData('text/uri-list') || '').trim()
  return /^https?:.*\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i.test(url) || /^data:image\//i.test(url) ? url : null
}
