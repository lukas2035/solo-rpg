/** Prvek, do kterého se píše (nebo který si klávesy řeší sám) – klávesové zkratky aplikace mu nesmí brát šipky */
export const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
