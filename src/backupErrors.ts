export function backupError(err:unknown, fallback='A mentés nem sikerült. Próbáld újra.') {
  const message = err instanceof Error ? err.message : typeof err==='string' ? err : '';
  if (/SQLITE_FULL|database or disk is full|no space|quota.?exceeded|ENOSPC|disk full|out of space|tárhelyhiány/i.test(message) ||
      (err instanceof Error && err.name==='QuotaExceededError')) {
    return 'Nincs elég szabad tárhely a készüléken vagy az alkalmazás adatbázisában. A mentéshez átmenetileg több hely kellhet.';
  }
  if (err instanceof SyntaxError) return 'A mentés sérült vagy nem érvényes JSON-fájl.';
  if (err instanceof RangeError || /out of memory|invalid string length/i.test(message)) {
    return 'A mentés túl nagy a rendelkezésre álló memóriához.';
  }
  return message && /[áéíóöőúüű]/i.test(message) ? message : fallback;
}
