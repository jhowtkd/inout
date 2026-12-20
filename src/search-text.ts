/**
 * How every task search (command palette and list) reads text: accents and upper case do not count.
 * It runs in the application, so the database needs no extension.
 */
export function foldForSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
