import { PARITY_FLAGS, parityArgumentsFrom } from "../src/parity-scene.js";
import { parseFlags } from "../src/tooling/flags.js";

/** What the parity command reads from its arguments. */
export const parseParityArguments = (rest: readonly string[]) =>
    parityArgumentsFrom(parseFlags(rest, PARITY_FLAGS, "parity"));
