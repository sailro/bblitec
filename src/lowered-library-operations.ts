/**
 * A lowered library's public functions (`LOWERED_LIBRARIES`) as engine
 * operations of the IR pipeline: the shapes of each one's parameters and
 * result are its record model's (`PinnedRecordModel.functionShape`), its
 * call the native function of its name in the library's generated header
 * (`loweredLibraryHeader`).
 */
import ts from "typescript";
import { cppIdentifier, snakeCase } from "./cpp-literals.js";
import { pinnedRecordHandleKind } from "./compiler/data-types.js";
import {
    LOWERED_LIBRARIES,
    loweredRecordOfHandle,
} from "./compiler/lowered-record-surface.js";
import type { EngineObjectKind } from "./compiler/data-types/handles.js";
import type {
    EngineArgument,
    EngineOperation,
    PreparedCall,
    SpelledField,
} from "./engine-operations.js";
import { sharedPinnedContext } from "./lowering/context.js";
import type { PinnedRecordModel } from "./lowering/pinned-record-lowerer.js";
import type { RecordShape } from "./lowering/record-shapes.js";

/** A lowered library's public function, read off its pinned declaration. */
interface LoweredLibraryFunction {
    readonly entry: (typeof LOWERED_LIBRARIES)[number];
    readonly model: PinnedRecordModel;
    readonly parameters: readonly RecordShape[];
    readonly result: RecordShape;
    readonly native: string;
}

const functions = new Map<string, LoweredLibraryFunction | undefined>();

function loweredLibraryFunction(
    name: string,
): LoweredLibraryFunction | undefined {
    if (!functions.has(name)) {
        const entry = LOWERED_LIBRARIES.find(({ library }) =>
            library.roots.has(name),
        );
        const model = entry?.library.model(sharedPinnedContext());
        const shape =
            entry &&
            model?.functionShape(
                model.functionDeclaration(entry.library.roots.get(name)!, name),
            );
        functions.set(
            name,
            entry && model && shape?.kind === "function"
                ? {
                      entry,
                      model,
                      parameters: shape.parameters,
                      result: shape.result,
                      native: `bbl::${cppIdentifier(snakeCase(name))}`,
                  }
                : undefined,
        );
    }
    return functions.get(name);
}

/** A shape present: an optional's value, else itself. */
function present(shape: RecordShape): RecordShape {
    return shape.kind === "optional" ? shape.value : shape;
}

/** The engine object a record shape is held as, by its pinned name. */
function recordHandle(shape: RecordShape): EngineObjectKind | undefined {
    const value = present(shape);
    return value.kind === "record"
        ? pinnedRecordHandleKind(value.name)
        : undefined;
}

/** A tuple of numbers' arity. */
function numberTuple(shape: RecordShape): number | undefined {
    return shape.kind === "tuple" &&
        shape.elements.every((element) => element.kind === "number")
        ? shape.elements.length
        : undefined;
}

/**
 * A lowered library's public function as an engine operation: its records
 * held as engine objects, every other parameter spelled by the call the
 * engine reach prepared (`loweredLibraryCall`).
 */
export function loweredLibraryOperation(
    name: string,
): EngineOperation | undefined {
    const fn = loweredLibraryFunction(name);
    if (!fn) return undefined;
    const handles = fn.parameters.map(recordHandle);
    const result = present(fn.result);
    const promised = result.kind === "promise" ? result.value : undefined;
    const handle = recordHandle(result);
    return {
        // What the library adds to a scene draws in the scene's own pass.
        features: [
            fn.entry.feature,
            ...(handles.includes("scene") ? fn.entry.sceneFeatures : []),
        ],
        parameters: handles.map(
            (kind): EngineArgument =>
                kind ? { kind: "handle", handle: kind } : { kind: "bag", spell: () => "" },
        ),
        required: fn.parameters.filter((shape) => shape.kind !== "optional")
            .length,
        spell: () => "",
        ...(handle && !promised ? { result: handle } : {}),
        ...(promised || numberTuple(result) !== undefined
            ? { value: true as const }
            : {}),
        synchronous: !promised,
    };
}

/** An option the call passes: its name, and whether the run may leave it absent. */
export interface LoweredLibraryOption {
    readonly name: string;
    readonly optional: boolean;
}

/**
 * The options each parameter of a library function takes from its
 * argument's type (`type`), where the parameter is an options record of the
 * library.
 */
export function loweredLibraryOptions(
    name: string,
    types: readonly (ts.Type | undefined)[],
): readonly (readonly LoweredLibraryOption[] | undefined)[] {
    const fn = loweredLibraryFunction(name)!;
    return fn.parameters.map((shape, index) => {
        const type = types[index];
        return type && optionsRecord(fn, shape)
            ? type.getProperties().map((property) => ({
                  name: property.name,
                  optional: (property.flags & ts.SymbolFlags.Optional) !== 0,
              }))
            : undefined;
    });
}

/** The options record of the library a parameter takes, by its pinned name. */
function optionsRecord(
    fn: LoweredLibraryFunction,
    shape: RecordShape,
): string | undefined {
    const value = present(shape);
    return value.kind === "record" &&
        !pinnedRecordHandleKind(value.name) &&
        fn.entry.library.records.includes(value.name)
        ? value.name
        : undefined;
}

/**
 * A call of a library function over its operands, `options` the options
 * its options records take (`loweredLibraryOptions`): each argument in its
 * parameter's native form (an omitted one its default), the result held as
 * the program reads it.
 */
export function loweredLibraryCall(
    name: string,
    options: readonly (readonly LoweredLibraryOption[] | undefined)[],
): PreparedCall {
    const fn = loweredLibraryFunction(name)!;
    return (engine, operands) => {
        const args = fn.parameters.map((shape, index) => {
            const operand = operands[index];
            return operand && argumentCpp(fn, shape, operand, engine, options[index]);
        });
        while (args.length > 0 && args.at(-1) === undefined) args.pop();
        const call = `${fn.native}(${args.map((arg) => arg ?? "{}").join(", ")})`;
        const result = present(fn.result);
        if (result.kind === "promise")
            return result.value.kind === "void"
                ? `bbl::ir::promise_void(${call})`
                : `bbl::ir::promise_value(${call}, [](${fn.model.cppType(result.value)} value) { return bbl::ir::box_engine(std::move(value)); })`;
        return numberTuple(result) === undefined
            ? call
            : `bbl::ir::tuple_value(${call})`;
    };
}

function argumentCpp(
    fn: LoweredLibraryFunction,
    shape: RecordShape,
    operand: SpelledField,
    engine: string,
    options: readonly LoweredLibraryOption[] | undefined,
): string {
    const value = present(shape);
    const handle = recordHandle(value);
    const held = (kind: EngineObjectKind): string =>
        operand.handle === kind
            ? operand.cpp
            : (operand.asHandle?.(kind) ??
              operand.fail(`A ${kind} the library takes is not held here.`));
    switch (handle) {
        case "engine":
            return `bbl::StoredEngine(${held("engine")})`;
        case "scene":
            return `${held("scene")}.state`;
        case "material":
            return `bbl::library::pbr_material(bbl::StoredEngine(${engine}), ${held("material")})`;
        case undefined:
            break;
        default:
            return held(handle);
    }
    const record = optionsRecord(fn, value);
    if (record && options)
        return optionsCpp(fn.model, record, operand, options);
    // A union of the library's records: the one the operand holds.
    if (value.kind === "variant") {
        const arms = value.members.map(recordHandle);
        return operand.handle && arms.includes(operand.handle)
            ? operand.cpp
            : operand.fail(
                  "A library argument other than one of the records its union names is not spelled yet.",
              );
    }
    const arity = numberTuple(value);
    if (arity !== undefined)
        return `bbl::js::Tuple<${arity}>{${(
            operand.lanes?.(arity) ??
            operand.fail(`A library argument of ${arity} numbers is not held as a tuple here.`)
        ).join(", ")}}`;
    const scalar = scalarCpp(value, operand);
    return (
        scalar ??
        operand.fail(
            `A library argument of the native type ${fn.model.cppType(value)} is not spelled yet.`,
        )
    );
}

/** The record model of the lowered library record a handle kind names, with the record. */
function heldRecordModel(
    handle: EngineObjectKind,
): { model: PinnedRecordModel; record: string } | undefined {
    const held = loweredRecordOfHandle(handle);
    return (
        held && {
            model: held.library.model(sharedPinnedContext()),
            record: held.record,
        }
    );
}

/**
 * `owner.<name>` of a lowered library record the program holds as `handle`:
 * the record model's read of the member, as the program holds its shape
 * (a primitive, a record it holds, a nullable value boxed); undefined for
 * no library record, a refusal for a member the IR does not read yet.
 */
export function loweredRecordRead(
    handle: EngineObjectKind,
    owner: string,
    name: string,
    fail: (message: string) => never,
):
    | {
          readonly cpp: string;
          readonly handle?: EngineObjectKind;
          readonly primitive?: "number" | "boolean" | "string";
          readonly value?: true;
      }
    | undefined {
    const held = heldRecordModel(handle);
    if (!held) return undefined;
    const { model, record } = held;
    const member =
        model.record(record).members().get(name) ??
        fail(`${record}.${name} is not a member the native library reads.`);
    const read = model.memberRead(`(${owner})`, record, name);
    const shape = member.shape;
    switch (shape.kind) {
        case "number":
        case "boolean":
        case "string":
            return { cpp: read, primitive: shape.kind };
        case "record": {
            const kind = pinnedRecordHandleKind(shape.name);
            if (kind) return { cpp: read, handle: kind };
            break;
        }
        case "tuple":
            if (numberTuple(shape) !== undefined)
                return { cpp: `bbl::ir::tuple_value(${read})`, value: true };
            break;
        case "optional": {
            // `T | null`: null where the record holds none.
            const value = shape.value;
            if (value.kind === "number")
                return { cpp: `bbl::ir::nullable_number(${read})`, value: true };
            if (value.kind === "error")
                return {
                    cpp: `bbl::ir::nullable_error(bbl::library::nullable_error(${read}))`,
                    value: true,
                };
            if (value.kind === "record" && pinnedRecordHandleKind(value.name))
                return {
                    cpp: `bbl::ir::nullable_engine(bbl::library::nullable_handle(${read}))`,
                    value: true,
                };
            break;
        }
    }
    return fail(
        `${record}.${name} of the native type ${model.cppType(shape)} is not read by the IR yet.`,
    );
}

/**
 * `owner.<name> = value` on a lowered library record the program holds as
 * `handle`: the record model's store of a primitive member; undefined for
 * no library record.
 */
export function loweredRecordWrite(
    handle: EngineObjectKind,
    owner: string,
    name: string,
    value: SpelledField,
): string | undefined {
    const held = heldRecordModel(handle);
    if (!held) return undefined;
    const { model, record } = held;
    const member = model.record(record).members().get(name);
    const stored = member && scalarCpp(present(member.shape), value);
    return stored
        ? `${model.memberWrite(`(${owner})`, record, name, stored)};`
        : value.fail(`A store to ${record}.${name} is not spelled yet.`);
}

/**
 * `node.rotation.<axis> = value` on a lowered library's scene node: its
 * Euler proxy's setter (`library::node_euler_write`), which updates the
 * quaternion its world composes; undefined for another object or vector.
 */
export function loweredNodeRotationWrite(
    handle: EngineObjectKind,
    owner: string,
    vector: string,
    axis: string,
    value: () => string,
): string | undefined {
    const held = loweredRecordOfHandle(handle);
    const lane = ["x", "y", "z"].indexOf(axis);
    return held &&
        held.record === held.library.node &&
        vector === "rotation" &&
        lane >= 0
        ? `bbl::library::node_euler_write(*${owner}, ${lane}, ${value()});`
        : undefined;
}

/** A number, boolean or string operand in its native form; undefined for another shape. */
function scalarCpp(
    shape: RecordShape,
    field: SpelledField,
): string | undefined {
    switch (shape.kind) {
        case "number":
            return field.number?.() ?? `bbl::ir::to_number(${field.cpp})`;
        case "boolean":
            return field.boolean?.() ?? `bbl::ir::truthy(${field.cpp})`;
        case "string":
            return field.text?.() ?? `bbl::ir::to_string(${field.cpp})`;
        default:
            return undefined;
    }
}

/**
 * A library options record filled member by member from the options the
 * call passes: an object literal's own fields after those it copies, or a
 * record held as a value, read once; one the run may leave absent is left
 * to the library's normalization.
 */
function optionsCpp(
    model: PinnedRecordModel,
    record: string,
    bag: SpelledField,
    options: readonly LoweredLibraryOption[],
): string {
    const members = model.record(record).members();
    // `read`: a property of a record read at run time, absent where the
    // run leaves it nullish.
    const store = (
        option: LoweredLibraryOption,
        field: SpelledField,
        read: boolean,
    ): string => {
        const member = members.get(option.name);
        const value = member && scalarCpp(present(member.shape), field);
        if (!value)
            return bag.fail(
                `${record}.${option.name} is not an option the IR spells yet.`,
            );
        const write = `${model.memberWrite("options", record, option.name, value)};`;
        return read && option.optional
            ? `if (!bbl::ir::is_nullish(${field.cpp})) ${write}`
            : write;
    };
    const own = bag.copied?.names ?? bag.names;
    const ownField = (name: string) => (bag.copied?.field ?? bag.field)?.(name);
    const statements: string[] = [];
    const copiedFrom = bag.copied?.source() ?? (own ? undefined : bag);
    const copied = options.filter((option) => !own?.includes(option.name));
    if (copiedFrom && copied.length > 0)
        statements.push(
            `${(
                copiedFrom.readOnce ??
                bag.fail(`${record}'s options are not a record read here.`)
            )(
                (property) =>
                    `[&]() { ${copied.map((option) => store(option, property(option.name), true)).join(" ")} }()`,
            )};`,
        );
    for (const option of options) {
        if (!own?.includes(option.name)) continue;
        statements.push(
            store(
                option,
                ownField(option.name) ??
                    bag.fail(`${record}'s ${option.name} is not read here.`),
                false,
            ),
        );
    }
    return `[&]() { ${model.cppType({ kind: "record", name: record })} options{}; ${statements.join(" ")} return options; }()`;
}
