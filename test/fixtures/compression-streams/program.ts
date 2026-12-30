// CompressionStream and DecompressionStream over inputs of every path the native one takes,
// logged in Chromium and in the native program.
const formats: CompressionFormat[] = ["gzip", "deflate", "deflate-raw"];

/** Bytes no format compresses. */
function noise(length: number): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(length);
    let state = 12345;
    for (let at = 0; at < length; at++) {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        bytes[at] = state >>> 16;
    }
    return bytes;
}
function digest(bytes: Uint8Array): string {
    let hash = 2166136261;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
    return `${bytes.length}:${hash}`;
}
async function read(
    stream: ReadableStream<Uint8Array<ArrayBuffer>>,
): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await new Response(stream).arrayBuffer());
}
function compress(
    bytes: Uint8Array<ArrayBuffer>,
    format: CompressionFormat,
): Promise<Uint8Array<ArrayBuffer>> {
    return read(
        new Blob([bytes]).stream().pipeThrough(new CompressionStream(format)),
    );
}
function decompress(
    bytes: Uint8Array<ArrayBuffer>,
    format: CompressionFormat,
): Promise<Uint8Array<ArrayBuffer>> {
    return read(
        new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)),
    );
}
async function failure(
    name: string,
    bytes: Uint8Array<ArrayBuffer>,
    format: CompressionFormat,
): Promise<void> {
    try {
        console.log(`${name}: ${digest(await decompress(bytes, format))}`);
    } catch (error) {
        console.log(`${name}: ${error instanceof Error ? error.name : "?"}`);
    }
}

async function main(): Promise<void> {
    for (const format of formats) {
        for (const length of [0, 1, 700, 5000, 200000]) {
            const input = noise(length);
            const packed = await compress(input, format);
            const back = await decompress(packed, format);
            console.log(`${format} noise ${digest(input)} ${digest(back)}`);
        }
        // A few bytes that grow a thousandfold.
        const packed = await compress(new Uint8Array(3000000).fill(7), format);
        console.log(
            `${format} run ${packed.length < 10000} ${digest(await decompress(packed, format))}`,
        );
    }
    const packed = await compress(noise(5000), "gzip");
    console.log(Array.from(packed.slice(0, 9)).join());
    const joined = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
        const all = new Uint8Array(
            parts.reduce((total, part) => total + part.length, 0),
        );
        let at = 0;
        for (const part of parts) {
            all.set(part, at);
            at += part.length;
        }
        return all;
    };
    const broken = packed.slice();
    broken[2000] = broken[2000]! ^ 255;
    await failure("empty", new Uint8Array(0), "gzip");
    await failure("not gzip", noise(3000), "gzip");
    await failure("other format", packed, "deflate");
    await failure("corrupt", broken, "gzip");
    await failure("truncated", packed.slice(0, 4000), "gzip");
    await failure("no trailer", packed.slice(0, packed.length - 4), "gzip");
    await failure("junk", joined([packed, noise(9)]), "gzip");
    await failure("two members", joined([packed, packed]), "gzip");
    for (const decompresses of [true, false])
        try {
            const format = JSON.parse('"brotli"') as CompressionFormat;
            if (decompresses) new DecompressionStream(format);
            else new CompressionStream(format);
            console.log("another format is taken");
        } catch (error) {
            console.log(error instanceof TypeError ? error.message : "?");
        }
    globalThis.close();
}
void main();
