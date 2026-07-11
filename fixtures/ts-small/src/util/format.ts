export function pad(value: number): string;
export function pad(value: string): string;
export function pad(value: number | string): string {
  return String(value).padStart(2, "0");
}

export function formatDate(d: Date): string {
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
}
