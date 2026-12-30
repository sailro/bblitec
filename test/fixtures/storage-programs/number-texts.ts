/** `toString(radix)` gives the shortest digits that name the number; `parseInt` rounds once. */
const numbers = [0.5, 0.1, 0.123456789, 1e21, 1e23, 255.5, 2 ** 60 + 256, 2 ** 53, 2 ** 53 + 2, -1.75, 1 / 3, 5e-324, 2.2250738585072014e-308, Number.MAX_VALUE, 0.999999999999999, 35.9999999999999, 0.1 + 0.2, 1e-7, 123456789.987654321, Math.PI, 1 - 2 ** -53, 4095.9999999999995, NaN, -Infinity, -0];
for (const n of numbers) for (const radix of [2, 3, 7, 10, 16, 36]) console.log(n.toString(radix));
let state = 12345;
const random = (): number => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648 + ((state * 7919) % 65537) / 2 ** 48; };
for (let i = 0; i < 400; i++) { const n = random(); console.log(n.toString(36), (n * 1e6).toString(3), (n * 1e25).toString(7), n.toString(16)); }
for (const [text, radix] of [["1059588120549821320773", 10], ["1234567890abcdef1234567", 16], ["zzzzzzzzzzzzzzzzzzzzz", 36], ["1".repeat(55), 2], ["1" + "0".repeat(52) + "1", 2], ["1" + "0".repeat(51) + "11", 2], ["1" + "0".repeat(52) + "10000001", 2], ["20000000000001", 16], ["20000000000003", 16], ["9007199254740993", 10], ["400000000000000001", 8], ["-9007199254740993", 10], ["0x20000000000001", 16], ["9".repeat(400), 10], ["f".repeat(300), 16], ["12px", 10], ["z", 10], ["9223372036854775807", 10], ["9999999999999999999", 10], ["18446744073709551615", 10], ["-0", 10]] as [string, number][])
    console.log(parseInt(text, radix));
for (let i = 0; i < 300; i++) { let text = "1"; for (let k = 0; k < 24 - (i % 16); k++) text += Math.floor(random() * 4); for (const radix of [4, 7, 8, 10, 16, 32, 36]) console.log(parseInt(text, radix)); }
export {};
