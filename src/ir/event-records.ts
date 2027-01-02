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
    TOUCH_EVENT_MEMBERS,
    refusedPropertyReason,
    TOUCH_NUMBER_FIELDS,
    domEventTargetCpp,
    type PlatformEventMember,
} from "../compiler/properties.js";
import { libraryName } from "../compiler/symbols.js";
import { webStorageAreaCpp } from "../compiler/web-storage.js";
import { stringLiteral } from "../cpp-literals.js";
import { callbackFunction, unview } from "./engine.js";
import {
    soleClassMethod,
    type IrCallee,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrLocal,
    type IrProgram,
} from "./model.js";
import { walkFunction } from "./walk.js";

/** The program an event's use is found in: its functions and classes. */
export type EventProgram = Pick<IrProgram, "functions" | "classes">;

/** What a one-parameter function does with its parameter (`eventParameterUse`). */
export interface EventParameterUse {
    readonly members: readonly string[];
    readonly methods: readonly string[];
    readonly async: boolean;
    /** The members read of a Touch anywhere among the functions, which a touch event's lists hold. */
    readonly touchMembers: readonly string[];
    /**
     * Whether the function passes the event on (`passedEventUse`): its
     * record holds the native event (`bbl::ir::native_event_key`).
     */
    readonly native?: true;
}

/**
 * The use of an event a function passes on, where `eventParameterUse`
 * finds none and the program calls none of its methods
 * (`eventMethodCalled`): every member of its family, read at the dispatch, and the
 * native event, which a native listener it reaches takes
 * (`bbl::ir::event_listener_value`).
 */
export function passedEventUse(family: RecordEventFamily): EventParameterUse {
    return {
        members: [
            "target",
            "currentTarget",
            "relatedTarget",
            "type",
            "bubbles",
            "cancelable",
            "composed",
            "defaultPrevented",
            "isTrusted",
            "timeStamp",
            ...RECORD_EVENTS[family].members.keys(),
            ...(family === "pointer"
                ? ["deltaMode", "getCoalescedEvents"]
                : []),
            ...(family === "gamepad" ? ["gamepad"] : []),
            ...(family === "storage"
                ? ["key", "oldValue", "newValue", "storageArea"]
                : []),
        ],
        methods: [...DOM_EVENT_METHODS.keys(), "composedPath"],
        async: false,
        touchMembers: [],
        native: true,
    };
}

/**
 * What `fn` does with its one parameter, among `program`'s functions
 * (which a closure reading it may be): the members it reads, in any of
 * them or in a program function or `this` method it passes it to that
 * does the same, and the methods it calls directly on it in its own body
 * or in such a helper's, each a name, where the helper is synchronous, its
 * call is in the caller's own body and is the helper's only use
 * (`soleCall`); stored as a field of an object literal no read of the
 * program names (`readsProperty`), it holds no member; undefined where it
 * does anything else with it (passes it elsewhere, stores through it,
 * reassigns it, calls a method of it from a nested function, which may run
 * after the dispatch).
 */
interface EventProgramIndex {
    readonly touchMembers: readonly string[];
    readonly readProperties: ReadonlySet<string>;
    readonly capturersByLocal: ReadonlyMap<IrLocal, readonly IrFunction[]>;
    /** What `onlyTestsParameter` found of each function asked. */
    readonly onlyTests: Map<IrFunction, boolean>;
}

const eventProgramIndexes = new WeakMap<
    readonly IrFunction[],
    EventProgramIndex
>();

function eventProgramIndex(program: EventProgram): EventProgramIndex {
    const cached = eventProgramIndexes.get(program.functions);
    if (cached) return cached;
    const touchMembers = new Set<string>();
    const readProperties = new Set<string>();
    const capturersByLocal = new Map<IrLocal, IrFunction[]>();
    for (const each of program.functions) {
        for (const captured of each.captures) {
            let list = capturersByLocal.get(captured);
            if (!list) capturersByLocal.set(captured, (list = []));
            list.push(each);
        }
        walkFunction(each, (expression) => {
            if (expression.kind === "property") {
                readProperties.add(expression.name);
                if (libraryName(expression.object.type) === "Touch")
                    touchMembers.add(expression.name);
            } else if (expression.kind === "element") {
                const index = unview(expression.index);
                if (
                    index.kind === "constant" &&
                    typeof index.value === "string"
                )
                    readProperties.add(index.value);
            }
        });
    }
    const index: EventProgramIndex = {
        touchMembers: [...touchMembers],
        readProperties,
        capturersByLocal,
        onlyTests: new Map(),
    };
    eventProgramIndexes.set(program.functions, index);
    return index;
}

export function eventParameterUse(
    fn: IrFunction,
    program: EventProgram,
): EventParameterUse | undefined {
    if (fn.parameters.length !== 1) return undefined;
    const index = eventProgramIndex(program);
    const use = parameterUse(fn, 0, program, index, new Map());
    if (!use) return undefined;
    return { ...use, async: fn.async, touchMembers: index.touchMembers };
}

/**
 * What the one of `functions` the run calls with an event may do with it
 * (`eventParameterUse`): all that each does; undefined where one does
 * anything else, or takes more than the event.
 */
export function eventUseOfAny(
    functions: readonly IrFunction[],
    program: EventProgram,
): EventParameterUse | undefined {
    const uses: EventParameterUse[] = [];
    for (const fn of functions) {
        if (fn.parameters.length === 0) continue;
        const use = eventParameterUse(fn, program);
        if (!use) return undefined;
        uses.push(use);
    }
    const [first, ...others] = uses;
    if (!first || others.length === 0) return first;
    const all = (key: "members" | "methods"): string[] => [
        ...new Set(uses.flatMap((use) => use[key])),
    ];
    return {
        members: all("members"),
        methods: all("methods"),
        // An async function's own methods alone may run after the dispatch.
        async: uses.some((use) => use.async && use.methods.length > 0),
        touchMembers: first.touchMembers,
    };
}

/** Whether every read of `fn`'s first parameter asks its truth alone: a test, or an operand of `!`, `&&` or `||` of one. */
export function onlyTestsParameter(
    fn: IrFunction,
    program: EventProgram,
): boolean {
    const { onlyTests, capturersByLocal } = eventProgramIndex(program);
    const known = onlyTests.get(fn);
    if (known !== undefined) return known;
    const local = fn.parameters[0]!.local;
    const tested = new Set<IrExpression>();
    const test = (value: IrExpression | undefined): void => {
        if (!value) return;
        const read = unview(value);
        if (tested.has(read)) return;
        tested.add(read);
        if (read.kind === "logical" && read.operator !== "??") {
            test(read.left);
            test(read.right);
        }
    };
    const reads: IrExpression[] = [];
    for (const each of [fn, ...(capturersByLocal.get(local) ?? [])])
        walkFunction(
            each,
            (value) => {
                if (value.kind === "local" && value.local === local)
                    reads.push(value);
                else if (value.kind === "conditional") test(value.test);
                else if (value.kind === "unary" && value.operator === "!")
                    test(value.operand);
                // The event itself is never what `&&` stops at.
                else if (value.kind === "logical" && value.operator === "&&")
                    test(value.left);
            },
            (statement) => {
                if (statement.kind === "if" || statement.kind === "loop")
                    test(statement.test);
            },
        );
    const only = !local.reassigned && reads.every((read) => tested.has(read));
    onlyTests.set(fn, only);
    return only;
}

/**
 * What `fn` does with its parameter at `index` (`eventParameterUse`);
 * `visiting` holds the parameters whose use is being found, by function,
 * a call passing one on again adding nothing.
 */
function parameterUse(
    fn: IrFunction,
    index: number,
    program: EventProgram,
    programIndex: EventProgramIndex,
    visiting: Map<IrFunction, Set<number>>,
): Pick<EventParameterUse, "members" | "methods"> | undefined {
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
    const aliases = new Set<IrLocal>([parameter.local]);
    const isParameter = (expression: IrExpression): boolean => {
        const read = unview(expression);
        return read.kind === "local" && aliases.has(read.local);
    };
    const members = new Set<string>();
    const methods = new Set<string>();
    const accounted = new Set<IrExpression>();
    // Only `fn` and functions capturing an alias can name any local in `aliases`.
    const relevantFunctions = new Set<IrFunction>([fn]);
    const addRelevant = (local: IrLocal): void => {
        relevantFunctions.add(local.function);
        const capturers = programIndex.capturersByLocal.get(local);
        if (capturers)
            for (const each of capturers) relevantFunctions.add(each);
    };
    addRelevant(parameter.local);
    // Non-reassigned locals bound to the event (such as destructuring temps
    // `const { code, type } = event as KeyboardEvent`) alias it.
    let grew = true;
    while (grew) {
        grew = false;
        for (const each of [...relevantFunctions])
            walkFunction(
                each,
                () => {},
                (statement) => {
                    if (
                        statement.kind === "declare" &&
                        !statement.local.reassigned &&
                        !aliases.has(statement.local) &&
                        statement.initializer &&
                        isParameter(statement.initializer)
                    ) {
                        aliases.add(statement.local);
                        addRelevant(statement.local);
                        accounted.add(statement.initializer);
                        grew = true;
                    }
                },
            );
    }
    let other = false;
    for (const each of relevantFunctions)
        walkFunction(each, (expression) => {
            if (expression.kind === "object") {
                expression.fields.forEach((field, at) => {
                    const name = expression.layout.fields[at]?.name;
                    if (
                        isParameter(field) &&
                        name !== undefined &&
                        !programIndex.readProperties.has(name)
                    )
                        accounted.add(field);
                });
                return;
            }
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
                      : callee.kind === "method"
                        ? thisMethod(callee, each, program.classes)
                        : undefined;
            if (called) {
                // Passed to a program function that reads its members:
                // its reads are the record's too, and its method calls
                // where it runs during this function's call alone.
                expression.arguments.forEach((argument, at) => {
                    if (!isParameter(argument.value)) return;
                    accounted.add(argument.value);
                    if (argument.spread) other = true;
                    else if (!visiting.get(called)?.has(at)) {
                        const passed = parameterUse(
                            called,
                            at,
                            program,
                            programIndex,
                            visiting,
                        );
                        if (
                            !passed ||
                            (passed.methods.length > 0 &&
                                (each !== fn ||
                                    called.async ||
                                    called.generator ||
                                    !soleCall(program, called, expression)))
                        )
                            other = true;
                        else {
                            for (const name of passed.members)
                                members.add(name);
                            for (const name of passed.methods)
                                methods.add(name);
                        }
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
            else {
                methods.add(name);
            }
            accounted.add(receiver);
        });
    for (const each of relevantFunctions)
        walkFunction(each, (expression) => {
            if (isParameter(expression) && expression.kind !== "view") {
                // A read some member or method use holds, through its views.
                let held = false;
                for (const use of accounted)
                    if (unview(use) === expression) held = true;
                if (!held) other = true;
            }
        });
    indices.delete(index);
    return other ? undefined : { members: [...members], methods: [...methods] };
}

/**
 * The method a call on `this` (in `fn`, or captured from its method or
 * constructor) runs: its class's, where no class extending it, nor an
 * instance's field or accessor, runs another for the name.
 */
function thisMethod(
    callee: IrCallee & { kind: "method" },
    fn: IrFunction,
    classes: readonly IrClass[],
): IrFunction | undefined {
    const receiver = unview(callee.receiver);
    const cls =
        receiver.kind === "this"
            ? fn.owner
            : receiver.kind === "local" &&
                receiver.local.name === "this" &&
                !receiver.local.reassigned
              ? receiver.local.function.owner
              : undefined;
    return callee.optional
        ? undefined
        : soleClassMethod(cls, callee.name, classes);
}

/**
 * Whether `call` is the one use of `helper` in the program: no other call
 * of a function, method or super method of its name, no read of a property
 * of its name, and no closure of it, so no other value reaches its
 * parameters.
 */
function soleCall(
    program: EventProgram,
    helper: IrFunction,
    call: IrExpression,
): boolean {
    const name = helper.owner
        ? [...helper.owner.methods].find(([, each]) => each === helper)?.[0]
        : undefined;
    let sole = true;
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression === call) return;
            if (
                (expression.kind === "closure" &&
                    expression.function === helper) ||
                (expression.kind === "property" && expression.name === name)
            )
                sole = false;
            if (expression.kind !== "call") return;
            const callee = expression.callee;
            if (
                (callee.kind === "function" && callee.function === helper) ||
                (callee.kind === "value" &&
                    callbackFunction(callee.value) === helper) ||
                ((callee.kind === "method" || callee.kind === "super-method") &&
                    callee.name === name)
            )
                sole = false;
        });
    return sole;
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
    touch: { cpp: "bbl::PlatformTouchEvent", members: TOUCH_EVENT_MEMBERS },
    // A GamepadEvent's gamepad, the snapshot `navigator.getGamepads()`
    // makes (`gamepad_value`), over the engine the record takes.
    gamepad: {
        cpp: "bbl::PlatformGamepadEvent",
        members: new Map<string, PlatformEventMember>(),
    },
    transition: {
        cpp: "bbl::PlatformTransitionEvent",
        members: new Map<string, PlatformEventMember>([
            ["propertyName", { field: "property_name", kind: "string" }],
        ]),
    },
    storage: {
        cpp: "bbl::PlatformStorageEvent",
        members: new Map<string, PlatformEventMember>([
            ["url", { field: "url", kind: "string" }],
        ]),
    },
} as const;

/** The event families whose listeners and predicates a record serves. */
type RecordEventFamily = keyof typeof RECORD_EVENTS;

/** Whether a listener family's event a record serves. */
export function isRecordEventFamily(
    family: string,
): family is RecordEventFamily {
    return Object.hasOwn(RECORD_EVENTS, family);
}

// SDL dispatches individual samples. Only a trusted move contains a
// sample. The sample itself has an empty list; constructors read their init.
const emptySamplesCpp =
    "bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args) { return bbl::ir::make_array({}); })))";

function pointerSamplesCpp(): string {
    const fields = [
        ["type", "bbl::ir::Value(event.dom->type)"],
        ["timeStamp", "bbl::ir::Value(event.dom->time_stamp)"],
        ["isTrusted", "bbl::ir::Value(true)"],
        ["target", "std::get<1>(env)"],
        ["currentTarget", "bbl::ir::Value(bbl::js::Null{})"],
        ["relatedTarget", "bbl::ir::Value(bbl::js::Null{})"],
        ["defaultPrevented", "bbl::ir::Value(false)"],
        ["bubbles", "bbl::ir::Value(false)"],
        ["cancelable", "bbl::ir::Value(false)"],
        ["composed", "bbl::ir::Value(false)"],
        ["getCoalescedEvents", emptySamplesCpp],
        ...eventPayloadFields("PointerEvent"),
    ] as const;
    const names = fields.map(([name]) => stringLiteral(name));
    const values = fields.map(([, value]) => value);
    // Copy the payload and target, not a pointer to the dispatch. Most passed-on
    // events never inspect their samples. Materialize the object at first use
    // and share it across calls, but return a fresh array on each call.
    return `[&]() -> bbl::ir::Value {
        if (event.payload_kind != bbl::DomInputEventKind::Pointer) return {};
        if (!event.dom || !event.dom->trusted || event.dom->type != "pointermove") return ${emptySamplesCpp};
        auto saved = std::make_tuple(event, bbl::ir::event_target_value(${domEventTargetCpp("event", "target")}), bbl::ir::Value{});
        return bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::move(saved),
            [](auto& env, bbl::ir::Value, bbl::ir::Args) {
                auto& sample = std::get<2>(env);
                if (bbl::ir::is_nullish(sample)) {
                    const auto& event = std::get<0>(env);
                    static const auto& sample_shape = bbl::ir::Shape::literal({${names.join(", ")}});
                    sample = bbl::ir::make_object(sample_shape, {${values.join(", ")}});
                }
                return bbl::ir::make_array({sample});
            })));
    }()`;
}

function eventPayloadFields(name: string) {
    const entries =
        name === "KeyboardEvent" ? KEYBOARD_EVENT_MEMBERS : MOUSE_EVENT_MEMBERS;
    return [...entries]
        .filter(
            ([key, member]) =>
                (member.payload !== "pointer" || name === "PointerEvent") &&
                (!key.startsWith("delta") || name === "WheelEvent"),
        )
        .map(([key, member]) => [key, recordFieldCpp(member)] as const);
}

/** A created event and a listener's record expose the same native payload fields. */
export function constructedEventFieldsCpp(name: string): string {
    if (name === "Event") return "[](const auto&, const auto&) {}";
    const keyboard = name === "KeyboardEvent";
    const fields = eventPayloadFields(name).map(
        ([key, value]) => `put(${stringLiteral(key)}, ${value});`,
    );
    if (name === "WheelEvent")
        fields.push('put("deltaMode", bbl::ir::Value(0.0));');
    return `[](const bbl::OwnedDomEvent& owned, const auto& put) { const auto& event = ${keyboard ? "*owned.keyboard()" : "owned.mouse()"}; ${fields.join(" ")} }`;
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
    // A touch list: each Touch a record of its numbers (`TOUCH_NUMBER_FIELDS`).
    if (member.kind === "touch-list") {
        const names = [...TOUCH_NUMBER_FIELDS.keys()].map((name) =>
            stringLiteral(name),
        );
        const fields = [...TOUCH_NUMBER_FIELDS.values()].map(
            (field) => `bbl::ir::Value(touch.${field})`,
        );
        return `[&]() { static const bbl::ir::Shape& touch_shape = bbl::ir::Shape::literal({${names.join(", ")}}); bbl::js::Array<bbl::ir::Value> touches; for (const auto& touch : bbl::dom_touch_list(event, bbl::DomTouchListKind::${member.field})) touches.push_back(bbl::ir::make_object(touch_shape, {${fields.join(", ")}})); return bbl::ir::Value(touches); }()`;
    }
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
    engine?: string,
): string {
    const event = `const ${recordEventCpp(family)}`;
    // A Touch is a record of its numbers: a read of another member refuses.
    if (family === "touch")
        for (const name of use.touchMembers)
            if (!TOUCH_NUMBER_FIELDS.has(name))
                refuse(
                    refusedPropertyReason("touch", name) ??
                        `${reader}'s read of a Touch's ${name} is not spelled yet.`,
                );
    // A listener can keep its record beyond dispatch. Copy only the shared
    // flags for the fields that change while other listeners run, never a
    // pointer to the borrowed payload.
    const getters: string[] = [];
    const members = use.members.filter((name) => {
        if (name !== "defaultPrevented" && name !== "currentTarget")
            return true;
        const read =
            name === "defaultPrevented"
                ? "bbl::ir::Value(flags.is_default_prevented())"
                : `bbl::ir::event_target_value(${domEventTargetCpp("flags", "currentTarget")})`;
        getters.push(
            `bbl::ir::define_accessor(record, "${name}", bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<bbl::PlatformEventFlags>{event}, [](auto& env, bbl::ir::Value, bbl::ir::Args) { const auto& flags = std::get<0>(env); return ${read}; }))), {});`,
        );
        return false;
    });
    const valueMethod = (method: string) => {
        if (family === "pointer" && method === "getCoalescedEvents")
            return pointerSamplesCpp();
        if (method === "composedPath")
            return `bbl::ir::event_value_method(event, +[](${event}& dispatched) { return bbl::ir::event_composed_path_value(dispatched); })`;
    };
    const fields = [
        ...members.map((name) => {
            // Its target, the native DOM target boxed: what an element
            // interface's `instanceof` tests (`dom_instance_target`).
            if (name === "target")
                return `bbl::ir::event_target_value(${domEventTargetCpp("event", "target")})`;
            if (name === "relatedTarget")
                return `bbl::ir::event_target_value(${domEventTargetCpp("event", "relatedTarget")})`;
            if (name === "type")
                return "bbl::ir::Value(event.dom ? event.dom->type : std::string{})";
            if (
                name === "bubbles" ||
                name === "cancelable" ||
                name === "composed"
            )
                return `bbl::ir::Value(event.dom && event.dom->${name})`;
            if (name === "isTrusted")
                return "bbl::ir::Value(event.dom ? event.dom->trusted : true)";
            if (name === "timeStamp")
                return "bbl::ir::Value(event.dom ? event.dom->time_stamp : 0.0)";
            if (name === "deltaMode") return "bbl::ir::Value(0.0)";
            if (name === "data") return "bbl::ir::Value(bbl::js::Null{})";
            const valueMethodCpp = valueMethod(name);
            if (valueMethodCpp) return valueMethodCpp;
            if (family === "gamepad" && name === "gamepad")
                return "bbl::ir::gamepad_value(*engine, event.gamepad)";
            if (
                family === "storage" &&
                (name === "key" || name === "oldValue" || name === "newValue")
            ) {
                const field =
                    name === "key"
                        ? "key"
                        : name === "oldValue"
                          ? "old_value"
                          : "new_value";
                return `(event.${field}.has_value() ? bbl::ir::Value(*event.${field}) : bbl::ir::Value(bbl::js::Null{}))`;
            }
            if (family === "storage" && name === "storageArea")
                return `(event.has_storage_area ? ${webStorageAreaCpp("localStorage")} : bbl::ir::Value(bbl::js::Null{}))`;
            const member: PlatformEventMember | undefined =
                RECORD_EVENTS[family].members.get(name);
            return member
                ? recordFieldCpp(member)
                : refuse(
                      `${reader}'s read of its event's ${name} is not spelled yet.`,
                  );
        }),
        ...use.methods
            .filter((method) => !use.members.includes(method))
            .map((method) => {
                const value = valueMethod(method);
                if (value) return value;
                const native = DOM_EVENT_METHODS.get(method);
                return native
                    ? `bbl::ir::event_method(event, +[](${event}& dispatched) { dispatched.${native}(); })`
                    : refuse(
                          `${reader}'s call of its event's ${method} is not spelled yet.`,
                      );
            }),
    ];
    if (use.native)
        fields.push(`bbl::ir::box_engine(bbl::js::BaseEventRef(event))`);
    const names = [
        ...[
            ...members,
            ...use.methods.filter((method) => !use.members.includes(method)),
        ].map((name) => stringLiteral(name)),
        ...(use.native ? ["bbl::ir::native_event_key"] : []),
    ];
    // A gamepad record reads the platform's state through the engine.
    const capture =
        family === "gamepad"
            ? `engine = &(${engine ?? refuse(`${reader} reads a gamepad without an engine.`)})`
            : "";
    const make = `bbl::ir::make_object(shape, {${fields.join(", ")}})`;
    const body = getters.length
        ? `auto record = ${make}; ${getters.join(" ")} return record;`
        : `return ${make};`;
    return `[${capture}](${event}& event) { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({${names.join(", ")}}); ${body} }`;
}

/**
 * A pointer or keyboard listener reading its event: called with its record
 * (`eventRecordCpp`); an async listener calls no method of it, as it may
 * call after the dispatch.
 */
export function eventReadingListener(
    family: string,
    use: EventParameterUse,
    engine: string | undefined,
    refuse: (message: string) => never,
    nativeCallbackCpp?: string,
): string {
    if (!isRecordEventFamily(family))
        return refuse(
            `A ${family} listener reading its event is not spelled yet.`,
        );
    if (use.async && use.methods.length > 0)
        refuse(
            "An async DOM listener calling its event's methods, which may run after the dispatch, is not spelled yet.",
        );
    const convert = eventRecordCpp(
        family,
        use,
        `A ${family} listener`,
        refuse,
        engine,
    );
    return nativeCallbackCpp
        ? `bbl::ir::native_event_reading_listener<${recordEventCpp(family)}>(${nativeCallbackCpp}, ${convert})`
        : `bbl::ir::event_reading_listener<${recordEventCpp(family)}>(listener, ${convert})`;
}
