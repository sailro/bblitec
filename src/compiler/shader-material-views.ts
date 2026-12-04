// A ShaderMaterial's built fields, read at generation, and the material
// views derived from them.
//
// The pin's `createShaderMaterial` builds `vertexSource`, `fragmentSource`,
// `uniformDecls`, `samplerDecls` and `storageBufferDecls` from its options,
// so a material whose shader variant generation knows reads each as the
// plain data the pin builds from that variant's options. Its slot maps
// (`_uniformValues`, `_textureSlots`, `_storageBufferSlots`) hold the
// values and resources bound at run time: a read copies the slot objects,
// which keep their identity, and a view given maps of its own slots by
// `Object.defineProperties` installs them (`install_shader_view_slots`).
//
// `createMaterialView(source, { features: 0 })` is an object inheriting the
// source. A program property an `Object.defineProperty` or
// `Object.defineProperties` statement redefines on it makes the view draw
// another program: compiled once per variant the source may have, from
// that variant's options with the redefinitions over them, and selected at
// run time from the view's variant (`derived_shader_variant_<site>`). The
// view keeps the source's slots, so a redefinition keeps the uniforms,
// samplers and storage buffers its source declares, and its program takes
// no uniform defaults (`viewProgramFact`).
import ts from "typescript";
import { writable } from "./emission-transaction.js";
import { jsonToValue } from "./json-value.js";
import type { LoweringServices } from "./lowering-services.js";
import {
    holdsRuntimeLeaf,
    isShaderMaterialType,
    optionsBinding,
    pinnedShaderMaterialField,
    recipeFactPolicy,
    shaderMaterialField,
    RuntimeLeaf,
    UnreadableLeaf,
    type ShaderDerivationContext,
} from "./shader-derivations.js";
import {
    shaderUniformValueLayout,
    typeComponents,
} from "../shader-material-programs.js";
import { bindingReferences } from "./binding-references.js";
import { everyForwardedArgumentUse } from "./parameter-effects.js";
import { someAnalysisNode } from "./analysis-walk.js";
import { isLibraryStatic } from "./symbols.js";
import {
    isSupportedFunction,
    functionKind,
    branchPath,
    outermostWrapper,
    statementsBeside,
    unwrapExpression,
} from "./syntax.js";
import type { DataStructField } from "./data-types.js";
import type { DataType } from "./data-types/model.js";
import type { Value } from "./types.js";
import {
    holdsMaterial,
    shaderVariantsOf,
    unreadableValue,
    withShaderVariants,
} from "./values/model.js";

/** A `createMaterialView` over a ShaderMaterial. */
export interface ShaderMaterialView {
    /** The source material as the view read it. */
    readonly source: Value;
    /** The declaration of the binding naming the source, when nothing rebinds it. */
    readonly sourceName?: ts.Identifier;
    /** Each program the view may draw, by variant name, to the source variant it derives from. */
    readonly programs: ReadonlyMap<string, string>;
    /** The programs the view was declared with, before any definition. */
    readonly declared: ReadonlyMap<string, string>;
    /** The programs each definition statement left the view with. */
    readonly defined: ReadonlyMap<ts.Statement, ReadonlyMap<string, string>>;
    /**
     * The source's variant is the run time's, so a program is selected
     * from the view's variant even where one variant is created.
     */
    readonly runtimeSource?: true;
}

export type ShaderMaterialViewContext = Omit<
    ShaderDerivationContext,
    | "hasStableNativeBinding"
    | "objectProperties"
    | "objectProperty"
    | "program"
    | "propertyName"
> &
    Pick<
        LoweringServices,
        | "allocateTemporaryCppName"
        | "compileShaderSource"
        | "conditions"
        | "dataLowerer"
        | "dataTypes"
        | "emit"
        | "expectArgumentCount"
        | "reachFeature"
        | "requireEngine"
    >;

/** A slot map: the declarations its entries follow, and what each entry holds. */
interface SlotMap {
    readonly declarations:
        "uniformDecls" | "samplerDecls" | "storageBufferDecls";
    /** The entry member holding the slot's value or resource, and its data type. */
    readonly held: "value" | "current";
    readonly heldType: DataType;
}

const SLOT_MAPS: Readonly<Record<string, SlotMap>> = {
    _uniformValues: {
        declarations: "uniformDecls",
        held: "value",
        heldType: { kind: "f32array" },
    },
    _textureSlots: {
        declarations: "samplerDecls",
        held: "current",
        heldType: {
            kind: "optional",
            inner: { kind: "handle", handle: "texture" },
        },
    },
    _storageBufferSlots: {
        declarations: "storageBufferDecls",
        held: "current",
        heldType: {
            kind: "optional",
            inner: { kind: "handle", handle: "storage-buffer" },
        },
    },
};

/** The native `ShaderDeclarationList` of a slot map's declarations. */
function nativeList(slots: SlotMap): string {
    return shaderMaterialField(slots.declarations)!.nativeList!.cpp;
}

/** A slot map's entry record as the program types it. */
interface SlotEntryType {
    readonly map: DataType;
    readonly entry: DataType & { kind: "struct" };
    readonly fields: readonly DataStructField[];
}

/**
 * The program's type of a slot map: a `Map` from names to records shared
 * by identity, holding `decl` and the member the slot holds (`SlotMap`) as
 * the pin's slot objects do.
 */
function slotEntryType(
    context: Pick<ShaderMaterialViewContext, "dataTypes" | "fail">,
    map: DataType | undefined,
    slots: SlotMap,
    node: ts.Node,
): SlotEntryType {
    const refuse = (): never =>
        context.fail(
            node,
            `A ShaderMaterial's slot map is a Map from names to records of 'decl' and '${slots.held}' (${context.dataTypes.cppType(slots.heldType)}), as the pin's slot objects are.`,
        );
    if (
        map?.kind !== "map" ||
        map.weak ||
        map.dictionary ||
        map.key.kind !== "string" ||
        map.value.kind !== "struct" ||
        !context.dataTypes.isReferenceStruct(map.value.name)
    )
        return refuse();
    const fields = context.dataTypes.structFields(map.value.name, node);
    if (
        !fields.every(
            (field) =>
                field.sourceName === "decl" ||
                (field.sourceName === slots.held &&
                    context.dataTypes.cppType(field.type) ===
                        context.dataTypes.cppType(slots.heldType)),
        )
    )
        return refuse();
    return { map, entry: map.value, fields };
}

/**
 * Whether a read of a slot map only reads its entries: `get`, `has`,
 * `size`, an iteration or a `new Map` copy. A read copies the material's
 * slots, so a write to it, or a map held to compare, would not be the
 * material's.
 */
function readsSlotEntries(expression: ts.Expression): boolean {
    const node = outermostWrapper(expression);
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
        const name = parent.name.text;
        if (name === "size") return true;
        return (
            ["get", "has", "keys", "values", "entries", "forEach"].includes(
                name,
            ) &&
            ts.isCallExpression(parent.parent) &&
            parent.parent.expression === parent
        );
    }
    if (ts.isForOfStatement(parent)) return parent.expression === node;
    return (
        ts.isNewExpression(parent) &&
        ts.isIdentifier(parent.expression) &&
        parent.expression.text === "Map" &&
        parent.arguments?.length === 1 &&
        parent.arguments[0] === node
    );
}

/**
 * `<material>._uniformValues`, `._textureSlots` or `._storageBufferSlots`:
 * a Map holding one new slot record per declaration of the material's
 * variant (`declarations`, as `readShaderMaterialFact` reads them), each
 * holding what the material's slot holds. A texture or storage slot
 * record's identity is registered as that slot
 * (`register_shader_slot_read`).
 */
function readSlotMap(
    context: Pick<
        ShaderMaterialViewContext,
        | "allocateTemporaryCppName"
        | "cppString"
        | "dataLowerer"
        | "dataTypes"
        | "emit"
        | "fail"
        | "reachFeature"
    >,
    expression: ts.PropertyAccessExpression,
    slots: SlotMap,
    data: unknown,
    declarations: Value,
    material: { readonly engine: string; readonly cpp: string },
): Value {
    const type = slotEntryType(
        context,
        context.dataLowerer.dataTypeAt(expression),
        slots,
        expression,
    );
    const items = Array.isArray(data) ? data : [];
    const decl = type.fields.find((field) => field.sourceName === "decl");
    const held = type.fields.find((field) => field.sourceName === slots.held);
    context.reachFeature("material:shader-slot-maps", expression);
    const map = context.allocateTemporaryCppName("shader_slots");
    context.emit(`${context.dataTypes.cppType(type.map)} ${map}{};`);
    const list = nativeList(slots);
    items.forEach((item: unknown, index) => {
        const name = String(Reflect.get(Object(item), "name"));
        const declCpp = decl
            ? context.dataLowerer.compileKnownValueForSink(
                  declarations.tupleElements![index]!,
                  decl.type,
                  expression,
              )
            : undefined;
        const heldCpp =
            slots.declarations === "uniformDecls"
                ? `bbl::shader_slot_uniform_value(${material.engine}, ${material.cpp}, ${context.cppString(name)}, ${context.cppString(String(Reflect.get(Object(item), "type")))}, ${typeComponents(String(Reflect.get(Object(item), "type")))}u)`
                : `bbl::${slots.declarations === "samplerDecls" ? "shader_slot_texture" : "shader_slot_storage_buffer"}(${material.engine}, ${material.cpp}, ${index}u)`;
        const entry = context.allocateTemporaryCppName("shader_slot");
        const parts = type.fields.map((field) =>
            context.dataTypes.structFieldInitializerCpp(
                field,
                field === decl ? declCpp! : field === held ? heldCpp : "{}",
            ),
        );
        const register =
            slots.declarations === "uniformDecls"
                ? ""
                : ` bbl::register_shader_slot_read(${material.engine}, ${material.cpp}, ${list}, ${index}u, ${entry}.weak_identity());`;
        context.emit(
            `{ auto ${entry} = ${context.dataLowerer.structAggregate(type.entry, parts)};${register} static_cast<void>(${map}.set(${context.cppString(name)}, std::move(${entry}))); }`,
        );
    });
    return context.dataLowerer.leafValue(map, type.map);
}

/** The text a refusal names an expression by. */
function spelled(node: ts.Node): string {
    return node.getSourceFile() ? node.getText() : "the material";
}

/**
 * The one reading of a ShaderMaterial field every variant `variants` names
 * gives, as plain data that may hold run-time leaves (`RuntimeLeaf`), or a
 * refusal naming why generation does not hold it.
 */
function variantsFieldReading(
    context: Pick<ShaderMaterialViewContext, "sceneManifest">,
    variants: readonly string[],
    field: string,
    node: ts.Node,
): { readonly data: unknown } | string {
    let found: unknown;
    for (const variant of variants) {
        const creations =
            context.sceneManifest.shaderDerivations.creationsOf(variant);
        if (creations.length === 0)
            return `'${spelled(node)}' reads a ShaderMaterial's '${field}'; the options shader variant '${variant}' was created from are not generation's.`;
        for (const facts of creations) {
            const read = pinnedShaderMaterialField(facts, field);
            if (typeof read === "string")
                return `'${spelled(node)}' reads a ShaderMaterial's '${field}', which generation does not hold for shader variant '${variant}': ${read}.`;
            const data = "json" in read ? read.json : read.partial;
            if (
                found !== undefined &&
                JSON.stringify(found) !== JSON.stringify(data)
            )
                return `'${spelled(node)}' reads a ShaderMaterial's '${field}', which differs between the materials it may be; the run time decides which.`;
            found = data;
        }
    }
    return { data: found };
}

/** `variantsFieldReading`'s plain data, refusing where generation does not hold it. */
function variantsField(
    context: Pick<ShaderMaterialViewContext, "fail" | "sceneManifest">,
    variants: readonly string[],
    field: string,
    node: ts.Node,
): unknown {
    const reading = variantsFieldReading(context, variants, field, node);
    return typeof reading === "string"
        ? context.fail(node, reading)
        : reading.data;
}

/**
 * A run-time leaf of a uniform's `defaultValue` the field copied
 * (`copies`): the lanes the material's creation initialized the uniform
 * from (`bbl::shader_uniform_creation_lane`), at the offset each variant
 * lays the uniform out at. `path` is the leaf's: item, member, then lane.
 * The pin's field holds the creation's own array, so one the program may
 * change after the creation is a value whose reads refuse
 * (`unreadableValue`): the material keeps only its numbers.
 */
function creationLaneLeaf(
    context: Pick<ShaderMaterialViewContext, "fail" | "sceneManifest">,
    variants: readonly string[],
    data: unknown,
    leaf: RuntimeLeaf,
    path: readonly (string | number)[],
    material: () => { readonly engine: string; readonly cpp: string },
    node: ts.Node,
): Value {
    const [item, , lane] = path;
    const name: unknown = Array.isArray(data)
        ? Reflect.get(Object(data[Number(item)]), "name")
        : undefined;
    if (leaf.shared)
        return unreadableValue(
            `'${spelled(node)}' reads a ShaderMaterial's '${String(path[1])}' of uniform '${String(name)}', the array its creation was given, which the program may change after the creation (${leaf.shared}); the material keeps only that array's numbers at its creation.`,
        );
    const slots = variants.map((variant) => {
        const program = context.sceneManifest.reachedShaderProgram(
            variant,
            node,
        );
        return typeof name === "string"
            ? shaderUniformValueLayout(program.uniforms).get(name)
            : undefined;
    });
    const slot = slots[0];
    if (
        !slot ||
        slots.some(
            (other) =>
                other?.offset !== slot.offset || other.count !== slot.count,
        )
    )
        context.fail(
            node,
            `'${spelled(node)}' reads a ShaderMaterial's uniform default at run time; the materials it may be lay that uniform out differently.`,
        );
    const { engine, cpp } = material();
    const read = (index: number): Value => ({
        kind: "number",
        cpp: `bbl::shader_uniform_creation_lane(${engine}, ${cpp}, ${slot.offset}u, ${index}u)`,
        dataType: { kind: "number" },
    });
    if (!leaf.lanes) return read(typeof lane === "number" ? lane : 0);
    return {
        kind: "tuple",
        cpp: "",
        tupleElements: Array.from({ length: slot.count }, (_, index) =>
            read(index),
        ),
    };
}

/**
 * `<material>.<field>` for a field generation reads as the plain data the
 * pin's `createShaderMaterial` builds (`shaderMaterialField`) or a slot
 * map: the plain data the material's variant was built with, the slots of
 * its declarations (`readSlotMap`), or a refusal. Undefined for any other
 * read.
 */
export function readShaderMaterialFact(
    context: Pick<
        ShaderMaterialViewContext,
        | "allocateTemporaryCppName"
        | "bindings"
        | "checker"
        | "cppString"
        | "dataLowerer"
        | "dataTypes"
        | "emit"
        | "fail"
        | "reachFeature"
        | "requireEngine"
        | "sceneManifest"
    >,
    owner: Value,
    expression: ts.PropertyAccessExpression,
): Value | undefined {
    const name = expression.name.text;
    const slots = Object.hasOwn(SLOT_MAPS, name) ? SLOT_MAPS[name] : undefined;
    if (!shaderMaterialField(name)?.built && !slots) return undefined;
    if (
        !holdsMaterial(owner) ||
        !isShaderMaterialType(
            context.checker.getTypeAtLocation(expression.expression),
        )
    )
        return undefined;
    if (slots && !readsSlotEntries(expression))
        context.fail(
            expression,
            `'${spelled(expression)}' reads a ShaderMaterial's '${name}' other than by 'get', 'has', 'size', an iteration or a 'new Map' copy; the read copies the material's slots, so a write to it or a map held from it is not the material's.`,
        );
    const variants = shaderVariantsOf(owner);
    if (!variants)
        context.fail(
            expression,
            `'${spelled(expression)}' reads a ShaderMaterial's '${name}', which its shader variant decides; this material's variant is decided at run time.`,
        );
    const field = slots?.declarations ?? name;
    const data = variantsField(context, variants, field, expression);
    // The leaves read the material once, where the field is read.
    let reader: { readonly engine: string; readonly cpp: string } | undefined;
    const readMaterial = (): {
        readonly engine: string;
        readonly cpp: string;
    } => {
        if (!reader) {
            const held = context.bindings.pinValueToTemporary(
                owner,
                "shader_material",
                expression.expression,
            );
            reader = {
                engine: context.requireEngine(held, expression),
                cpp: held.cpp,
            };
        }
        return reader;
    };
    const value = !holdsRuntimeLeaf(data)
        ? jsonToValue(context, recipeFactPolicy, data, expression)
        : jsonToValue(
              context,
              recipeFactPolicy,
              data,
              expression,
              (leaf, path) =>
                  leaf instanceof UnreadableLeaf
                      ? unreadableValue(leaf.refusal)
                      : leaf instanceof RuntimeLeaf
                        ? creationLaneLeaf(
                              context,
                              variants,
                              data,
                              leaf,
                              path,
                              readMaterial,
                              expression,
                          )
                        : undefined,
          );
    return slots
        ? readSlotMap(context, expression, slots, data, value, readMaterial())
        : value;
}

/**
 * The variants a ShaderMaterial generation knows only at run time may be:
 * every variant the program's `createShaderMaterial` calls create, those a
 * previous compile attempt reached after this point included
 * (`ShaderCreationsRequired`). The split records them.
 */
export function runtimeShaderVariants(
    context: Pick<LoweringServices, "reachShaderCreations" | "sceneManifest">,
): readonly string[] {
    context.reachShaderCreations();
    const variants = context.sceneManifest.shaderDerivations.createdVariants();
    context.sceneManifest.shaderDerivations.recordSplit(variants);
    return variants;
}

/** Whether a node is the target of an `Object.defineProperty` / `Object.defineProperties` call. */
function definesOn(checker: ts.TypeChecker, node: ts.Node): boolean {
    const call = outermostWrapper(node).parent;
    return (
        ts.isCallExpression(call) &&
        call.arguments[0] === outermostWrapper(node) &&
        (isLibraryStatic(
            checker,
            call.expression,
            "Object",
            "defineProperty",
        ) ||
            isLibraryStatic(
                checker,
                call.expression,
                "Object",
                "defineProperties",
            ))
    );
}

/** The statements after a view's declaration, and a definition's statement among them. */
interface DefinitionReach {
    readonly after: readonly ts.Statement[];
    readonly statement: ts.ExpressionStatement;
}

/**
 * The view's declaration and a definition's statement, when the statement
 * runs where the declaration does: after the view's `const` declaration,
 * or in an unreassigned parameter's body, including their blocks and `if`
 * branches, before every other use. Undefined for any other statement.
 */
function definitionReach(
    context: Pick<
        ShaderMaterialViewContext,
        "bindings" | "checker" | "symbols" | "unwrap"
    > &
        Pick<LoweringServices, "program">,
    call: ts.CallExpression,
    view: ts.Identifier,
): DefinitionReach | undefined {
    const statement = call.parent;
    const symbol = context.symbols.valueSymbol(view);
    const declaration = symbol?.valueDeclaration;
    const declared =
        declaration && ts.isVariableDeclaration(declaration)
            ? declaration.parent.parent
            : undefined;
    const body =
        declaration &&
        ts.isParameter(declaration) &&
        isSupportedFunction(declaration.parent)
            ? declaration.parent.body
            : undefined;
    const after =
        declared && ts.isVariableStatement(declared)
            ? statementsBeside(declared, "after")
            : body && ts.isBlock(body)
              ? body.statements
              : undefined;
    if (
        !ts.isExpressionStatement(statement) ||
        unwrapExpression(statement.expression) !== call ||
        !after ||
        !optionsBinding(context, view) ||
        "blocked" in
            branchPath(statement, (node) =>
                after.some((sibling) => sibling === node),
            )
    )
        return undefined;
    // Until then the view is only redefined, so the programs it may draw
    // are the ones its definitions derived. A reference on another branch
    // of an `if` holding the statement does not run before it.
    const between = bindingReferences(
        context.program,
        context.checker,
        symbol!,
    ).filter(
        (reference) =>
            reference.pos > (declared?.end ?? body!.pos) &&
            reference.end <= statement.pos &&
            !onOtherBranch(reference, statement),
    );
    return between.every(
        (reference) =>
            definitionOnlyReference(context, reference) &&
            ts.findAncestor(reference, ts.isFunctionLike) ===
                ts.findAncestor(declaration, ts.isFunctionLike),
    )
        ? { after, statement }
        : undefined;
}

/**
 * A direct definition or a helper using its parameter only for definitions.
 * This syntactic proof also covers calls on branches generation never enters.
 */
function definitionOnlyReference(
    context: Pick<LoweringServices, "checker" | "program">,
    reference: ts.Expression,
): boolean {
    return everyForwardedArgumentUse(context, reference, (use) => {
        if (definesOn(context.checker, use)) return true;
        const call = outermostWrapper(use).parent;
        return ts.isCallExpression(call) &&
            ts.isExpressionStatement(call.parent)
            ? undefined
            : false;
    });
}

/** Record one definition (including an inlined helper), joining its enclosing branches. */
function recordViewDefinition(
    context: Pick<
        ShaderMaterialViewContext,
        "bindings" | "checker" | "symbols" | "unwrap" | "fail"
    > &
        Pick<LoweringServices, "program">,
    call: ts.CallExpression,
    target: ts.Identifier,
    derived: ReadonlyMap<string, string>,
    reach: DefinitionReach | undefined,
): void {
    const view = context.bindings.lookupOptional(target)!;
    const facts = view.shaderMaterialView!;
    if (!reach)
        context.fail(
            call,
            "A ShaderMaterial view helper redefines an unobserved const or unreassigned parameter in its block or if branches.",
        );
    const { after, statement } = reach;
    const recorded: ShaderMaterialView = {
        ...facts,
        defined: new Map([...facts.defined, [statement, derived]]),
    };
    const top = after.find(
        (sibling) =>
            sibling.pos <= statement.pos && statement.end <= sibling.end,
    )!;
    const reachable = programsThrough(
        recorded,
        after.slice(0, after.indexOf(top) + 1),
        facts.declared,
    );
    const updated = withShaderVariants(view, [...reachable.keys()]);
    writable(updated).shaderMaterialView = { ...recorded, programs: reachable };
    context.bindings.rebindCompileTimeValue(target, updated);
}

/**
 * A synchronous inlined helper receives the programs reaching its call, not
 * the union of its caller's other branches. Its completed definitions are
 * rebound only after the parameter scope has been left.
 */
export function shaderViewCall(
    context: Pick<
        ShaderMaterialViewContext,
        "bindings" | "checker" | "symbols" | "unwrap" | "fail"
    > &
        Pick<LoweringServices, "program">,
    call: ts.Node,
    parameters: readonly ts.ParameterDeclaration[],
    values: readonly Value[],
): {
    readonly values: readonly Value[];
    capture(): () => void;
} {
    const entries: Array<{
        target: ts.Identifier;
        parameter: ts.Identifier;
        initial: ShaderMaterialView;
        statements: readonly ts.Statement[];
        reach: DefinitionReach | undefined;
    }> = [];
    const arguments_ = values.map((value, index) => {
        if (!value.shaderMaterialView || !ts.isCallExpression(call))
            return value;
        const argument = call.arguments[index];
        const parameter = parameters[index]?.name;
        const target = argument && context.unwrap(argument);
        if (
            !target ||
            !ts.isIdentifier(target) ||
            !parameter ||
            !ts.isIdentifier(parameter)
        )
            return value;
        const owner = parameters[index]!.parent;
        const body = isSupportedFunction(owner) ? owner.body : undefined;
        if (!body || !ts.isBlock(body)) return value;
        const facts = value.shaderMaterialView;
        const reach = definitionReach(context, call, target);
        const programs = reach
            ? programsThrough(
                  facts,
                  reach.after,
                  facts.declared,
                  reach.statement,
              )
            : facts.programs;
        const boundSource =
            facts.sourceName &&
            context.bindings.lookupOptional(facts.sourceName);
        const sourceIndex = values.findIndex(
            (argument) =>
                argument.cpp === facts.source.cpp ||
                argument.cpp === boundSource?.cpp,
        );
        const sourceParameter =
            sourceIndex < 0 ? undefined : parameters[sourceIndex]?.name;
        const initial: ShaderMaterialView = {
            ...facts,
            programs,
            declared: programs,
            defined: new Map(),
            ...(sourceParameter && ts.isIdentifier(sourceParameter)
                ? { sourceName: sourceParameter }
                : {}),
        };
        entries.push({
            target,
            parameter,
            initial,
            statements: body.statements,
            reach,
        });
        const updated = withShaderVariants(value, [...programs.keys()]);
        writable(updated).shaderMaterialView = initial;
        return updated;
    });
    return {
        values: arguments_,
        capture: () => {
            const updates = entries.flatMap(
                ({ target, parameter, initial, statements, reach }) => {
                    const facts =
                        context.bindings.lookupOptional(
                            parameter,
                        )?.shaderMaterialView;
                    if (!facts || facts.defined.size === 0) return [];
                    if (entries.length > 1)
                        context.fail(
                            parameter,
                            "A ShaderMaterial view definition helper takes one view parameter; multiple possibly aliased view parameters are not supported.",
                        );
                    const symbol = context.symbols.valueSymbol(parameter)!;
                    const owner = parameter.parent.parent;
                    if (
                        !isSupportedFunction(owner) ||
                        functionKind(owner) !== "plain" ||
                        someAnalysisNode(
                            owner,
                            (node) =>
                                ts.isReturnStatement(node) &&
                                ts.findAncestor(node, ts.isFunctionLike) ===
                                    owner,
                        )
                    )
                        context.fail(
                            parameter,
                            "A ShaderMaterial view definition helper is synchronous and has no explicit returns.",
                        );
                    if (
                        !optionsBinding(context, parameter) ||
                        !bindingReferences(
                            context.program,
                            context.checker,
                            symbol,
                        ).every((reference) =>
                            definitionOnlyReference(context, reference),
                        )
                    )
                        context.fail(
                            parameter,
                            "A ShaderMaterial view helper's parameter is used only for definitions and is never reassigned or exposed.",
                        );
                    return [
                        {
                            target,
                            reach,
                            programs: programsThrough(
                                facts,
                                statements,
                                initial.declared,
                            ),
                        },
                    ];
                },
            );
            return () => {
                if (!ts.isCallExpression(call)) return;
                for (const { target, reach, programs } of updates)
                    recordViewDefinition(
                        context,
                        call,
                        target,
                        programs,
                        reach,
                    );
            };
        },
    };
}

/** Whether two nodes sit on the two branches of one `if` statement. */
function onOtherBranch(node: ts.Node, other: ts.Node): boolean {
    const branch = (
        inside: ts.Node,
        statement: ts.IfStatement,
    ): ts.Node | undefined =>
        ts.findAncestor(
            inside,
            (ancestor) =>
                ancestor === statement.thenStatement ||
                ancestor === statement.elseStatement,
        );
    return (
        ts.findAncestor(node, (ancestor) => {
            if (!ts.isIfStatement(ancestor)) return false;
            const own = branch(node, ancestor);
            const theirs = branch(other, ancestor);
            return own !== undefined && theirs !== undefined && own !== theirs;
        }) !== undefined
    );
}

/**
 * The programs a view may draw once `statements`, which `statement` may
 * be inside, ran up to it (`until`) or through every one: those it was
 * declared with, through each definition (`defined`), the branches of an
 * `if` joined.
 */
function programsThrough(
    view: ShaderMaterialView,
    statements: readonly ts.Statement[],
    programs: ReadonlyMap<string, string>,
    until?: ts.Statement,
): ReadonlyMap<string, string> {
    const ran = (
        node: ts.Statement,
        before: ReadonlyMap<string, string>,
    ): ReadonlyMap<string, string> => {
        const left = view.defined.get(node);
        if (left) return left;
        if (ts.isBlock(node))
            return programsThrough(view, node.statements, before);
        if (!ts.isIfStatement(node)) return before;
        return new Map([
            ...ran(node.thenStatement, before),
            ...(node.elseStatement ? ran(node.elseStatement, before) : before),
        ]);
    };
    const holds = (node: ts.Node | undefined): node is ts.Statement =>
        node !== undefined &&
        until !== undefined &&
        node.pos <= until.pos &&
        until.end <= node.end;
    for (const statement of statements) {
        if (statement === until) return programs;
        // The block or branch `until` runs in (`definitionReach`).
        const inner = ts.isBlock(statement)
            ? statement.statements
            : ts.isIfStatement(statement)
              ? [statement.thenStatement, statement.elseStatement].filter(holds)
              : [];
        if (holds(statement) && inner.length > 0)
            return programsThrough(view, inner, programs, until);
        programs = ran(statement, programs);
    }
    return programs;
}
