import * as XLSX from 'xlsx';

export function exportToExcel(params: {
  sheetName: string;
  filename: string;
  rows: Record<string, string | number | null | undefined>[];
}): void {
  const ws = XLSX.utils.json_to_sheet(params.rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, params.sheetName.slice(0, 31));
  XLSX.writeFile(wb, params.filename.endsWith('.xlsx') ? params.filename : `${params.filename}.xlsx`);
}

export async function parseSpreadsheetFile(file: File): Promise<Record<string, unknown>[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const ws = wb.Sheets[firstSheet];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
}
