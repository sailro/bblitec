/** What an error's constructor makes of its message: none for undefined, the text of another value. */
class Plain extends Error { constructor(message?: unknown) { super(message as string); } }
class Bare extends Error { constructor() { super(); } }
class Typed extends TypeError { constructor(message?: string) { super(message); } }
const say = (error: Error): void => console.log(JSON.stringify(error.message), Object.hasOwn(error, "message"), String(error));
for (const message of [undefined, null, "", "a", 5, false, [1, 2]]) say(new Plain(message));
say(new Plain());
say(new Bare());
say(new Typed());
say(new Typed("t"));
export {};
