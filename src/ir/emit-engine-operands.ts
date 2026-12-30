/**
 * Engine objects in emission: which engine object an expression is, and the
 * C++ of the reads, stores and calls the engine spelling (`EngineEmission`)
 * answers.
 */
import ts from "typescript";
import {
    admitsUndefined,
    presentMembers,
    absentOf,
    isArrayOrTupleType,
} from "../compiler/type-facts.js";
import { isGenerationScalar } from "./fold.js";
import {
    GPU_BUFFER_WRITE,
    PIXELS_TEXTURE_UPLOAD,
    SCENE_BEFORE_RENDER_LIST,
    type SpelledField,
    TYPED_ARRAY_ELEMENTS,
    typedArrayElementCpp,
} from "../engine-operations.js";
import {
    inPlaceCpp,
    namesStorage,
    readOften,
    renamed,
} from "../cpp-in-place.js";
import { stringLiteral } from "../cpp-literals.js";
import { canvasSizeAxis, canvasSizeCpp } from "../compiler/canvas.js";
import { jsConcat } from "../compiler/js-cpp-spelling.js";
import {
    engineObjectCppType,
    SCENE_NODE_HANDLES,
    type EngineObjectKind,
} from "../compiler/data-types/handles.js";
import {
    optionalOf,
    elementsOf,
    handleOf,
    heldEquals,
    heldHandle,
    heldOptional,
    indexedElements,
    structOf,
    typedOf,
    type Held,
    type NativeCallbackSpec,
} from "./intrinsics.js";
import type { IrArgument, IrExpression, IrField, IrLocal } from "./model.js";
import { SSAO_COMPUTED_KEY_STORE } from "../compiler/intrinsics/ssao-options.js";
import { refuse, refuseEngine } from "./refusal.js";
import {
    generationValue,
    deviceQueueCall,
    pixelsTextureUpload,
    possibleValues,
    UNKNOWN_AT_GENERATION,
    isEngineStartStatement,
    conditionalOptionLiteral,
    copiedObjectFields,
    objectFields,
    unview,
    engineCanvasRead,
    type OptionLiteral,
    isOwnContainer,
} from "./engine.js";
import { CONDITIONAL_OPTIONS } from "../conditional-options.js";
import { childPush } from "./scene-node-reads.js";
import {
    CANCELS,
    SCHEDULERS,
    engineAnimationFrameCpp,
    engineCancelAnimationFrameCpp,
    engineCancelCpp,
    engineIntervalCpp,
    engineTimeout,
    engineTimeoutCpp,
} from "../compiler/schedulers.js";
import { renderTaskTargetsCpp } from "../engine-operations.js";
import {
    type EngineEmission,
    type EngineOperand,
    type EngineSpelled,
} from "./emit-engine.js";
import { STORED_ENGINE_HANDLE_CPP } from "./engine-dispatch.js";
import { childCollectionKeys } from "./emit-dom.js";
import { hasEffects, readsRunAccessor } from "./effects.js";
import {
    uiSetInnerHtmlCpp,
    uiSetInnerRmlCpp,
    uiSetAttributeCpp,
    WINDOW_DOCUMENT_ENGINE_CPP,
} from "../compiler/ui-operations.js";
import { walkFunction } from "./walk.js";
import { cppPrecedence as CPP_PRECEDENCE } from "../lowering/pinned-numeric-expression.js";
import { engineHandleKind, presentEngineHandleKind } from "./storage.js";
import {
    enginePathRead,
    helperDataRead,
    helperHandleRead,
    optionalRetagRead,
} from "../compiler/properties.js";
import type { EngineProgram, ProgramEmitter } from "./emit-cpp.js";
import {
    isSceneNodeBridge,
    held,
    siteLiteral,
    nativeFieldName,
    isElidedNeverSetField,
    numberLiteral,
    type Spelled,
    rebound,
    type EngineBinding,
    type Scope,
    UNDEFINED_VALUE_CPP,
    engineObjectLabel,
} from "./emit-spelled.js";

/**
 * Whether a spread may set `name`: the record generation knows it is has
 * it, or generation does not know it.
 */
function generationValueHas(value: IrExpression, name: string): boolean {
    const known = generationValue(value);
    return (
        known === UNKNOWN_AT_GENERATION ||
        (typeof known === "object" && known !== null && name in known)
    );
}

// ── engine ────────────────────────────────────────────────────────

/**
 * The engine spelling in `scope`, over the engine's C++ there
 * (`engineReference`); without a scope, over the stored engine, for
 * what names no engine (handle types). A program the engine stage
 * found no engine in has none.
 */
export function engine(
    this: ProgramEmitter,
    node: ts.Node,
    scope?: Scope,
): EngineEmission {
    const program = this.engineProgram;
    // A realm program without an engine (a page): its engine objects are
    // its document's, the window's.
    if (program?.facts.realm && !program.facts.engine)
        return this.engineSpelling(program, WINDOW_DOCUMENT_ENGINE_CPP);
    if (!program?.facts.engine)
        return refuseEngine(
            node,
            "An engine object in a program that reaches no engine operation is not spelled.",
        );
    const local = program.facts.engineLocal;
    if (!local)
        return this.engineSpelling(
            program,
            program.facts.realm && !program.workers?.namespace
                ? WINDOW_DOCUMENT_ENGINE_CPP
                : undefined,
        );
    return this.engineSpelling(program, this.engineReference(local, scope));
}

/** The engine spelling over `engine`, the C++ naming the engine there (or `undefined` when engineless), made once. */
export function engineSpelling(
    this: ProgramEmitter,
    program: EngineProgram,
    engine: string | undefined,
): EngineEmission {
    let spelling = this.engineSpellings.get(engine);
    if (!spelling) {
        spelling = program.emission(engine);
        this.engineSpellings.set(engine, spelling);
    }
    return spelling;
}

/**
 * The program's one engine (`EngineFacts.engineLocal`) is a `bbl::Engine`
 * local of the function creating it, which owns it unless the engine
 * outlives it (`outlivesCreation`); any other function (a closure, a
 * frame callback) reaches it through the program's
 * `bbl::StoredEngine`, which throws once the engine is gone.
 */
export function isEngineLocal(this: ProgramEmitter, local: IrLocal): boolean {
    return this.engineProgram?.facts.engineLocals.has(local) === true;
}

/**
 * Whether the engine `local` holds is used past the function creating it,
 * which another function starts: the program's `bbl::StoredEngine` owns
 * it then, until the entry ends. A realm's always does.
 */
export function outlivesCreation(
    this: ProgramEmitter,
    local: IrLocal,
): boolean {
    if (this.engineProgram?.facts.realm) return false;
    let starts = false;
    walkFunction(
        local.function,
        () => undefined,
        (statement) => {
            starts ||= isEngineStartStatement(statement);
        },
    );
    return !starts;
}

export function scopedEngineLocal(
    this: ProgramEmitter,
    scope: Scope | undefined,
): IrLocal | undefined {
    const locals = this.engineProgram?.facts.engineLocals;
    if (!locals || !scope) return undefined;
    for (const candidate of locals) {
        if (scope.function.locals.includes(candidate)) return candidate;
    }
    return undefined;
}

export function engineReference(
    this: ProgramEmitter,
    engine: IrLocal,
    scope: Scope | undefined,
): string {
    const local = this.scopedEngineLocal(scope) ?? engine;
    if (
        !scope?.function.locals.includes(local) ||
        this.engineBlock === "closed"
    )
        return `(*${STORED_ENGINE_HANDLE_CPP})`;
    // A realm application's engine is owned (`std::shared_ptr<bbl::Engine>`).
    return this.engineProgram?.facts.realm
        ? `(*${this.localName(local)})`
        : this.localName(local);
}

/**
 * A realm program's engine where its animation frames are requested:
 * null while the stored engine does not exist yet (or no longer does),
 * where a frame is the window's (`bbl::ir::request_animation_frame`).
 */
export function realmFrameEngine(
    this: ProgramEmitter,
    engine: IrLocal,
    scope: Scope | undefined,
    node: ts.Node,
): string {
    const local = this.scopedEngineLocal(scope) ?? engine;
    return scope?.function.locals.includes(local)
        ? `&${this.hostEngineReference(local, scope, node)}`
        : `(${STORED_ENGINE_HANDLE_CPP}.weak_key().expired() ? nullptr : &*${STORED_ENGINE_HANDLE_CPP})`;
}

/**
 * The engine a host operation runs on (its document, its timers), which
 * the function creating it holds only once its createEngine runs.
 */
export function hostEngineReference(
    this: ProgramEmitter,
    engine: IrLocal,
    scope: Scope | undefined,
    node: ts.Node,
): string {
    const local = this.scopedEngineLocal(scope) ?? engine;
    if (scope?.function.locals.includes(local) && !this.engineDeclared)
        return refuseEngine(
            node,
            "A host operation before the program's createEngine runs is not spelled.",
        );
    return this.engineReference(local, scope);
}

/**
 * A size read of a canvas that is the engine's surface
 * (`EngineFacts.surfaceCanvases`): the engine's dimension
 * (`canvasSizeCpp`); undefined for
 * another read.
 */
export function surfaceCanvasRead(
    this: ProgramEmitter,
    expression: Extract<IrExpression, { kind: "property" }>,
    scope: Scope,
): Spelled | undefined {
    const facts = this.engineProgram?.facts;
    const owner = unview(expression.object);
    const property = canvasSizeAxis(expression.name);
    // The engine's own canvas (`engine.canvas.height`): its surface.
    if (facts?.engineLocal && property && engineCanvasRead(owner))
        return {
            cpp: canvasSizeCpp(
                this.hostEngineReference(
                    facts.engineLocal,
                    scope,
                    expression.node,
                ),
                property,
            ),
            held: "number",
        };
    if (owner.kind !== "local" || !facts) return undefined;
    // A realm's or a presentation host's engine canvas is a retained UI
    // canvas whose client box is the engine surface's; other document
    // canvases (e.g. 2D charts) keep their own layout box.
    if (
        facts.documentCanvases.has(owner.local) &&
        facts.engineCanvases.has(owner.local)
    ) {
        if (!property?.client || !facts.engineLocal) return undefined;
        return {
            cpp: canvasSizeCpp(
                this.hostEngineReference(
                    facts.engineLocal,
                    scope,
                    expression.node,
                ),
                property,
            ),
            held: "number",
        };
    }
    if (!facts.surfaceCanvases.has(owner.local)) return undefined;
    if (this.engineProgram?.pageSurface)
        return refuseEngine(
            expression.node,
            `The ${expression.name} of a host page canvas that is the engine's surface is not spelled yet.`,
        );
    if (!property || !facts.engineLocal)
        return refuseEngine(
            expression.node,
            `The surface canvas's ${expression.name} is not spelled.`,
        );
    return {
        cpp: canvasSizeCpp(
            this.hostEngineReference(facts.engineLocal, scope, expression.node),
            property,
        ),
        held: "number",
    };
}

/**
 * The fields of a record `value` holds, where every object it can be
 * is a literal's and every such literal has the same fields in the same
 * order (`IrStorage.layouts`), never absent: undefined otherwise.
 */
export function recordShape(
    this: ProgramEmitter,
    value: IrExpression,
): readonly IrField[] | undefined {
    const held = this.storage.representation(value);
    // A native one this use holds boxed is still of its literals' shape.
    const present =
        held.kind === "object" || held.kind === "struct"
            ? held.absent === "none"
            : held.kind === "dynamic" && absentOf(value.type) === "none";
    if (!present) return undefined;
    const [first, ...others] = this.storage.layouts(value);
    if (
        !first ||
        [first, ...others].some((layout) => layout.kind !== "literal") ||
        others.some(
            (layout) =>
                layout.fields.length !== first.fields.length ||
                layout.fields.some(
                    (field, index) => field.name !== first.fields[index]!.name,
                ),
        )
    )
        return undefined;
    return first.fields;
}

/**
 * An operand of an engine operation: its C++ as held, its IR, its
 * handle. An object or array literal's (an options bag, a tuple) is
 * spelled whole, field by field or element by element, when engine
 * emission asks.
 */
export function engineOperand(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
    bindings?: EngineBinding[],
    bindEffects = false,
    propertyObject = false,
): EngineOperand {
    const object = unview(expression);
    const spell = () => this.spell(expression, scope).cpp;
    const boxed = () =>
        this.boxed(this.spell(expression, scope), expression.node);
    const handleList =
        (getSpelled: () => Spelled) => (kind: EngineObjectKind) => {
            const spelled = this.presentNativeSpelled(
                getSpelled(),
                expression.node,
            );
            const elem = elementsOf(spelled.held);
            const elemHandle = elem && handleOf(elem);
            if (
                elemHandle !== undefined &&
                (elemHandle === kind ||
                    (kind === "scene-node" &&
                        SCENE_NODE_HANDLES.includes(elemHandle)))
            )
                return spelled.cpp;
            return undefined;
        };
    const arrayElementAt =
        object.kind === "array"
            ? (index: number) => {
                  const element = object.elements[index];
                  return element
                      ? this.engineOperand(
                            element.value,
                            scope,
                            bindings,
                            bindEffects,
                        )
                      : undefined;
              }
            : undefined;
    if (object.kind === "array" && !object.elements.some((e) => e.spread))
        return {
            get cpp() {
                return spell();
            },
            expression,
            boxed,
            handleList: handleList(() => this.spell(expression, scope)),
            elements: () =>
                object.elements.map((element) =>
                    this.engineOperand(
                        element.value,
                        scope,
                        bindings,
                        bindEffects,
                    ),
                ),
            ...(arrayElementAt ? { elementAt: arrayElementAt } : {}),
        };
    // An options literal's conditional spread: its test and its arms.
    // The outermost operand still spells the whole JS object literal when
    // a bag parameter passes it directly to a dynamic runtime helper.
    const conditional = conditionalOptionLiteral(object);
    if (conditional) {
        const arm = (literal: OptionLiteral, root: boolean): EngineOperand => ({
            get cpp(): string {
                return root
                    ? spell()
                    : refuse(expression.node, CONDITIONAL_OPTIONS.plainValues);
            },
            expression,
            ...(root ? { boxed } : {}),
            ...("fields" in literal
                ? {
                      record: {
                          names: [...literal.fields.keys()],
                          field: (name: string) => {
                              const value = literal.fields.get(name);
                              return (
                                  value &&
                                  this.engineOperand(
                                      value,
                                      scope,
                                      bindings,
                                      bindEffects,
                                  )
                              );
                          },
                      },
                  }
                : {
                      arms: {
                          condition: this.engineOperand(
                              literal.condition,
                              scope,
                          ),
                          then: arm(literal.then, false),
                          otherwise: arm(literal.otherwise, false),
                      },
                  }),
        });
        return arm(conditional, true);
    }
    // A literal a scene takes as a container: the program's object, made here.
    const container: Pick<EngineOperand, "asHandle"> = isOwnContainer(object)
        ? {
              asHandle: () =>
                  this.convertSpelled(
                      this.unboxedSource(this.spell(expression, scope)),
                      heldHandle("asset"),
                      expression.node,
                  ),
          }
        : {};
    const fields = objectFields(object);
    if (fields) {
        return {
            get cpp() {
                return spell();
            },
            expression,
            boxed,
            ...container,
            field: (name: string) => {
                const value = fields.get(name);
                return (
                    value &&
                    this.engineOperand(value, scope, bindings, bindEffects)
                );
            },
        };
    }
    // An object literal with spreads (`{ srgb, ...REPEAT }`): the field
    // of the last member that has it, read alone.
    if (
        object.kind === "object-members" &&
        object.members[0]?.kind !== "spread" &&
        object.members.every(
            (member) => member.kind === "field" || member.kind === "spread",
        )
    )
        return {
            get cpp() {
                return spell();
            },
            expression,
            boxed,
            ...container,
            field: (name: string) => {
                const operand = (value: IrExpression): EngineOperand =>
                    this.engineOperand(value, scope, bindings, bindEffects);
                for (
                    let index = object.members.length - 1;
                    index >= 0;
                    index--
                ) {
                    const member = object.members[index]!;
                    if (member.kind === "field") {
                        if (object.layout.fields[member.field]!.name === name)
                            return operand(member.value);
                        continue;
                    }
                    if (member.kind !== "spread") return undefined;
                    const given = member.value.type.getProperty(name);
                    if (!given || !generationValueHas(member.value, name))
                        continue;
                    const source =
                        !(given.flags & ts.SymbolFlags.Optional) &&
                        !this.expressionHasEffects(member.value)
                            ? operand(member.value)
                            : undefined;
                    const read = (source?.field ?? source?.record?.field)?.(
                        name,
                    );
                    return (
                        read ??
                        refuse(
                            member.value.node,
                            `The option '${name}' of a value a spread copies after others is not read here.`,
                        )
                    );
                }
                return undefined;
            },
        };
    const copied = copiedObjectFields(object);
    if (copied)
        return {
            get cpp() {
                return spell();
            },
            expression,
            boxed,
            copied: {
                source: () =>
                    this.engineOperand(
                        copied.source,
                        scope,
                        bindings,
                        bindEffects,
                    ),
                names: [...copied.fields.keys()],
                field: (name: string) => {
                    const value = copied.fields.get(name);
                    return (
                        value &&
                        this.engineOperand(value, scope, bindings, bindEffects)
                    );
                },
            },
        };
    // An engine object's vector (`camera.target`), each lane read where
    // it is: an operation taking its lanes copies them. Its owner is
    // read once per lane, so one whose read runs no code.
    if (
        object.kind === "property" &&
        ["x", "y", "z"].every((lane) => expression.type.getProperty(lane)) &&
        this.engineTypeOf(object.object, true) &&
        !this.expressionHasEffects(object.object)
    ) {
        const owner = object.object;
        const lane = (name: string) =>
            this.engine(expression.node, scope).vectorComponentRead(
                this.propertyObjectOperand(owner, scope),
                object.name,
                name,
            );
        if (lane("x"))
            return {
                get cpp() {
                    return spell();
                },
                expression,
                boxed,
                owner: () => this.engineOperand(owner, scope),
                numberFields: (keys) => {
                    const reads = keys.map((key) =>
                        typeof key === "string" ? lane(key) : undefined,
                    );
                    return reads.every((read) => read !== undefined)
                        ? reads.map((read) => read.cpp)
                        : undefined;
                },
            };
    }
    // A record a local holds (options a parameter takes), every object
    // of which literals of one shape made: an options bag reads its
    // fields off it.
    const shape =
        object.kind === "local" ? this.recordShape(expression) : undefined;
    const record: EngineOperand["record"] = shape && {
        names: shape.map((field) => field.name),
        field: (name: string) => {
            const field = shape.find((each) => each.name === name);
            return (
                field &&
                this.engineOperand(
                    {
                        kind: "property",
                        object: expression,
                        name,
                        optional: false,
                        node: expression.node,
                        type: field.type,
                    },
                    scope,
                    bindings,
                )
            );
        },
    };
    // Spelled once, where engine emission spells the operand: one it reads
    // only at generation (a pinned constant's name) refuses nothing. With
    // `bindEffects`, one that runs code is bound before the call, in
    // source order with the tuples read lane by lane (`engineCall`).
    let spelledOnce: Spelled | undefined;
    const bindIfEffects = (target: IrExpression, spelled: Spelled): Spelled => {
        if (!bindEffects || !bindings || !this.expressionHasEffects(target))
            return spelled;
        const held = this.temporary();
        bindings.push({
            expression: target,
            statements: [
                this.evaluatedOnce("auto", held, spelled.cpp, {
                    isConst: true,
                }),
            ],
        });
        return rebound(spelled, held);
    };
    const spelledValue = (targetHeld?: Held): Spelled => {
        if (spelledOnce) return spelledOnce;
        const raw = this.unboxedSource(this.spell(expression, scope));
        const spelled =
            targetHeld && raw.held !== targetHeld
                ? {
                      cpp: this.convertSpelled(
                          raw,
                          targetHeld,
                          expression.node,
                      ),
                      held: targetHeld,
                  }
                : raw;
        return (spelledOnce = bindIfEffects(expression, spelled));
    };
    const handle = this.engineTypeOf(expression, propertyObject);
    // A render texture a task publishes, read where a slot takes it.
    const renderTexture = (): string | undefined => {
        const read = unview(expression);
        return read.kind === "property" && this.engineTypeOf(read.object)
            ? this.engine(expression.node, scope).taskTexture(
                  this.engineOperand(read.object, scope),
                  read,
              )
            : undefined;
    };
    // A dictionary a local holds: its value at a key, read off it.
    const entryType =
        object.kind === "local" && expression.type.getProperties().length === 0
            ? expression.type.getStringIndexType()
            : undefined;
    const entry: EngineOperand["entry"] =
        entryType &&
        ((name: string) =>
            this.engineOperand(
                {
                    kind: "property",
                    object: expression,
                    name,
                    optional: false,
                    node: expression.node,
                    type: entryType,
                },
                scope,
                bindings,
            ));
    if (!handle)
        return {
            get cpp() {
                return spelledValue().cpp;
            },
            expression,
            ...(record ? { record } : {}),
            ...(entry ? { entry } : {}),
            ...(arrayElementAt ? { elementAt: arrayElementAt } : {}),
            // A dynamic value checked to be the typed array, or a native
            // typed array of its elements (unwrapped if optional).
            typedArray: (element, what) => {
                const raw = spelledValue();
                const cpp = typedArrayElementCpp(element);
                if (
                    raw.held !== "value" &&
                    typedOf(this.unwrapNativeHeld(raw.held)) !== cpp
                )
                    return undefined;
                const spelled =
                    raw.held === "value"
                        ? raw
                        : this.presentNative(raw, expression.node);
                const row = TYPED_ARRAY_ELEMENTS[element];
                return "engineView" in row
                    ? `${row.engineView}(${spelled.cpp}, ${stringLiteral(what)})`
                    : spelled.held === "value"
                      ? `bbl::ir::typed_array<${cpp}>(${spelled.cpp}, ${stringLiteral(what)})`
                      : spelled.cpp;
            },
            optionalTypedArray: (element) => {
                const raw = spelledValue();
                const optional = optionalOf(raw.held);
                const present =
                    optional === undefined
                        ? raw.held
                        : optional.absent === "undefined"
                          ? optional.value
                          : undefined;
                return present !== undefined &&
                    typedOf(present) === typedArrayElementCpp(element)
                    ? raw.cpp
                    : undefined;
            },
            arrayBuffer: (what) => {
                const spelled = spelledValue();
                return spelled.held === "value"
                    ? `bbl::ir::array_buffer_of(${spelled.cpp}, ${stringLiteral(what)})`
                    : undefined;
            },
            text: () => {
                const spelled = spelledValue();
                return this.convertSpelled(spelled, "string", expression.node);
            },
            stringified: () => this.stringOf(spelledValue(), expression.node),
            asNumber: () => {
                const spelled = spelledValue();
                return this.convertSpelled(spelled, "number", expression.node);
            },
            // A number the spelling may read several times: an operand
            // whose read runs code bound once, before the call, where
            // the call binds.
            onceNumber: () => {
                const spelled = spelledValue();
                const number = this.convertSpelled(
                    spelled,
                    "number",
                    expression.node,
                );
                if (
                    !this.expressionHasEffects(expression) ||
                    bindings?.some(
                        (binding) => binding.expression === expression,
                    )
                )
                    return number;
                if (!bindings) return undefined;
                const bound = this.temporary();
                bindings.push({
                    expression,
                    statements: [`const double ${bound} = ${number};`],
                });
                return bound;
            },
            color4: () => {
                const read = unview(expression);
                return read.kind === "property" &&
                    this.engineTypeOf(read.object)
                    ? this.engine(expression.node, scope).colorField(
                          this.engineOperand(read.object, scope),
                          read.name,
                          "color4",
                      )
                    : undefined;
            },
            renderTexture,
            owner: () => {
                const read = unview(expression);
                return read.kind === "property" &&
                    this.engineTypeOf(read.object)
                    ? this.engineOperand(read.object, scope)
                    : undefined;
            },
            boxed: () => this.boxed(spelledValue(), expression.node),
            handleList: handleList(spelledValue),
            numberList: (count) => {
                const rawExpr = unview(expression);
                const singleSpread =
                    rawExpr.kind === "array" &&
                    rawExpr.elements.length === 1 &&
                    rawExpr.elements[0]!.spread
                        ? rawExpr.elements[0]!.value
                        : undefined;
                const spreadHeld = singleSpread
                    ? this.heldOf(singleSpread)
                    : undefined;
                const spreadUnwrapped =
                    spreadHeld !== undefined
                        ? this.unwrapNativeHeld(spreadHeld)
                        : undefined;
                const spreadTupleId =
                    spreadUnwrapped !== undefined
                        ? structOf(spreadUnwrapped)
                        : undefined;
                const canUnwrapSpread =
                    singleSpread !== undefined &&
                    optionalOf(spreadHeld!) === undefined &&
                    (elementsOf(spreadUnwrapped!) !== undefined ||
                        typedOf(spreadUnwrapped!) !== undefined ||
                        (spreadTupleId !== undefined &&
                            this.nativeStruct(spreadTupleId).length !==
                                undefined) ||
                        isArrayOrTupleType(singleSpread.type));
                const targetExpr = canUnwrapSpread ? singleSpread : expression;
                const spelled = canUnwrapSpread
                    ? bindIfEffects(targetExpr, this.operand(targetExpr, scope))
                    : spelledValue();
                const present = this.presentNativeSpelled(
                    spelled,
                    targetExpr.node,
                );
                if (elementsOf(present.held) === "number") {
                    const arr = this.temporary();
                    return `[&](const bbl::js::Array<double>& ${arr}) { bbl::js::Array<double> out; out.reserve(${count}); for (std::size_t i = 0; i < ${count}; ++i) out.push_back(i < ${arr}.size() ? ${arr}[i] : 0.0); return out; }(${present.cpp})`;
                }
                const typedElem = typedOf(present.held);
                if (typedElem !== undefined) {
                    const arr = this.temporary();
                    return `[&](const bbl::js::TypedArray<${typedElem}>& ${arr}) { bbl::js::Array<double> out; out.reserve(${count}); for (std::size_t i = 0; i < ${count}; ++i) out.push_back(i < ${arr}.size() ? static_cast<double>(${arr}.load(i)) : 0.0); return out; }(${present.cpp})`;
                }
                const tupleId = structOf(present.held);
                if (
                    tupleId !== undefined &&
                    this.nativeStruct(tupleId).length === count
                ) {
                    const struct = this.nativeStruct(tupleId);
                    return readOften(
                        present.cpp,
                        this.temporary(),
                        (tup) =>
                            `bbl::js::Array<double>{${struct.fields.map((f, i) => this.numeric({ cpp: `${tup}->${nativeFieldName(f.name, i)}`, held: held(f.representation) }, targetExpr.node)).join(", ")}}`,
                    );
                }
                return `bbl::ir::tuple_numbers(${this.boxed(spelled, targetExpr.node)}, ${count})`;
            },
            // Read once per field; an operand whose read runs code is
            // bound once, before the call, where the call binds, and
            // read in place elsewhere where no accessor runs for it
            // (`readsRunAccessor`).
            numberFields: (keys) => {
                const spelled = spelledValue();
                const bindIfEffects = (
                    cpp: string,
                    type: string,
                ): string | undefined => {
                    if (
                        !this.expressionHasEffects(expression) ||
                        (!bindings &&
                            !hasEffects(expression, false) &&
                            !readsRunAccessor(
                                expression,
                                this.unwritten.accessors,
                            ))
                    )
                        return cpp;
                    if (!bindings) return undefined;
                    const bound = this.temporary();
                    bindings.push({
                        expression,
                        statements: [
                            this.evaluatedOnce(type, bound, cpp, {
                                isConst: true,
                            }),
                        ],
                    });
                    return bound;
                };
                const unwrapped = this.unwrapNativeHeld(spelled.held);
                const structId = structOf(unwrapped);
                if (structId !== undefined) {
                    const struct = this.nativeStruct(structId);
                    const matched = keys.map((key) =>
                        this.structField(structId, String(key)),
                    );
                    if (matched.every((f) => f !== undefined)) {
                        const present = this.presentNative(
                            spelled,
                            expression.node,
                        );
                        const ref = bindIfEffects(
                            present.cpp,
                            this.heldType(present.held),
                        );
                        if (ref === undefined) return undefined;
                        return matched.map((entry) =>
                            isElidedNeverSetField(struct, entry.field)
                                ? this.numeric(
                                      {
                                          cpp: UNDEFINED_VALUE_CPP,
                                          held: "value",
                                      },
                                      expression.node,
                                  )
                                : this.numeric(
                                      {
                                          cpp: `${ref}->${entry.cpp}`,
                                          held: held(
                                              entry.field.representation,
                                          ),
                                      },
                                      expression.node,
                                  ),
                        );
                    }
                }
                const arrayElem = indexedElements(unwrapped);
                if (
                    arrayElem === "number" &&
                    keys.every((key) => typeof key === "number")
                ) {
                    const present = this.presentNative(
                        spelled,
                        expression.node,
                    );
                    const ref = bindIfEffects(
                        present.cpp,
                        this.heldType(present.held),
                    );
                    if (ref === undefined) return undefined;
                    return keys.map(
                        (key) =>
                            this.nativeElement(
                                ref,
                                `${key}.0`,
                                arrayElem,
                                "number",
                                expression.node,
                            ).cpp,
                    );
                }
                const object = bindIfEffects(
                    this.boxed(spelled, expression.node),
                    "bbl::ir::Value",
                );
                if (object === undefined) return undefined;
                return keys.map(
                    (key) =>
                        `bbl::ir::to_number(${typeof key === "number" ? `bbl::ir::element(${object}, ${numberLiteral(key)})` : `bbl::ir::get(${object}, ${stringLiteral(key)}, ${this.cache("PropertyCache")})`})`,
                );
            },
            // A value its type admits undefined for, read once: absent
            // where it is nullish (the pin's `??`), else its lanes.
            ...(admitsUndefined(expression.type)
                ? {
                      orAbsent: (present, absent, keys) =>
                          this.orAbsent(
                              this.boxed(spelledValue(), expression.node),
                              present,
                              absent,
                              keys,
                          ),
                  }
                : {}),
            // A record held as a value, bound once, its properties read
            // off it at run time, each absent where it is nullish.
            readOnce: (spell) => {
                const spelled = spelledValue();
                const structId = structOf(this.unwrapNativeHeld(spelled.held));
                if (structId !== undefined) {
                    const present = this.presentNative(
                        spelled,
                        expression.node,
                    );
                    const reread = namesStorage(present.cpp);
                    const record = reread ? present.cpp : this.temporary();
                    const property = (name: string): SpelledField => {
                        const own = this.heldField(structId, name);
                        if (!own)
                            return {
                                cpp: UNDEFINED_VALUE_CPP,
                                orAbsent: (_p, absent) => absent,
                                fail: (message) =>
                                    refuse(expression.node, message),
                            };
                        const read = `${record}->${own.cpp}`;
                        const fieldHeld = held(own.field.representation);
                        return {
                            cpp: read,
                            ...(fieldHeld === "number"
                                ? { number: () => read }
                                : {}),
                            ...(fieldHeld === "boolean"
                                ? { boolean: () => read }
                                : {}),
                            ...(fieldHeld === "string"
                                ? { text: () => read }
                                : {}),
                            ...(handleOf(fieldHeld)
                                ? { handle: handleOf(fieldHeld)! }
                                : {}),
                            orAbsent: (presentFn, absent, keys) => {
                                const opt = optionalOf(fieldHeld);
                                if (opt && !keys) {
                                    return readOften(
                                        read,
                                        this.temporary(),
                                        (v) =>
                                            `${v}.has_value() ? ${presentFn([this.convert(`*${v}`, opt.value, "number", expression.node)], this.boxed({ cpp: `*${v}`, held: opt.value }, expression.node))} : ${absent}`,
                                    );
                                }
                                if (!opt && !keys && fieldHeld === "number")
                                    return presentFn(
                                        [read],
                                        this.boxed(
                                            { cpp: read, held: fieldHeld },
                                            expression.node,
                                        ),
                                    );
                                return this.orAbsent(
                                    this.boxed(
                                        { cpp: read, held: fieldHeld },
                                        expression.node,
                                    ),
                                    presentFn,
                                    absent,
                                    keys,
                                );
                            },
                            fail: (message) => refuse(expression.node, message),
                        };
                    };
                    return reread
                        ? spell(property)
                        : `[&](const auto& ${record}) { return ${spell(property)}; }(${present.cpp})`;
                }
                const record = this.temporary();
                const property = (name: string): SpelledField => {
                    const read = `bbl::ir::get(${record}, ${stringLiteral(name)}, ${this.cache("PropertyCache")})`;
                    return {
                        cpp: read,
                        orAbsent: (present, absent, keys) =>
                            this.orAbsent(read, present, absent, keys),
                        fail: (message) => refuse(expression.node, message),
                    };
                };
                return `[&](const bbl::ir::Value& ${record}) { return ${spell(property)}; }(${this.boxed(spelled, expression.node)})`;
            },
            asBoolean: () => {
                const spelled = spelledValue();
                return this.convertSpelled(spelled, "boolean", expression.node);
            },
            asHandle: (kind) => {
                const spelled = spelledValue();
                // A container the program made stands for its entities
                // where a scene takes a node.
                const held =
                    kind === "scene-node" &&
                    expression.type.getProperty("entities")
                        ? "asset"
                        : kind;
                return this.convertSpelled(
                    spelled,
                    heldHandle(held),
                    expression.node,
                );
            },
            asEntity: () => {
                const spelled = spelledValue();
                return spelled.held === "value" &&
                    !expression.type.getProperty("entities")
                    ? `bbl::ir::SceneEntity{${spelled.cpp}}`
                    : undefined;
            },
            asOptionalHandle: (kind) => {
                const spelled = spelledValue();
                if (spelled.held === "value")
                    return `bbl::ir::unbox_engine_or_none<${this.heldType(heldHandle(kind))}>(${spelled.cpp}, ${stringLiteral(engineObjectLabel(kind))})`;
                const opt = optionalOf(spelled.held);
                if (opt && opt.absent === "undefined") {
                    if (heldEquals(opt.value, heldHandle(kind)))
                        return `(${spelled.cpp}).value_or(${this.heldType(heldHandle(kind))}{})`;
                    if (isSceneNodeBridge(handleOf(opt.value), kind))
                        return `bbl::ir::unbox_engine_or_none<${this.heldType(heldHandle(kind))}>(${this.convertSpelled(spelled, "value", expression.node)}, ${stringLiteral(engineObjectLabel(kind))})`;
                }
                return this.convertSpelled(
                    spelled,
                    heldHandle(kind),
                    expression.node,
                );
            },
            ...(this.isNativeCallable(this.heldOf(expression))
                ? {
                      nativeCallback: (spec: NativeCallbackSpec) =>
                          this.nativeCallbackOf(
                              { ...spelledValue(), value: expression },
                              spec,
                              expression.node,
                          ),
                  }
                : {}),
            // An array value read lane by lane: bound once, before the call.
            ...(bindings
                ? {
                      tupleLength: () => {
                          const id = structOf(
                              this.unwrapNativeHeld(spelledValue().held),
                          );
                          return id === undefined
                              ? undefined
                              : this.nativeStruct(id).length;
                      },
                      lanes: (
                          count: number,
                          check?: (size: string) => string,
                      ) => {
                          const spelled = this.presentNativeSpelled(
                              spelledValue(),
                              expression.node,
                          );
                          const bindTuple = (
                              sizeOf: (tuple: string) => string,
                          ): string => {
                              const tuple = this.temporary();
                              bindings.push({
                                  expression,
                                  statements: [
                                      this.evaluatedOnce(
                                          this.heldType(spelled.held),
                                          tuple,
                                          spelled.cpp,
                                          { isConst: true },
                                      ),
                                      ...(check ? [check(sizeOf(tuple))] : []),
                                  ],
                                  ...(check
                                      ? {}
                                      : {
                                            read: {
                                                name: tuple,
                                                cpp: spelled.cpp,
                                            },
                                        }),
                              });
                              return tuple;
                          };
                          const record = structOf(spelled.held);
                          if (
                              record !== undefined &&
                              this.nativeStruct(record).length === count
                          ) {
                              const tuple = bindTuple(
                                  () => `static_cast<std::size_t>(${count})`,
                              );
                              return Array.from(
                                  { length: count },
                                  (_, index) => {
                                      const field = this.nativeField(
                                          record,
                                          String(index),
                                          expression.node,
                                      );
                                      return this.convert(
                                          `${tuple}->${field.cpp}`,
                                          field.held,
                                          "number",
                                          expression.node,
                                      );
                                  },
                              );
                          }
                          if (elementsOf(spelled.held) === "number") {
                              const tuple = bindTuple(
                                  (bound) => `${bound}.size()`,
                              );
                              return Array.from(
                                  { length: count },
                                  (_, index) =>
                                      `(${tuple}.size() > ${index}u ? ${tuple}[${index}u] : std::numeric_limits<double>::quiet_NaN())`,
                              );
                          }
                          if (spelled.held !== "value") return undefined;
                          const tuple = bindTuple(
                              (bound) => `bbl::ir::tuple_size(${bound})`,
                          );
                          return Array.from(
                              { length: count },
                              (_, index) =>
                                  `bbl::ir::tuple_number(${tuple}, ${index})`,
                          );
                      },
                  }
                : {}),
        };
    // The program's engine itself: its local where it is created, else its stored engine.
    const read = unview(expression);
    const engineLocal = this.engineProgram?.facts.engineLocal;
    if (read.kind === "local" && engineLocal && read.local === engineLocal)
        return {
            cpp: this.engineReference(engineLocal, scope),
            expression,
            handle,
        };
    // A texture a task publishes has no handle of its own: only a slot
    // taking it spells it (`renderTexture`).
    const texture = renderTexture();
    if (texture !== undefined)
        return {
            get cpp(): string {
                return refuse(
                    expression.node,
                    "A texture a task publishes is spelled only where a texture slot takes it.",
                );
            },
            expression,
            handle,
            renderTexture: () => texture,
        };
    // A render target a dynamic place holds (a record's field) may be a
    // texture a task publishes: a texture slot takes either, from the
    // value as it is held (`heldTexture`).
    // So may one read off a dynamic container (an array's element),
    // which is read as the value it holds.
    const read_ = unview(expression);
    const fromDynamic =
        handle === "render-target" &&
        (read_.kind === "element" || read_.kind === "property") &&
        this.heldOf(read_.object) === "value";
    const spelled = fromDynamic
        ? this.natural(read_, "value", scope)
        : handle === "render-target"
          ? this.unconverted(expression, scope)
          : spelledValue(
                handle === "ui-element" ? undefined : heldHandle(handle),
            );
    const cpp = this.convertSpelled(
        spelled,
        heldHandle(handle),
        expression.node,
    );
    const published =
        spelled.held === "value" && handle === "render-target"
            ? this.engine(expression.node, scope).heldTexture(spelled.cpp)
            : undefined;
    // A scene-node parameter every call passes one kind of node: that
    // node's handle, which the union holds.
    const narrowed =
        handle === "scene-node" && read.kind === "local"
            ? this.engineProgram?.nodeParameterKinds.get(read.local)
            : undefined;
    if (narrowed)
        return {
            cpp: `std::get<${this.heldType(heldHandle(narrowed))}>(${cpp})`,
            expression,
            handle: narrowed,
        };
    // An engine value is a `bbl::StoredEngine`; an operation takes the engine.
    return {
        cpp: handle === "engine" ? `(*${cpp})` : cpp,
        expression,
        handle,
        // As the program holds it: a canvas proxy object typed as the
        // canvas it stands for, too (`bbl::ir::pointer_dispatcher`),
        // read off a dynamic place as it is there.
        boxed: () =>
            (read_.kind === "element" || read_.kind === "property") &&
            this.heldOf(read_.object) === "value"
                ? this.boxed(
                      this.natural(read_, "value", scope),
                      expression.node,
                  )
                : this.boxed(spelled, expression.node),
        ...(published === undefined ? {} : { renderTexture: () => published }),
    };
}

export function applyStyleSheet(
    this: ProgramEmitter,
    scope: Scope,
    read: IrExpression & { kind: "local" },
    receiver: string,
    body: (element: string) => string,
    css: string,
): string | undefined {
    // Only a plain local binds by reference without evaluating a receiver.
    // Leave checked unboxing inside the dispatch, after the text expression.
    const { node } = read;
    const local = this.readLocal(read.local, scope, node);
    const handle = heldHandle("ui-element");
    const localInner = optionalOf(local.held)?.value ?? local.held;
    if (
        !local.identifier ||
        (local.held !== "value" && !heldEquals(localInner, handle)) ||
        this.convertSpelled(local, handle, node) !== receiver
    )
        return undefined;
    return this.dispatchStyleSheet(scope, local, node, body, css);
}

export function dispatchStyleSheet(
    this: ProgramEmitter,
    scope: Scope,
    receiver: Spelled,
    node: ts.Node,
    body: (element: string) => string,
    css: string,
): string {
    const opt = optionalOf(receiver.held);
    if (opt && heldEquals(opt.value, heldHandle("ui-element"))) {
        const definition = `[](const ${this.heldType(receiver.held)}& bbl_target, const std::string& bbl_css, const char* bbl_site) { ${body("bbl::ir::present_optional(bbl_target, bbl_site)")} }`;
        return `${this.dispatcher(scope, "sheet", definition)}(${receiver.cpp}, ${css}, ${siteLiteral(node)});`;
    }
    const target = this.convert(
        "bbl_target",
        receiver.held,
        heldHandle("ui-element"),
        node,
    );
    const definition = `[](const ${this.heldType(receiver.held)}& bbl_target, const std::string& bbl_css) { ${body(target)} }`;
    return `${this.dispatcher(scope, "sheet", definition)}(${receiver.cpp}, ${css});`;
}

export function dispatcher(
    this: ProgramEmitter,
    scope: Scope,
    kind: "sheet" | "select",
    definition: string,
): string {
    const helpers = (scope.dispatchers ??= new Map<string, string>());
    let name = helpers.get(definition);
    if (!name) {
        name = `bbl_${kind}_${helpers.size}`;
        helpers.set(definition, name);
    }
    return name;
}

/** The object whose property an engine read or store takes (`engineOperand`'s `propertyObject`). */
export function propertyObjectOperand(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): EngineOperand {
    const object = this.engineOperand(
        expression,
        scope,
        undefined,
        false,
        true,
    );
    // A realm's document engine needs no capture. Entry statements can
    // be outlined into separate units, unlike a function body.
    const read = unview(expression);
    if (
        object.handle !== "ui-element" ||
        read.kind !== "local" ||
        !this.engineProgram?.facts.realm ||
        scope.function === this.program.entry ||
        !this.openBlocks.includes(scope.function.body)
    )
        return object;
    return {
        ...object,
        applyStyleSheet: (body, css) =>
            this.applyStyleSheet(scope, read, object.cpp, body, css),
    };
}

/**
 * The engine object an expression is: its handle as storage holds it,
 * or, held in a dynamic place, the one its type names (storage's
 * `engineHandleKind`), which a read unboxes checked: a type assertion's
 * (`scene.camera as FreeCamera`, where the read's own type is a union),
 * else the type under it. A view of another type (`mesh as { material?:
 * unknown }`) keeps the engine object its operand holds.
 */
export function engineTypeOf(
    this: ProgramEmitter,
    expression: IrExpression,
    propertyObject = false,
): EngineObjectKind | undefined {
    const read = unview(expression);
    // A local typed as an engine object that storage holds dynamic holds
    // other engine objects too (`node as unknown as Mesh`): its type
    // names none of them, but a sprite atlas, which a program may build
    // as a plain object.
    const typed = engineHandleKind(read.type);
    if (
        read.kind === "local" &&
        this.storage.representation(read).kind === "dynamic" &&
        typed &&
        typed !== "sprite-atlas"
    )
        return undefined;
    // A container the program makes, held as its own object: its
    // properties are that object's.
    if (propertyObject && typed === "asset") {
        const held = this.heldOf(read);
        if (structOf(optionalOf(held)?.value ?? held) !== undefined)
            return undefined;
    }
    // An engine object's property a helper reads as another engine
    // object (`engine._device`, the GPU device).
    const owner =
        read.kind === "property"
            ? this.engineTypeOf(read.object, true)
            : undefined;
    // Where a property of it is read or stored (`propertyObject`), a
    // DOM element that may be absent, unboxed checked (a TypeError for
    // null, as JavaScript's), or an element's view.
    const element = (value: IrExpression): EngineObjectKind | undefined => {
        if (!propertyObject) return undefined;
        const representation = this.storage.representation(value);
        return representation.kind === "handle" &&
            representation.handle === "ui-element"
            ? "ui-element"
            : undefined;
    };
    return (
        handleOf(this.heldOf(expression)) ??
        handleOf(this.heldOf(read)) ??
        element(expression) ??
        // A parameter every call passes one kind of engine object.
        (read.kind === "local"
            ? this.engineProgram?.passedHandleParameters.get(read.local)
            : undefined) ??
        engineHandleKind(expression.type) ??
        typed ??
        // An element's view: its class list, style or dataset.
        (propertyObject &&
        owner === "ui-element" &&
        read.kind === "property" &&
        ["classList", "style", "dataset"].includes(read.name)
            ? "ui-element"
            : undefined) ??
        (owner && read.kind === "property"
            ? helperHandleRead(owner, read.name, "", "")?.handle
            : undefined)
    );
}

/**
 * `document.pointerLockElement === canvas` (or `!==`), `canvas` the
 * one the program's engine was created on (`EngineFacts.engineCanvases`):
 * whether the engine holds the pointer lock; undefined for another
 * expression.
 */
export function pointerLockComparison(
    this: ProgramEmitter,
    expression: Extract<IrExpression, { kind: "binary" }>,
    scope: Scope,
): Spelled | undefined {
    const facts = this.engineProgram?.facts;
    if (
        !facts?.engineLocal ||
        (expression.operator !== "===" && expression.operator !== "!==")
    )
        return undefined;
    const isLockElement = (value: IrExpression): boolean => {
        const read = unview(value);
        return (
            read.kind === "global" &&
            read.name === "document.pointerLockElement"
        );
    };
    const isEngineCanvas = (value: IrExpression): boolean => {
        const read = unview(value);
        return read.kind === "local" && facts.engineCanvases.has(read.local);
    };
    if (!(
        (isLockElement(expression.left) && isEngineCanvas(expression.right)) ||
        (isEngineCanvas(expression.left) && isLockElement(expression.right))
    ))
        return undefined;
    const locked = `${this.hostEngineReference(facts.engineLocal, scope, expression.node)}.pointer_locked`;
    return {
        cpp: expression.operator === "===" ? locked : `!${locked}`,
        held: "boolean",
        ...(expression.operator === "!=="
            ? { precedence: CPP_PRECEDENCE.unary }
            : {}),
    };
}

/**
 * `owner.link.name` the property table spells through both links
 * (`engine._pbrFallbackTex.texture`, `enginePathRead`), `link` never
 * read on its own; undefined for any other read.
 */
export function spelledEnginePathRead(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "property" },
    scope: Scope,
): Spelled | undefined {
    const link = unview(expression.object);
    if (link.kind !== "property" || link.optional) return undefined;
    const owner = this.engineTypeOf(link.object, true);
    const read = owner && enginePathRead(owner, link.name, expression.name);
    if (!read) return undefined;
    const cpp = read.cpp(this.propertyObjectOperand(link.object, scope).cpp);
    return this.engineResult(
        read.value === "number"
            ? { cpp, primitive: "number" }
            : { cpp, handle: read.value },
        this.heldOf(expression),
        expression.node,
    );
}

/**
 * `owner.property?.name` where `owner` is an engine object and its
 * `property` a retag of it that may find nothing (a pick's
 * `pickedMesh`, `optionalRetagRead`): the owner spelled once, the test
 * that it found one, and `name` read through the retagged kind's data
 * helper; undefined for any other link.
 */
export function optionalRetagLink(
    this: ProgramEmitter,
    object: IrExpression,
    name: string,
    scope: Scope,
    node: ts.Node,
):
    | {
          owner: { name: string; cpp: string };
          cpp: string;
          held: Held;
          found: string;
      }
    | undefined {
    const read = unview(object);
    if (read.kind !== "property" || read.optional) return undefined;
    const owner = this.engineTypeOf(read.object);
    const retag = owner && optionalRetagRead(owner, read.name);
    if (!retag) return undefined;
    const engineLocal = this.engineProgram?.facts.engineLocal;
    const engine = engineLocal
        ? this.engineReference(engineLocal, scope)
        : refuseEngine(
              node,
              "A pick's node read in a program without its engine is not spelled.",
          );
    const ownerCpp = this.temporary();
    const data = helperDataRead(retag.kind, name, ownerCpp, engine);
    const primitive =
        data?.dataType.kind === "string"
            ? "string"
            : data?.dataType.kind === "number"
              ? "number"
              : data?.dataType.kind === "boolean"
                ? "boolean"
                : undefined;
    if (!data || !primitive)
        return refuseEngine(
            node,
            `The property ${name} of a ${retag.kind} read through an optional chain is not spelled yet.`,
        );
    return {
        owner: {
            name: ownerCpp,
            cpp: this.engineOperand(read.object, scope).cpp,
        },
        cpp: data.cpp,
        held: primitive,
        found: retag.found(ownerCpp, engine),
    };
}

/**
 * An element read of an engine object whose key generation knows the
 * possible names of (`possibleValues`, `material[field]` over a list of
 * field names): the property read the key names, each spelled as the
 * program's property read is; undefined for another.
 */
export function namedEngineRead(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "element" },
    scope: Scope,
): Spelled | undefined {
    const handle = this.engineTypeOf(expression.object);
    if (!handle || this.expressionHasEffects(expression.object))
        return undefined;
    let names = possibleValues(expression.index);
    // An indexed list can supply a bounded collection key without a single
    // known index. Test the actual key, including a missing array entry.
    if (!names && handle === "ui-element")
        names = childCollectionKeys(expression.index.type);
    if (
        !names ||
        names.length === 0 ||
        !names.every((name) => typeof name === "string")
    )
        return undefined;
    const node = expression.node;
    const key = this.temporary();
    const arms = [...new Set(names)].map((name) => {
        const read = this.spell(
            {
                kind: "property",
                object: expression.object,
                name,
                optional: false,
                node,
                type: expression.type,
            },
            scope,
        );
        return `if (${key} == bbl::ir::box(std::string(${stringLiteral(name)}))) return ${this.boxed(read, node)};`;
    });
    return {
        cpp: `[&](const bbl::ir::Value& ${key}) -> bbl::ir::Value { ${arms.join(" ")} return bbl::ir::Value(); }(${this.boxed(this.spell(expression.index, scope), node)})`,
        held: "value",
    };
}

/**
 * A read off a value whose type's present members name one engine
 * object the engine reads the property of, which no other read spelled
 * (`const mesh = body.node as Mesh`, then `mesh.worldMatrix`; a
 * `SpriteRenderer | null`'s `layers`): the engine's read where the
 * value holds that object at run time (`engine_handle_if`), else the
 * dynamic read.
 */
export function engineKindRead(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "property" },
    scope: Scope,
): Spelled | undefined {
    const object = unview(expression.object);
    const kind =
        presentEngineHandleKind(object.type) ??
        (this.engineProgram &&
        (expression.name === "_cpuPositions" ||
            expression.name === "_cpuNormals" ||
            expression.name === "_cpuUvs" ||
            expression.name === "_cpuIndices")
            ? "mesh"
            : undefined);
    if (!kind) return undefined;
    const node = expression.node;
    const value = this.temporary();
    const handle = this.temporary();
    // A property the engine does not spell stays the dynamic read.
    const spelled = this.spellable(() =>
        this.engine(node, scope).read(
            {
                cpp: `(*${handle})`,
                expression: expression.object,
                handle: kind,
            },
            expression.name,
            expression,
        ),
    );
    if (!spelled) return undefined;
    const read = this.engineResult(spelled, this.heldOf(expression), node);
    const dynamic = this.propertyRead(
        { cpp: value, held: "value" },
        expression.name,
        node,
    );
    return {
        cpp: `[&](const bbl::ir::Value& ${value}) -> bbl::ir::Value { if (const auto ${handle} = bbl::ir::engine_handle_if<${engineObjectCppType(kind)}>(${value})) return ${this.boxed(read, node)}; return ${dynamic.cpp}; }(${this.boxed(this.spell(expression.object, scope), node)})`,
        held: "value",
    };
}

/**
 * A dynamic access of `receiver` (an element, a delete, a spread, a
 * method call): an engine object's properties are the engine's, which
 * emission spells through the engine, so one statically known refuses
 * here. One known only at run time is the runtime's `Unsupported`.
 */
export function dynamicReceiver(
    this: ProgramEmitter,
    receiver: IrExpression,
    access: string,
    node: ts.Node,
): void {
    const handle =
        this.engineTypeOf(receiver) ?? this.presentEngineTypeOf(receiver);
    if (handle)
        refuseEngine(
            node,
            `${access} on an engine object (${handle}) is not spelled: its properties are the engine's.`,
        );
}

/**
 * The engine object a value that may be absent is where present (a
 * pick's `PickingInfo | null`): the one kind its present members name;
 * undefined for a local storage holds dynamic whose type names one,
 * which holds other engine objects too (`engineTypeOf`).
 */
export function presentEngineTypeOf(
    this: ProgramEmitter,
    expression: IrExpression,
): EngineObjectKind | undefined {
    const read = unview(expression);
    if (
        read.kind === "local" &&
        this.storage.representation(read).kind === "dynamic" &&
        engineHandleKind(read.type)
    )
        return undefined;
    const kinds = new Set(
        presentMembers(expression.type).map((member) =>
            engineHandleKind(member),
        ),
    );
    const [kind] = kinds;
    if (kinds.size === 1 && kind) return kind;
    // An engine object's property a helper reads as another engine
    // object that may be absent (`scene._envTextures`).
    const owner =
        read.kind === "property"
            ? this.engineTypeOf(read.object, true)
            : undefined;
    return owner && read.kind === "property"
        ? helperHandleRead(owner, read.name, "", "")?.handle
        : undefined;
}

export function engineCpp(
    this: ProgramEmitter,
    spelled: EngineSpelled,
): string {
    if (spelled.bodyHeader) this.bodyHeaders.push(spelled.bodyHeader);
    return spelled.cpp;
}

/**
 * What an engine operation or read yields: its handle, a native field's
 * primitive converted to the form storage holds `expression` in, or a
 * native value held as storage holds it; an operation yielding no handle
 * is a statement.
 */
export function engineResult(
    this: ProgramEmitter,
    spelled: EngineSpelled,
    held: Held,
    node: ts.Node,
): Spelled {
    const cpp = this.engineCpp(spelled);
    const fill = spelled.meshWalkFill
        ? { meshWalkFill: spelled.meshWalkFill }
        : {};
    if (spelled.primitive)
        return {
            cpp: this.convert(cpp, spelled.primitive, held, node),
            held,
        };
    if (spelled.optionalHandle)
        return {
            cpp,
            held: heldOptional(
                spelled.optionalHandle.absent,
                heldHandle(spelled.optionalHandle.handle),
            ),
            ...fill,
        };
    // A bare handle read whose expected type is an optional handle
    // (`scene.camera`, `mesh.material`, etc.) may carry an invalid
    // sentinel: map sentinels to `std::nullopt` via `optional_engine_handle`.
    const opt = optionalOf(held);
    if (
        spelled.handle &&
        !spelled.holdsNull &&
        opt &&
        heldEquals(opt.value, heldHandle(spelled.handle))
    )
        return {
            cpp: `bbl::ir::optional_engine_handle<${this.heldType(opt.value)}>(${cpp})`,
            held,
            ...fill,
        };
    // No engine spelling yields a primitive that may be absent: a value
    // it yields there is a dynamic one.
    if (!spelled.handle && opt) return { cpp, held: "value", ...fill };
    return {
        cpp,
        held: spelled.handle
            ? heldHandle(spelled.handle)
            : spelled.value
              ? "value"
              : held,
        ...fill,
    };
}

/** A read of an engine object as spelled, with what it is where its slot is empty (`Spelled.emptySlot`). */
export function slotRead(
    this: ProgramEmitter,
    expression: IrExpression,
    spelled: Spelled,
): Spelled {
    const emptySlot =
        handleOf(spelled.held) && this.storage.emptySlot(expression);
    return emptySlot ? { ...spelled, emptySlot } : spelled;
}

/**
 * Expands an engine call's or engine method's arguments, reading any
 * fixed-length tuple spread lane by lane through `EngineOperand.lanes`.
 */
export function expandEngineArguments(
    this: ProgramEmitter,
    args: readonly IrArgument[],
    scope: Scope,
    bindings: EngineBinding[],
    bindEffects: boolean,
    refusal: string,
): EngineOperand[] {
    return args.flatMap((argument) => {
        if (!argument.spread) {
            return [
                this.engineOperand(
                    argument.value,
                    scope,
                    bindings,
                    bindEffects,
                ),
            ];
        }
        const spreadType = argument.value.type;
        if (
            (spreadType.flags & ts.TypeFlags.Object) !== 0 &&
            ((spreadType as ts.ObjectType).objectFlags &
                ts.ObjectFlags.Reference) !==
                0 &&
            ((spreadType as ts.TypeReference).target.objectFlags &
                ts.ObjectFlags.Tuple) !==
                0
        ) {
            const elementFlags = (
                (spreadType as ts.TypeReference).target as ts.TupleType
            ).elementFlags;
            if (
                elementFlags.length > 0 &&
                elementFlags.every(
                    (flag) => (flag & ts.ElementFlags.Required) !== 0,
                )
            ) {
                const tuple = this.engineOperand(
                    argument.value,
                    scope,
                    bindings,
                    bindEffects,
                );
                const lanes = tuple.lanes?.(elementFlags.length);
                if (lanes) {
                    return lanes.map((lane) => ({
                        cpp: lane,
                        expression: argument.value,
                        asNumber: () => lane,
                    }));
                }
            }
        }
        refuseEngine(argument.value.node, refusal);
    });
}

/** A call of an engine operation (`babylon-lite#createSphere`), through the engine spelling. */
export function engineCall(
    this: ProgramEmitter,
    name: string,
    expression: IrExpression & { kind: "call" },
    scope: Scope,
): Spelled {
    const node = expression.node;
    const factoredInit = scope.factoredCalls?.get(expression);
    if (factoredInit !== undefined) {
        const call = this.engine(node, scope).call(
            name,
            [],
            node,
            expression,
            factoredInit,
        );
        if (call)
            return this.engineResult(
                call,
                call.primitive ? this.heldOf(expression) : "void",
                node,
            );
    }
    // The arguments spelled; with `bindEffects`, the parts that run code
    // bound beside the tuples read lane by lane.
    const spelledCall = (bindEffects: boolean) => {
        const bindings: EngineBinding[] = [];
        const args = this.expandEngineArguments(
            expression.arguments,
            scope,
            bindings,
            bindEffects,
            "A spread argument of an engine operation is not spelled.",
        );
        const call = this.engine(node, scope).call(
            name,
            args,
            node,
            expression,
        );
        if (!call)
            return refuseEngine(
                node,
                `The engine operation ${name} is not spelled yet.`,
            );
        return { call, bindings };
    };
    // What the first spelling allocates, dropped where the call is spelled again.
    const caches = this.caches.length;
    const temporaries = this.temporaries;
    let { call, bindings } = spelledCall(false);
    // A native primitive result (`addSprite2DIndex`'s index) is held as
    // the call's storage holds it; another result is its own.
    const resultHeld = (spelled: EngineSpelled): Held =>
        spelled.primitive ? this.heldOf(expression) : "void";
    if (bindings.length === 0)
        return this.engineResult(call, resultHeld(call), node);
    // Names of storage no argument writes: the call reads it itself, unless
    // each read checks it (`Binding::ref`).
    if (
        bindings.every(
            ({ read }) =>
                read && namesStorage(read.cpp) && !read.cpp.includes(".ref("),
        ) &&
        !expression.arguments.some((argument) =>
            this.expressionHasEffects(argument.value),
        )
    )
        return this.engineResult(
            {
                ...call,
                cpp: bindings.reduceRight(
                    (cpp, { read }) => renamed(cpp, read!.name, read!.cpp),
                    call.cpp,
                ),
            },
            resultHeld(call),
            node,
        );
    // The tuples read lane by lane run first, in source order: any other
    // argument part that runs code is bound with them, in source order,
    // where the spelling allows (`bindEffects`); else it would run
    // after them.
    const outside = (current: readonly EngineBinding[]) => {
        const bound = new Set(current.map((binding) => binding.expression));
        const runsCodeOutside = (value: IrExpression): boolean => {
            if (bound.has(value)) return false;
            // A primitive generation knows is spelled as it, read
            // through nothing that runs.
            const known = generationValue(value);
            if (
                known !== UNKNOWN_AT_GENERATION &&
                (known === null || typeof known !== "object")
            )
                return false;
            const read = unview(value);
            if (read.kind === "object")
                return read.fields.some(runsCodeOutside);
            if (read.kind === "array")
                return read.elements.some((element) =>
                    runsCodeOutside(element.value),
                );
            const copied = copiedObjectFields(read);
            if (copied)
                return (
                    runsCodeOutside(copied.source) ||
                    [...copied.fields.values()].some(runsCodeOutside)
                );
            return this.expressionHasEffects(value);
        };
        return expression.arguments.some((argument) =>
            runsCodeOutside(argument.value),
        );
    };
    if (outside(bindings)) {
        this.caches.length = caches;
        this.temporaries = temporaries;
        ({ call, bindings } = spelledCall(true));
    }
    if (outside(bindings))
        refuseEngine(
            node,
            "An engine operation reading a tuple lane by lane beside arguments that run code is not spelled yet.",
        );
    const statements = [...bindings]
        .sort(
            (left, right) =>
                left.expression.node.getStart() -
                right.expression.node.getStart(),
        )
        .flatMap((binding) => binding.statements);
    return this.engineResult(
        {
            ...call,
            cpp: inPlaceCpp({
                body: { run: statements.join(" "), value: call.cpp },
            }),
        },
        resultHeld(call),
        node,
    );
}

/** Evaluate the DOM receiver before an RHS that can reassign it.
 * The captured handle must not use a dispatcher closing over the old local.
 */
export function storeReceiver(
    this: ProgramEmitter,
    receiver: IrExpression,
    rhs: IrExpression,
    scope: Scope,
    bindings: EngineBinding[],
): EngineOperand {
    const object = this.propertyObjectOperand(receiver, scope);
    if (object.handle !== "ui-element" || !this.expressionHasEffects(rhs))
        return object;
    const cpp = this.temporary();
    bindings.push({
        expression: receiver,
        statements: [
            this.evaluatedOnce("auto", cpp, object.cpp, { isConst: true }),
        ],
    });
    return {
        cpp,
        expression: receiver,
        handle: object.handle,
        ...(object.applyStyleSheet && {
            applyStyleSheet: (body, css) =>
                this.dispatchStyleSheet(
                    scope,
                    { cpp, held: heldHandle("ui-element") },
                    receiver.node,
                    body,
                    css,
                ),
        }),
    };
}

/** A store to a handle-held object's property, as a statement; undefined for another store. */
export function engineStore(
    this: ProgramEmitter,
    value: IrExpression,
    scope: Scope,
): string | undefined {
    // A native node-particle system's scalar, named by its indices.
    const particle =
        value.kind === "assign" &&
        this.engineProgram &&
        this.engine(value.node, scope).nativeParticleStore(value, (operand) =>
            this.engineOperand(operand ?? value.value, scope),
        );
    if (particle) return particle;
    // Flat markup (`lowered-flat`): the element, then each operand's
    // text in order, escaped into the lowering's holes; a style
    // template's joined in as it is, the element's style attribute.
    const flat = this.engineProgram?.flatMarkup(value);
    if (flat && value.kind === "assign" && value.target.kind === "property") {
        const element = this.propertyObjectOperand(value.target.object, scope);
        const texts = flat.substitutions.map((each, index) => ({
            name: `markup_text_${index}`,
            cpp: this.stringOf(this.spell(each, scope), each.node),
        }));
        const engine = this.engineProgram!.facts.realm
            ? WINDOW_DOCUMENT_ENGINE_CPP
            : this.hostEngineReference(
                  this.engineProgram!.facts.engineLocal ??
                      refuse(
                          value.node,
                          "Markup without its engine is not spelled.",
                      ),
                  scope,
                  value.node,
              );
        const rml = jsConcat(
            flat.chunks.map((chunk) =>
                typeof chunk === "string"
                    ? stringLiteral(chunk)
                    : flat.style
                      ? texts[chunk]!.name
                      : `bbl::ui_escape_rml(${texts[chunk]!.name})`,
            ),
        );
        const store = flat.style
            ? uiSetAttributeCpp(
                  engine,
                  "markup_element",
                  stringLiteral("style"),
                  rml,
              )
            : uiSetInnerRmlCpp(engine, "markup_element", rml);
        const parsed = flat.parsed;
        const stored = parsed
            ? `if (${parsed.operands
                  .map(
                      (operand) =>
                          `bbl::ui_holds_markup(${texts[operand]!.name})`,
                  )
                  .join(
                      " || ",
                  )}) ${uiSetInnerHtmlCpp(engine, "markup_element", jsConcat(parsed.chunks.map((chunk) => (typeof chunk === "string" ? stringLiteral(chunk) : texts[chunk]!.name))))}; else ${store};`
            : `${store};`;
        return `{ ${this.evaluatedOnce("auto", "markup_element", element.cpp, { isConst: true })} ${texts.map((text) => this.evaluatedOnce("std::string", text.name, text.cpp, { isConst: true })).join(" ")} ${stored} }`;
    }
    // A store by a computed key (`SSAO_COMPUTED_KEY_STORE`): the key
    // once, then the store its name makes (`EngineReach.keyedStores`).
    const keyed = this.engineProgram?.keyedStores.get(value);
    if (keyed && value.kind === "assign" && value.target.kind === "element") {
        const key = this.temporary();
        const arms = keyed.map(
            (store) =>
                `if (${SSAO_COMPUTED_KEY_STORE.armTest(key, store.target.name)}) { ${this.engineStore(store, scope)!} }`,
        );
        return `{ const auto& ${key} = ${this.stringOf(this.unconverted(value.target.index, scope), value.node)}; ${arms.join(" ")} }`;
    }
    if (
        value.kind !== "assign" ||
        value.target.kind !== "property" ||
        !this.engineTypeOf(value.target.object, true)
    )
        return undefined;
    // A value read lane by lane whose read runs code is bound once
    // first, where reading the object runs none.
    const bindings: EngineBinding[] = [];
    const object = this.storeReceiver(
        value.target.object,
        value.value,
        scope,
        bindings,
    );
    const write = this.engineCpp(
        this.engine(value.node, scope).write(
            object,
            value.target.name,
            this.engineOperand(
                value.value,
                scope,
                this.expressionHasEffects(value.target.object)
                    ? undefined
                    : bindings,
            ),
            value,
            value.operator,
        ),
    );
    return bindings.length === 0
        ? write
        : `{ ${bindings.flatMap((binding) => binding.statements).join(" ")} ${write} }`;
}

/**
 * An engine property assignment whose value is read
 * (`const camera = (scene.camera = createArcRotateCamera(...))`): the
 * value bound once, stored through the engine spelling, and yielded;
 * undefined for another assignment.
 */
export function engineHandleStore(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "assign" },
    kind: Held,
    scope: Scope,
): Spelled | undefined {
    const target = expression.target;
    if (
        expression.operator !== undefined ||
        target.kind !== "property" ||
        !this.engineTypeOf(target.object, true)
    )
        return undefined;
    const node = expression.node;
    // A value generation knows (`msg.style.opacity = "0"` an arrow
    // returns): stored, then yielded, in either order alike.
    const known = generationValue(expression.value);
    if (isGenerationScalar(known)) {
        const write = this.engineStore(expression, scope);
        const result = this.spell(expression.value, scope);
        if (write)
            return {
                cpp: `[&]() { ${write} return ${this.convertSpelled(result, kind, node)}; }()`,
                held: kind,
            };
    }
    if (this.expressionHasEffects(target.object))
        refuseEngine(
            node,
            "A store on an engine object whose receiver runs code, read as a value, is not spelled yet.",
        );
    const bindings: EngineBinding[] = [];
    const receiver = this.storeReceiver(
        target.object,
        expression.value,
        scope,
        bindings,
    );
    const capture = bindings.flatMap((binding) => binding.statements).join(" ");
    const value = this.engineOperand(expression.value, scope);
    if (value.handle) {
        const stored = this.temporary();
        const write = this.engineCpp(
            this.engine(node, scope).write(
                receiver,
                target.name,
                { ...value, cpp: stored },
                expression,
                undefined,
            ),
        );
        return {
            cpp: `[&]() { ${capture}auto ${stored} = ${value.cpp}; ${write} return ${this.convert(stored, heldHandle(value.handle), kind, node)}; }()`,
            held: kind,
        };
    }
    const spelled = this.spell(expression.value, scope);
    if (
        spelled.held === "boolean" ||
        spelled.held === "number" ||
        spelled.held === "string" ||
        (receiver.handle === "ui-element" && spelled.held === "value")
    ) {
        const stored = this.temporary();
        // The setter converts its input; the assignment yields the original value.
        const bound = { cpp: stored, held: spelled.held };
        const operand: EngineOperand = {
            boxed: () => this.boxed(bound, node),
            stringified: () => this.stringOf(bound, node),
            cpp: stored,
            expression: expression.value,
            ...(spelled.held === "boolean"
                ? { asBoolean: () => stored }
                : spelled.held === "number"
                  ? { asNumber: () => stored }
                  : spelled.held === "string"
                    ? { text: () => stored }
                    : {}),
        };
        const write = this.engineCpp(
            this.engine(node, scope).write(
                receiver,
                target.name,
                operand,
                expression,
                undefined,
            ),
        );
        return {
            cpp: `[&]() { ${capture}const auto ${stored} = ${spelled.cpp}; ${write} return ${this.convert(stored, spelled.held, kind, node)}; }()`,
            held: kind,
        };
    }
    refuseEngine(
        node,
        "A store on an engine object read as a value is spelled only for an engine object value.",
    );
}

/**
 * A render target a task's config holds (`task.config.rt`, `.rst`),
 * read off the task (`renderTaskTargetsCpp`); a resolve target the task
 * has none of boxes to undefined, as the pin's config holds none.
 * Undefined for another read.
 */
export function renderTaskTargetRead(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "property" },
    scope: Scope,
): Spelled | undefined {
    const config = unview(expression.object);
    if (
        (expression.name !== "rt" && expression.name !== "rst") ||
        config.kind !== "property" ||
        config.name !== "config" ||
        this.engineTypeOf(config.object) !== "task"
    )
        return undefined;
    const engineLocal = this.engineProgram?.facts.engineLocal;
    if (!engineLocal)
        return refuseEngine(
            expression.node,
            "A render task's targets in a program without createEngine are not spelled.",
        );
    const targets = renderTaskTargetsCpp(
        this.engineReference(engineLocal, scope),
        this.engineOperand(config.object, scope).cpp,
    );
    return {
        cpp: `${targets}.${expression.name}`,
        held: heldHandle("render-target"),
    };
}

/** `object.<vector>.<component>` read on a handle-held object, held as storage holds it; undefined for another read. */
export function engineVectorComponentRead(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "property" },
    scope: Scope,
): Spelled | undefined {
    const vector = expression.object;
    if (vector.kind !== "property" || !this.engineTypeOf(vector.object, true))
        return undefined;
    const read = this.engine(expression.node, scope).vectorComponentRead(
        this.propertyObjectOperand(vector.object, scope),
        vector.name,
        expression.name,
    );
    return (
        read &&
        this.engineResult(read, this.heldOf(expression), expression.node)
    );
}

/**
 * `object.<vector>.<component> op= value` on a handle-held object, as
 * statements, a lane of a list member written as `<vector>.<list>` and
 * its index generation knows (`layer.view.positionPx[0]`); undefined
 * for another store.
 */
export function engineVectorComponentStore(
    this: ProgramEmitter,
    value: IrExpression,
    scope: Scope,
): readonly string[] | undefined {
    if (value.kind !== "assign") return undefined;
    if (value.target.kind === "element") {
        const list = unview(value.target.object);
        const index = generationValue(value.target.index);
        if (list.kind !== "property" || typeof index !== "number")
            return undefined;
        if (this.engineTypeOf(list.object, true)) {
            return this.engine(value.node, scope).vectorComponentWrite(
                this.propertyObjectOperand(list.object, scope),
                list.name,
                String(index),
                this.engineOperand(value.value, scope),
                value,
                value.operator,
            );
        }
        const vector = unview(list.object);
        if (
            vector.kind !== "property" ||
            !this.engineTypeOf(vector.object, true)
        )
            return undefined;
        return this.engine(value.node, scope).vectorComponentWrite(
            this.propertyObjectOperand(vector.object, scope),
            `${vector.name}.${list.name}`,
            String(index),
            this.engineOperand(value.value, scope),
            value,
            value.operator,
        );
    }
    if (value.target.kind !== "property") return undefined;
    // Through a view of the member (`material._anisotropy!.intensity`).
    const vector = unview(value.target.object);
    if (vector.kind !== "property" || !this.engineTypeOf(vector.object, true))
        return undefined;
    return this.engine(value.node, scope).vectorComponentWrite(
        this.propertyObjectOperand(vector.object, scope),
        vector.name,
        value.target.name,
        this.engineOperand(value.value, scope),
        value,
        value.operator,
    );
}

/** `object.<vector>.set(...)` on a handle-held object, as statements; undefined for another call. */
export function engineVectorSet(
    this: ProgramEmitter,
    value: IrExpression,
    scope: Scope,
): readonly string[] | undefined {
    if (
        value.kind !== "call" ||
        value.callee.kind !== "method" ||
        value.callee.name !== "set"
    )
        return undefined;
    const vector = unview(value.callee.receiver);
    if (vector.kind !== "property" || !this.engineTypeOf(vector.object, true))
        return undefined;
    // A receiver that runs code bound once before the writes (a mesh's
    // lane writes it, then marks it dirty); the operands follow it, in
    // order, in the vector's braced initializer.
    const bindings: EngineBinding[] = [];
    const object = this.engineOperand(
        vector.object,
        scope,
        bindings,
        true,
        true,
    );
    const [only] = value.arguments;
    const statements = this.engine(value.node, scope).vectorSet(
        object,
        vector.name,
        only?.spread && value.arguments.length === 1
            ? // One array value spread: bound once, then read lane by lane.
              { spread: this.engineOperand(only.value, scope, bindings) }
            : value.arguments.map((argument) => {
                  if (argument.spread)
                      refuseEngine(
                          argument.value.node,
                          "A spread argument of an engine vector's set beside others is not spelled.",
                      );
                  return this.engineOperand(argument.value, scope);
              }),
        value.node,
    );
    return [
        ...bindings.flatMap((binding) => binding.statements),
        ...statements,
    ];
}

/**
 * `object.<method>(...)` on a handle-held object, or a scene node's
 * `children.push(child)` on its own list (`childPush`), as a statement;
 * undefined for another call.
 */
export function engineMethodCall(
    this: ProgramEmitter,
    value: IrExpression,
    scope: Scope,
): string | undefined {
    const pushed = childPush(value);
    if (pushed && this.engineTypeOf(pushed.node))
        return this.engine(value.node, scope).childPush(
            this.engineOperand(pushed.node, scope),
            this.engineOperand(pushed.child, scope),
            value.node,
        );
    if (
        value.kind !== "call" ||
        value.callee.kind !== "method" ||
        !this.engineTypeOf(value.callee.receiver)
    )
        return undefined;
    const bindings: EngineBinding[] = [];
    const receiver = this.engineOperand(
        value.callee.receiver,
        scope,
        bindings,
        true,
        true,
    );
    const args = this.expandEngineArguments(
        value.arguments,
        scope,
        bindings,
        true,
        "A spread argument of an engine object's method is not spelled.",
    );
    const call = this.engine(value.node, scope).method(
        receiver,
        value.callee.name,
        args,
        value.node,
    );
    return bindings.length > 0
        ? `{ ${bindings.flatMap((binding) => binding.statements).join(" ")} ${call} }`
        : call;
}

/**
 * Whether a value is a read of the canvas that is the engine's surface
 * outside a realm, whose lookup went (`eraseSurfaceCanvases`).
 */
export function erasedSurfaceCanvas(
    this: ProgramEmitter,
    value: IrExpression,
): boolean {
    const facts = this.engineProgram?.facts;
    const read = unview(value);
    return (
        !!facts?.engineLocal &&
        !facts.realm &&
        !this.engineProgram?.pageSurface &&
        read.kind === "local" &&
        facts.surfaceCanvases.has(read.local)
    );
}

/** A write of the engine's GPU queue (`deviceQueueCall`), a texture's or a buffer's; undefined for another call. */
export function deviceQueueWrite(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): Spelled | undefined {
    return (
        this.pixelsTextureUpload(expression, scope) ??
        this.gpuBufferWrite(expression, scope)
    );
}

/**
 * `device.queue.writeBuffer(buffer, offset, data, dataOffset, size)` on
 * the engine's GPU device, its data an ArrayBuffer (`GPU_BUFFER_WRITE`):
 * the queue is never held; undefined for another call.
 */
export function gpuBufferWrite(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): Spelled | undefined {
    const args = deviceQueueCall(expression, "writeBuffer");
    if (!args) return undefined;
    const node = expression.node;
    const engine = this.engineProgram?.facts.engineLocal;
    const [buffer, offset, data, dataOffset, size] = args.map((argument) =>
        argument.spread ? undefined : this.engineOperand(argument.value, scope),
    );
    const target = buffer?.boxed?.();
    const bytes = data?.arrayBuffer?.("GPUQueue.writeBuffer's data");
    const numbers = [offset, dataOffset, size].map((lane) =>
        lane?.asNumber?.(),
    );
    if (
        !engine ||
        args.length !== 5 ||
        target === undefined ||
        bytes === undefined ||
        numbers.some((lane) => lane === undefined)
    )
        return refuse(
            node,
            "GPUQueue.writeBuffer takes a buffer of the program's engine, its offset, an ArrayBuffer, the data's offset and size here.",
        );
    return {
        cpp: GPU_BUFFER_WRITE.cpp(
            this.hostEngineReference(engine, scope, node),
            [target, numbers[0]!, bytes, numbers[1]!, numbers[2]!],
        ),
        held: "void",
    };
}

/**
 * `device.queue.writeTexture({ texture: pixels.texture }, texels, ...)`
 * on the engine's GPU device: the pixels texture's upload
 * (`PIXELS_TEXTURE_UPLOAD`), the queue and the GPU texture never held;
 * undefined for another call.
 */
export function spelledPixelsTextureUpload(
    this: ProgramEmitter,
    expression: IrExpression,
    scope: Scope,
): Spelled | undefined {
    const upload = pixelsTextureUpload(expression);
    if (!upload) return undefined;
    const node = expression.node;
    if (this.engineTypeOf(upload.texture) !== "texture")
        return refuse(
            node,
            "GPUQueue.writeTexture currently updates createTexture2DFromPixels results.",
        );
    const engine = this.engineProgram?.facts.engineLocal;
    const pixels =
        upload.texels &&
        this.engineOperand(upload.texels, scope).typedArray?.(
            "u8",
            "GPUQueue.writeTexture's source",
        );
    if (!engine || !pixels)
        return refuse(
            node,
            "GPUQueue.writeTexture's source is a Uint8Array of the program's engine here.",
        );
    return {
        cpp: PIXELS_TEXTURE_UPLOAD.cpp(
            this.hostEngineReference(engine, scope, node),
            // The stored texture's pixels alternative, the one a
            // `createTexture2DFromPixels` made.
            `std::get<bbl::PixelsTexture>(${this.engineOperand(upload.texture, scope).cpp})`,
            pixels,
        ),
        held: "void",
    };
}

/**
 * `Object.assign(object, options)` on an engine object: each of the
 * options' properties stored on it in order, as its own store would
 * (`EngineEmission.write`), the options an object literal or a local
 * record of one shape; the object, boxed. The object and the options
 * that run code are read before the first store. Undefined for another
 * call.
 */
export function engineObjectAssign(
    this: ProgramEmitter,
    expression: IrExpression & { kind: "call" },
    scope: Scope,
): Spelled | undefined {
    const [target, source, ...rest] = expression.arguments;
    if (
        expression.callee.kind !== "intrinsic" ||
        expression.callee.name !== "Object.assign" ||
        !target ||
        target.spread ||
        !this.engineTypeOf(target.value)
    )
        return undefined;
    const node = expression.node;
    if (!source || source.spread || rest.length > 0)
        return refuse(
            node,
            "Object.assign on an engine object takes one options record here.",
        );
    const fields = objectFields(source.value);
    const bindings: EngineBinding[] = [];
    let object = this.storeReceiver(
        target.value,
        source.value,
        scope,
        bindings,
    );
    if (bindings.length === 0 && this.expressionHasEffects(target.value)) {
        const cpp = this.temporary();
        bindings.push({
            expression: target.value,
            statements: [
                this.evaluatedOnce("auto", cpp, object.cpp, {
                    isConst: true,
                }),
            ],
        });
        object = { ...object, cpp };
    }
    const options = this.engineOperand(
        source.value,
        scope,
        bindings,
        fields !== undefined &&
            [...fields.values()]
                .slice(1)
                .some((value) => this.expressionHasEffects(value)),
    );
    const names = fields ? [...fields.keys()] : options.record?.names;
    const field = options.field ?? options.record?.field;
    if (!names || !field)
        return refuse(
            node,
            "Object.assign on an engine object of other than an object literal or a record of one shape is not spelled yet.",
        );
    const engine = this.engine(node, scope);
    const stores = names.map((name) =>
        this.engineCpp(
            engine.write(
                object,
                name,
                field(name) ??
                    refuse(node, `Object.assign's ${name} is not read here.`),
                expression,
            ),
        ),
    );
    const statements = [
        ...bindings.flatMap((binding) => binding.statements),
        ...stores,
    ];
    return {
        cpp: inPlaceCpp({
            type: "bbl::ir::Value",
            body: {
                run: statements.join(" "),
                value: this.boxed(
                    {
                        cpp: object.cpp,
                        held: heldHandle(this.engineTypeOf(target.value)!),
                    },
                    node,
                ),
                nothing: true,
            },
        }),
        held: "value",
    };
}

/**
 * `scene._beforeRender.push(fn)`, `.indexOf(fn)` and
 * `.splice(start, count)`: the scene's before-render list
 * (`SCENE_BEFORE_RENDER_LIST`), its entries keyed by the function's
 * listener identity; undefined for another call.
 */
export function sceneBeforeRenderCall(
    this: ProgramEmitter,
    receiver: IrExpression,
    method: string,
    args: readonly IrArgument[],
    scope: Scope,
): Spelled | undefined {
    const list = unview(receiver);
    if (
        list.kind !== "property" ||
        list.name !== "_beforeRender" ||
        this.engineTypeOf(list.object) !== "scene"
    )
        return undefined;
    const node = list.node;
    const scene = this.engineOperand(list.object, scope).cpp;
    const operands = args.map((argument) =>
        argument.spread
            ? refuse(
                  node,
                  "A spread argument of scene._beforeRender's methods is not spelled.",
              )
            : argument.value,
    );
    const only = (count: number): void => {
        if (operands.length !== count)
            refuse(
                node,
                `scene._beforeRender.${method} takes ${count} argument(s) here.`,
            );
    };
    switch (method) {
        case "push": {
            only(1);
            const fn = this.temporary();
            return {
                cpp: `[&](const bbl::ir::Value& ${fn}) { return ${SCENE_BEFORE_RENDER_LIST.push(scene, `bbl::ir::listener_identity(${fn})`, `bbl::ir::ProgramCallback<double>{${fn}}`)}; }(${this.expression(operands[0]!, "value", scope)})`,
                held: "number",
            };
        }
        case "indexOf":
            only(1);
            return {
                cpp: SCENE_BEFORE_RENDER_LIST.indexOf(
                    scene,
                    `bbl::ir::listener_identity(${this.expression(operands[0]!, "value", scope)})`,
                ),
                held: "number",
            };
        case "splice":
            only(2);
            return {
                cpp: SCENE_BEFORE_RENDER_LIST.splice(
                    scene,
                    this.expression(operands[0]!, "number", scope),
                    this.expression(operands[1]!, "number", scope),
                ),
                held: "void",
            };
        default:
            return refuse(
                node,
                `scene._beforeRender.${method} is not spelled yet.`,
            );
    }
}

/**
 * A timer of an engine program: on the engine's queues
 * (`engineTimeout` and the engine calls of schedulers.ts); undefined for another call, or without an engine,
 * where the realm's event loop runs timers. An animation frame is the
 * engine's frame; in a realm, once the engine is stopped, the window's
 * repaint on the realm's loop, which the browser goes on with, a
 * cancel following the same rule.
 */
export function engineTimer(
    this: ProgramEmitter,
    name: string,
    args: readonly IrArgument[],
    scope: Scope,
    site: IrExpression,
): Spelled | undefined {
    const node = site.node;
    const engineLocal = this.engineProgram?.facts.engineLocal;
    const cancel = CANCELS.get(name);
    const kind = cancel ?? SCHEDULERS.get(name);
    if (engineLocal && kind === "frame" && cancel)
        return this.intrinsicCall(
            name,
            undefined,
            args,
            scope,
            site,
            (call, spelling) => {
                const [id] = call.arguments;
                if (call.arguments.length !== 1 || id?.spread)
                    spelling.refuse(
                        `'${name}' on an engine takes a request's id.`,
                    );
                const engine = this.hostEngineReference(
                    engineLocal,
                    scope,
                    node,
                );
                const number = spelling.number(id!);
                return {
                    cpp: this.engineProgram?.facts.realm
                        ? `bbl::ir::cancel_engine_frame(${this.realmFrameEngine(engineLocal, scope, node)}, ${number})`
                        : engineCancelAnimationFrameCpp(engine, number),
                    held: "void",
                };
            },
        );
    if (engineLocal && kind === "frame")
        return this.intrinsicCall(
            name,
            undefined,
            args,
            scope,
            site,
            (call, spelling) => {
                const [callback] = call.arguments;
                if (call.arguments.length !== 1 || callback?.spread)
                    spelling.refuse(`'${name}' on an engine takes a callback.`);
                const engine = this.hostEngineReference(
                    engineLocal,
                    scope,
                    node,
                );
                if (callback!.nativeCallback) {
                    const nativeCb = callback!.nativeCallback({
                        params: [{ type: "double", name: "arg0" }],
                        args: [{ cpp: "arg0", held: "number" }],
                    });
                    return {
                        cpp: this.engineProgram?.facts.realm
                            ? `bbl::ir::request_engine_frame_callback(${this.realmFrameEngine(engineLocal, scope, node)}, ${nativeCb})`
                            : `static_cast<double>(${engineAnimationFrameCpp(engine, nativeCb)})`,
                        held: "number",
                    };
                }
                const value = spelling.convert(callback!, "value");
                return {
                    cpp: this.engineProgram?.facts.realm
                        ? `bbl::ir::request_engine_frame(${this.realmFrameEngine(engineLocal, scope, node)}, ${value})`
                        : `static_cast<double>(${engineAnimationFrameCpp(engine, `bbl::ir::frame_callback(${value})`)})`,
                    held: "number",
                };
            },
        );
    // A realm application's timers are its loop's (`set_timer`).
    if (this.engineProgram?.facts.realm) return undefined;
    if (!engineLocal || (kind !== "timeout" && kind !== "interval"))
        return undefined;
    const engine = this.hostEngineReference(engineLocal, scope, node);
    return this.intrinsicCall(
        name,
        undefined,
        args,
        scope,
        site,
        (call, spelling) => {
            const operands = call.arguments;
            if (
                operands.some((operand) => operand.spread) ||
                operands.length !== (cancel ? 1 : 2)
            )
                spelling.refuse(
                    `'${name}' on an engine takes ${cancel ? "a timer's id" : "a callback and a delay"}.`,
                );
            if (cancel)
                return {
                    cpp: engineCancelCpp(
                        kind,
                        engine,
                        spelling.number(operands[0]!),
                    ),
                    held: "void",
                };
            const callback = operands[0]!.nativeCallback
                ? operands[0]!.nativeCallback({ params: [], args: [] })
                : `bbl::ir::task_callback(${spelling.convert(operands[0]!, "value")})`;
            if (kind === "interval")
                return {
                    cpp: engineIntervalCpp(
                        engine,
                        callback,
                        spelling.number(operands[1]!),
                    ),
                    held: "number",
                };
            const delay = generationValue(args[1]!.value);
            const timeout = engineTimeout(
                typeof delay === "number" ? delay : undefined,
            );
            if (timeout.kind === "refused")
                return refuse(args[1]!.value.node, timeout.message);
            return {
                cpp: engineTimeoutCpp(timeout, engine, callback),
                held: timeout.kind === "timer" ? "number" : "void",
            };
        },
    );
}
