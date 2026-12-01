/**
 * What a function taking a platform event does with it, and the record of
 * a pointer or keyboard event its reads are served by: DOM listeners reading their
 * event (`intrinsics.ts`) and engine predicates called with one
 * (`emit-engine.ts`) share them.
 */
import { DOM_EVENT_METHODS } from "../compiler/dom-listeners.js";
import {
    KEYBOARD_EVENT_MEMBERS,
    MOUSE_EVENT_MEMBERS,
    type PlatformEventMember,
} from "../compiler/properties.js";
import { stringLiteral } from "../cpp-literals.js";
import { callbackFunction } from "./engine.js";
import type { IrExpression, IrFunction } from "./model.js";
import { walkFunction } from "./walk.js";
/** What a one-parameter function does with its parameter (`eventParameterUse`). */
export interface EventParameterUse {
    readonly members: readonly string[];
    readonly methods: readonly string[];
    readonly async: boolean;
}

/**
 * What `fn` does with its one parameter, among `functions` (the program's,
 * which a closure reading it may be): the members it reads, in any of
 * them or in a program function it passes it to that only reads its
 * members, and the methods it calls directly on it in its own body, each a
 * name; undefined where it does anything else with it (passes it
 * elsewhere, stores through it, reassigns it, calls a method of it from a
 * nested function, which may run after the dispatch).
 */
export function eventParameterUse(
    fn: IrFunction,
    functions: readonly IrFunction[],
): EventParameterUse | undefined {
    if (fn.parameters.length !== 1) return undefined;
    const use = parameterUse(fn, 0, functions, new Map());
    return use && { ...use, async: fn.async };
}

/**
 * What `fn` does with its parameter at `index` (`eventParameterUse`);
 * `visiting` holds the parameters whose use is being found, by function,
 * a call passing one on again adding nothing.
 */
function parameterUse(
    fn: IrFunction,
    index: number,
    functions: readonly IrFunction[],
    visiting: Map<IrFunction, Set<number>>,
): Omit<EventParameterUse, "async"> | undefined {
    const parameter = fn.parameters[index];
    if (
        !parameter ||
        parameter.rest ||
        parameter.initializer ||
        parameter.local.reassigned
    )
        return undefined;
    const indices = visiting.get(fn) ?? new Set<number>();
    visiting.set(fn, indices.add(index));
    const local = parameter.local;
    const isParameter = (expression: IrExpression): boolean => {
        let read = expression;
        while (read.kind === "view") read = read.value;
        return read.kind === "local" && read.local === local;
    };
    const members = new Set<string>();
    const methods = new Set<string>();
    const accounted = new Set<IrExpression>();
    let other = false;
    for (const each of functions)
        walkFunction(each, (expression) => {
            if (
                expression.kind === "property" &&
                isParameter(expression.object)
            ) {
                members.add(expression.name);
                accounted.add(expression.object);
                return;
            }
            if (expression.kind !== "call") return;
            const callee = expression.callee;
            const called =
                callee.kind === "function"
                    ? callee.function
                    : callee.kind === "value"
                      ? callbackFunction(callee.value)
                      : undefined;
            if (called) {
                // Passed to a program function that only reads its
                // members: its reads are the record's too.
                expression.arguments.forEach((argument, at) => {
                    if (!isParameter(argument.value)) return;
                    accounted.add(argument.value);
                    if (argument.spread) other = true;
                    else if (!visiting.get(called)?.has(at)) {
                        const passed = parameterUse(
                            called,
                            at,
                            functions,
                            visiting,
                        );
                        if (!passed || passed.methods.length > 0) other = true;
                        else
                            for (const name of passed.members)
                                members.add(name);
                    }
                });
                return;
            }
            const receiver =
                callee.kind === "method" || callee.kind === "intrinsic"
                    ? callee.receiver
                    : undefined;
            if (!receiver || !isParameter(receiver)) return;
            const name =
                callee.kind === "method"
                    ? callee.name
                    : callee.kind === "intrinsic"
                      ? /\.prototype\.(\w+)$/.exec(callee.name)?.[1]
                      : undefined;
            if (name === undefined || each !== fn) other = true;
            else methods.add(name);
            accounted.add(receiver);
        });
    for (const each of functions)
        walkFunction(each, (expression) => {
            if (isParameter(expression) && expression.kind !== "view") {
                // A read some member or method use holds, through its views.
                let held = false;
                for (const use of accounted) {
                    let read = use;
                    while (read.kind === "view") read = read.value;
                    if (read === expression) held = true;
                }
                if (!held) other = true;
            }
        });
    indices.delete(index);
    return other ? undefined : { members: [...members], methods: [...methods] };
}

/** The refusal of `reader` (a function called with an event) using it other than by reading its members. */
export function eventReaderRefusal(reader: string): string {
    return `${reader} does other than read the members of the event it is called with: it is not spelled yet.`;
}

/** The event families a record serves, and their native events. */
const RECORD_EVENTS = {
    pointer: { cpp: "bbl::PlatformMouseEvent", members: MOUSE_EVENT_MEMBERS },
    keyboard: {
        cpp: "bbl::PlatformKeyboardEvent",
        members: KEYBOARD_EVENT_MEMBERS,
    },
} as const;

/** The event families whose listeners and predicates a record serves. */
export type RecordEventFamily = keyof typeof RECORD_EVENTS;

/** Whether a listener family's event a record serves. */
export function isRecordEventFamily(
    family: string,
): family is RecordEventFamily {
    return Object.hasOwn(RECORD_EVENTS, family);
}

/** The native event a record family's function is called with (`bbl::PlatformMouseEvent`). */
export function recordEventCpp(family: RecordEventFamily): string {
    return RECORD_EVENTS[family].cpp;
}

/**
 * A member's value in a record: the native field, as a value, where the
 * event carries the payload it is on, else undefined, as the browser reads a
 * member another interface declares (a SubmitEvent's clientX, a MouseEvent's
 * pointerId).
 */
function recordFieldCpp(member: PlatformEventMember): string {
    const field = `event.${member.field}`;
    const value =
        member.kind === "integer"
            ? `bbl::ir::Value(static_cast<double>(${field}))`
            : `bbl::ir::Value(${field})`;
    if (member.payload === undefined) return value;
    const carried =
        member.payload === "mouse"
            ? "event.has_mouse_payload()"
            : "event.payload_kind == bbl::DomInputEventKind::Pointer";
    return `(${carried} ? ${value} : bbl::ir::Value())`;
}

/**
 * The conversion of a `family` event to the record a function reading it
 * takes: the members it reads (`MOUSE_EVENT_MEMBERS`,
 * `KEYBOARD_EVENT_MEMBERS`, the native event's fields) and the methods it
 * calls on it during the dispatch (`DOM_EVENT_METHODS`), filled at each
 * call; `reader` names the function in a refusal of another member.
 */
export function eventRecordCpp(
    family: RecordEventFamily,
    use: EventParameterUse,
    reader: string,
    refuse: (message: string) => never,
): string {
    const event = `const ${recordEventCpp(family)}`;
    const fields = [
        ...use.members.map((name) => {
            const member = RECORD_EVENTS[family].members.get(name);
            return member
                ? recordFieldCpp(member)
                : refuse(
                      `${reader}'s read of its event's ${name} is not spelled yet.`,
                  );
        }),
        ...use.methods.map((method) => {
            const native = DOM_EVENT_METHODS.get(method);
            return native
                ? `bbl::ir::event_method(event, +[](${event}& dispatched) { dispatched.${native}(); })`
                : refuse(
                      `${reader}'s call of its event's ${method} is not spelled yet.`,
                  );
        }),
    ];
    const names = [...use.members, ...use.methods].map((name) =>
        stringLiteral(name),
    );
    return `[](${event}& event) { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({${names.join(", ")}}); return bbl::ir::make_object(shape, {${fields.join(", ")}}); }`;
}
