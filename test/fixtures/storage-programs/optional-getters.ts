// A getter only some of the objects an options field holds have.
interface Env { version?: string; gpu?: string | undefined; kind?: string }
interface Options { env?: Env; now?: () => string }
let adapter: string | undefined;
function resolve(options: Options): { env: Env } { return { env: options.env ?? {} }; }
function report(options: { env: Env }): string {
    const env = options.env;
    const made = { version: env.version ?? "dev", gpu: env.gpu, kind: env.kind };
    return `${made.version} ${String(made.gpu)} ${String(made.kind)}`;
}
const first = resolve({ env: { version: "1", get gpu(): string | undefined { return adapter; } } });
const second = resolve({});
console.log(report(first), report(second));
adapter = "rtx";
console.log(report(first), report(second));
export {};
