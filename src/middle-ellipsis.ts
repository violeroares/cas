/** Shortens a long name keeping its beginning and end (`CAS-E436-bba4…5113da7ea665c`). Short names are returned unchanged. */
export function middleEllipsis(value: string, keep = 13, max = 28): string {
  return value.length > max ? value.slice(0, keep) + '…' + value.slice(-keep) : value
}

/** `C:\Users\viole\AppData\Local\Temp` → `C:…Temp`: the drive and the last folder, for narrow rows. The full path stays in the tooltip. */
export function abbreviatePath(value: string): string {
  const parts = value.split(/[\\/]+/).filter(Boolean)
  if (parts.length <= 2) return value
  return parts[0] + '…' + parts.at(-1)
}
