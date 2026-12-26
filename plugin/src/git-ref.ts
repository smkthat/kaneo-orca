/** Display local Git branches as short names while preserving other ref namespaces. */
export function displayBranch(ref: string) {
  return ref.replace(/^refs\/heads\/(?=.)/, '')
}

export function validRef(ref: string) {
  return ref.length <= 160 && /^[a-z0-9_][a-z0-9_./-]*$/i.test(ref) &&
    !ref.includes('..') && ref.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock')) &&
    !ref.endsWith('.') && ref !== 'HEAD'
}
