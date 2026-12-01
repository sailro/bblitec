/**
 * What a function taking a platform event does with it, and the record of
 * a pointer event its reads are served by: DOM listeners reading their
 * event (`intrinsics.ts`) and engine predicates called with one
 * (`emit-engine.ts`) share them.
 */
import { DOM_EVENT_METHODS } from "../compiler/dom-listeners.js";
import { MOUSE_EVENT_NUMBERS } from "../compiler/properties.js";
import { stringLiteral } from "../cpp-literals.js";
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
 * them, and the methods it calls directly on it in its own body, each a
 * name; undefined where it does anything else with it (passes it, stores
 * through it, reassigns it, calls a method of it from a nested function,
 * which may run after the dispatch).
 */
export function eventParameterUse(
    fn: IrFunction,
    functions: readonly IrFunction[],
): EventParameterUse | undefined {
    const [parameter] = fn.parameters;
    if (
        fn.parameters.length !== 1 ||
        !parameter ||
        parameter.rest ||
        parameter.initializer ||
        parameter.local.reassigned
    )
        return undefined;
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
    return other
        ? undefined
        : { members: [...members], methods: [...methods], async: fn.async };
}

/** The refusal of `reader` (a function called with an event) using it other than by reading its members. */
export function eventReaderRefusal(reader: string): string {
    return `${reader} does other than read the members of the event it is called with: it is not spelled yet.`;
}

/**
 * The conversion of a pointer event (`bbl::PlatformMouseEvent`) to the
 * record a function reading it takes: the members it reads
 * (`MOUSE_EVENT_NUMBERS`, the native event's fields) and the methods it
 * calls on it during the dispatch (`DOM_EVENT_METHODS`), filled at each
 * call; `reader` names the function in a refusal of another member.
 */
export function pointerEventRecordCpp(
    use: EventParameterUse,
    reader: string,
    refuse: (message: string) => never,
): string {
    const event = "const bbl::PlatformMouseEvent";
    const fields = [
        ...use.members.map((member) => {
            const field = MOUSE_EVENT_NUMBERS.get(member);
            return field
                ? `bbl::ir::Value(static_cast<double>(event.${field}))`
                : refuse(
                      `${reader}'s read of its event's ${member} is not spelled yet.`,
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
