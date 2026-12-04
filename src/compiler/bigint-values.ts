


/** `BigInt(number)`: the integer, a RangeError for any other number. */
export function bigintFromNumberCpp(number: string): string {
    return `bbl::js::BigInt::from_number(${number})`;
}




