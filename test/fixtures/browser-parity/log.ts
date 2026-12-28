export const lines: string[] = [];
export function log(name: string, value: string): void {
    lines.push(`${name}: ${value}`);
}
