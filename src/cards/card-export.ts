import { POSITIONAL, type CardDraft } from './card-import.js';

type ExportedCard = { [field in keyof CardDraft]-?: string | null };

// Excel and Google Sheets run cells that start with these as formulas, and a shared deck can hold
// anything. The leading quote is removed again by parseCardImport.
const FORMULA_START = /^'?[=+\-@]/;

/** CSV with the import's column names; the BOM makes Excel read it as UTF-8. */
export function toCardCsv(cards: ExportedCard[]): string {
  const rows = cards.map((card) =>
    POSITIONAL.map((field) => toCell(card[field] ?? '')),
  );
  return (
    '﻿' + [POSITIONAL, ...rows].map((row) => `${row.join(',')}\r\n`).join('')
  );
}

function toCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
