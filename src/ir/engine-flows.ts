import ts from "typescript";
import { engineBodies } from "../compiler/engine-bodies.js";
import { pinnedRecordHandleKind } from "../compiler/data-types/pinned-handles.js";
import { pinnedKeyNames } from "./pinned-keys.js";
import {
    aliasTarget,
    calledDeclaration,
    declarationOrigin,
    declaredIn,
    declaredSymbol,
    libraryGlobal,
    libraryStaticMember,
    namedMember,
    prototypeMethodName,
    resolvedSymbol,
    staticPropertyKey,
} from "../compiler/symbols.js";
import { isAssignmentOperator, unwrapExpression } from "../compiler/syntax.js";
import {
    PRIMITIVE_KINDS,
    closedPropertyNames,
    holdsOnly,
} from "../compiler/type-facts.js";
import { contractError } from "../source-location.js";
import {
    untypedMethods,
    type LibraryFlows,
    type Passed,
} from "./library-flows.js";
import {
    ELEMENTS,
    EVERY,
    INDEXED,
    NAMES,
    OF_HOST,
    RECEIVER,
    RESULT,
    argumentOf,
    isElementKey,
    type Host,
    type Place,
    type ValueFlows,
} from "./value-flows.js";
import { holdingOf } from "./value-holdings.js";

/** The engine as the flows of a program meet it. */
export interface EngineFlows {
    /** The objects a program knows by its handles, which are one. */
    readonly made: Place;

    /** What one of its operations is, as a value; undefined where the pin exports none of the name. */
    readonly operation: (name: string) => Place | undefined;
}

type PinnedFunction = ts.FunctionLikeDeclaration & { readonly body: ts.Node };

const hasBody = (node: ts.Node | undefined): node is PinnedFunction =>
    node !== undefined &&
    ts.isFunctionLike(node) &&
    "body" in node &&
    node.body !== undefined;

/** Whether every object of a type of the pin's is one a program has a handle of, or extends one. */
function isHandle(type: ts.Type): boolean {
    if (type.isUnion())
        return type.types.every(
            (member) => holdsOnly(member, PRIMITIVE_KINDS) || isHandle(member),
        );
    if (type.isIntersection()) return type.types.some(isHandle);
    const name = (type.aliasSymbol ?? type.getSymbol())?.name;
    return (
        (name !== undefined && pinnedRecordHandleKind(name) !== undefined) ||
        (type.isClassOrInterface() &&
            (type.getBaseTypes()?.some(isHandle) ?? false))
    );
}

/** The function whose body is being walked, or a module. */
interface Scope {
    readonly receiver: Place | undefined;
    readonly returned: Place | undefined;
    readonly async: boolean;
}
const MODULE: Scope = {
    receiver: undefined,
    returned: undefined,
    async: false,
};

/**
 * What the pinned engine does with the objects a program gives it: the
 * flows of its own code, walked from the operations the program reaches
 * through every function, module and callback they reach.
 *
 * The objects a program has handles of are one object, which holds what any
 * of them holds under a name. Every other its code makes is its own, as
 * those of the program are.
 */
export function engineFlows(
    flows: ValueFlows,
    {
        awaited,
        construction,
        hidden,
        hosts,
        iterated,
        leaves,
        library,
        listOf,
        made,
        others,
        place,
        platform,
        promiseOf,
        read,
        run,
        settled,
        thrown,
    }: LibraryFlows,
): EngineFlows {
    const pinned = engineBodies();
    const { checker } = pinned;
    const flow = (from: Place | undefined, to: Place | undefined): void =>
        flows.flow(from, to);

    const names = new Map<string, Place>();
    /** All the engine's objects hold. */
    const all = place();
    /** What they hold under a key no source names. */
    const stray = place();
    /** What one holds as a collection does, where the source takes one of them for one. */
    const elements = place();
    for (const held of [stray, elements]) flow(held, all);
    const under = (name: string): Place => {
        let held = names.get(name);
        if (!held) {
            names.set(name, (held = place()));
            flow(stray, held);
            flow(held, all);
        }
        return held;
    };
    const shared = (key: string): Place | undefined => {
        if (key === EVERY) return all;
        if (isElementKey(key) || (key.startsWith("@") && !key.startsWith("@@")))
            return key === NAMES ? stray : elements;
        if (key.startsWith("@@") || key.startsWith("__@")) return under(key);
        // A name the pin does not have is the program's own.
        return pinned.namesProperty(key) ? under(key) : undefined;
    };
    const host: Host = { gives: shared, takes: shared };
    const engine = flows.holding(flows.object("record", host));

    let scope = MODULE;
    /** The bodies and the modules still to be walked. */
    const pending: (() => void)[] = [];
    let walking = false;
    const walk = (): void => {
        if (walking) return;
        walking = true;
        for (let next = pending.pop(); next; next = pending.pop()) next();
        walking = false;
    };
    const within = (inner: Scope, body: () => void): void => {
        const outer = scope;
        scope = inner;
        body();
        scope = outer;
    };

    const typeOf = (node: ts.Node): ts.Type => checker.getTypeAtLocation(node);
    /** What a node gives by its type, where that holds an object. */
    const typed = (
        node: ts.Node,
        held: () => Place | undefined,
    ): Place | undefined => {
        const holding = holdingOf(typeOf(node));
        if (holding === "none") return undefined;
        if (holding === "leaf") return leaves;
        if (holding === "platform") return platform;
        return held();
    };

    const variables = new Map<ts.Symbol, Place | undefined>();
    const variable = (symbol: ts.Symbol): Place | undefined => {
        if (!variables.has(symbol)) {
            const { valueDeclaration } = symbol;
            variables.set(
                symbol,
                valueDeclaration && typed(valueDeclaration, place),
            );
        }
        return variables.get(symbol);
    };
    const flowTo = (from: Place | undefined, to: Place | undefined): void => {
        if (to && !hosts.has(to)) flow(from, to);
    };

    const files = new Set<ts.SourceFile>();
    /** Has a module's own code run, and that of the modules it imports. */
    const loads = (file: ts.SourceFile): void => {
        if (files.has(file) || file.isDeclarationFile) return;
        files.add(file);
        for (const statement of file.statements)
            if (
                ts.isImportDeclaration(statement) ||
                (ts.isExportDeclaration(statement) && statement.moduleSpecifier)
            ) {
                if (
                    ts.isImportDeclaration(statement) &&
                    statement.importClause?.isTypeOnly
                )
                    continue;
                const module = moduleNamed(statement.moduleSpecifier!);
                if (module) loads(module.valueDeclaration as ts.SourceFile);
            } else if (
                !ts.isDeclarationStatement(statement) &&
                !ts.isVariableStatement(statement)
            )
                pending.push(() => within(MODULE, () => visit(statement)));
    };
    const moduleNamed = (specifier: ts.Expression): ts.Symbol | undefined => {
        const symbol = checker.getSymbolAtLocation(specifier);
        return symbol?.valueDeclaration &&
            ts.isSourceFile(symbol.valueDeclaration)
            ? symbol
            : undefined;
    };

    const statements = new Set<ts.VariableStatement>();
    const namespaces = new Map<ts.Symbol, Place>();
    /** A module's exports, as an object. */
    const namespace = (module: ts.Symbol): Place => {
        let held = namespaces.get(module);
        if (!held) {
            const valueOf = (key: string): Place | undefined => {
                const symbol = checker.tryGetMemberInModuleExports(key, module);
                return (
                    symbol &&
                    symbolValue(aliasTarget(checker, symbol) ?? symbol)
                );
            };
            const host: Host = {
                gives: (key) =>
                    key === EVERY
                        ? flows.either(
                              ...checker
                                  .getExportsOfModule(module)
                                  .map(({ name }) => valueOf(name)),
                          )
                        : key.startsWith("@")
                          ? undefined
                          : valueOf(key),
            };
            namespaces.set(
                module,
                (held = flows.holding(flows.object("record", host))),
            );
            loads(module.valueDeclaration as ts.SourceFile);
        }
        return held;
    };

    /** What the name of a declaration stands for. */
    const symbolValue = (symbol: ts.Symbol): Place | undefined => {
        const held = declaredValue(symbol);
        walk();
        return held;
    };
    const declaredValue = (symbol: ts.Symbol): Place | undefined => {
        const declaration = symbol.valueDeclaration;
        if (!declaration) return undefined;
        if (ts.isSourceFile(declaration)) return namespace(symbol);
        const file = declaration.getSourceFile();
        if (file.isDeclarationFile)
            return declaredIn(symbol, "default-lib", "dom", "webgpu")
                ? typed(declaration, () => undefined)
                : hidden;
        loads(file);
        if (ts.isFunctionDeclaration(declaration)) {
            const body = symbol.declarations?.find(hasBody);
            return body && functionValue(body);
        }
        if (ts.isClassDeclaration(declaration)) return classValue(declaration);
        if (ts.isEnumDeclaration(declaration)) return undefined;
        const statement = ts.findAncestor(declaration, ts.isVariableStatement);
        if (
            statement &&
            ts.isSourceFile(statement.parent) &&
            !statements.has(statement)
        ) {
            statements.add(statement);
            pending.push(() => within(MODULE, () => visit(statement)));
        }
        return variable(symbol);
    };

    const functions = new Map<ts.Node, Place>();
    /** A function as a value; `receiver`, what `this` is in it beside what a call gives. */
    const functionValue = (fn: PinnedFunction, receiver?: Place): Place => {
        const known = functions.get(fn);
        if (known) return known;
        const object = flows.object("record");
        others.add(object);
        const held = flows.holding(object);
        functions.set(fn, held);
        const own = ts.isArrowFunction(fn) ? undefined : place();
        flow(receiver, own);
        const taken: (Place | undefined)[] = [];
        let rest: Place | undefined;
        const parameters = fn.parameters.filter(
            ({ name }) => !ts.isIdentifier(name) || name.text !== "this",
        );
        const defaults: [Place | undefined, ts.Expression][] = [];
        for (const parameter of parameters) {
            const given = ts.isIdentifier(parameter.name)
                ? variable(declaredSymbol(checker, parameter.name)!)
                : place();
            if (!ts.isIdentifier(parameter.name)) bind(parameter.name, given);
            else if (ts.isParameterPropertyDeclaration(parameter, fn))
                flow(given, under(parameter.name.text));
            if (parameter.initializer)
                defaults.push([given, parameter.initializer]);
            if (parameter.dotDotDotToken) {
                const list = flows.object("Array");
                rest = flows.content(list, ELEMENTS);
                flowTo(flows.holding(list), given);
            } else taken.push(given);
        }
        object.given = (key, value) => {
            const argument = argumentOf(key);
            if (!argument) return flow(value, own);
            const { index, onwards } = argument;
            for (const each of taken.slice(
                index,
                onwards ? undefined : index + 1,
            ))
                flowTo(value, each);
            if (onwards || index >= taken.length) flow(value, rest);
        };
        const result = flows.content(object, RESULT);
        const async = fn.modifiers?.some(
            ({ kind }) => kind === ts.SyntaxKind.AsyncKeyword,
        );
        const returned = async ? place() : result;
        if (async) flow(promiseOf(returned), result);
        const inner: Scope = {
            receiver: own ?? scope.receiver,
            returned,
            async: async === true,
        };
        pending.push(() =>
            within(inner, () => {
                for (const [given, initializer] of defaults)
                    flowTo(expression(initializer), given);
                if (ts.isBlock(fn.body)) visit(fn.body);
                else returns(fn.body);
            }),
        );
        return held;
    };
    const returns = (value: ts.Expression): void => {
        const held = expression(value);
        if (held)
            flow(
                scope.async ? awaited(held, typeOf(value)) : held,
                scope.returned,
            );
    };

    const baseOf = (of: ts.ClassDeclaration): Place | undefined => {
        const base = of.heritageClauses?.find(
            ({ token }) => token === ts.SyntaxKind.ExtendsKeyword,
        )?.types[0]?.expression;
        return base && expression(base);
    };
    /** A class as a value: a call of it runs its constructor, and gives one of the engine's objects. */
    const classValue = (of: ts.ClassDeclaration): Place => {
        const known = functions.get(of);
        if (known) return known;
        const object = flows.object("record");
        others.add(object);
        const held = flows.holding(object);
        functions.set(of, held);
        flow(engine, flows.content(object, RESULT));
        const construct = of.members.find(
            (member): member is ts.ConstructorDeclaration & PinnedFunction =>
                ts.isConstructorDeclaration(member) && hasBody(member),
        );
        const runs = construct ? functionValue(construct, engine) : baseOf(of);
        object.given = (key, value) => {
            if (runs && key !== RECEIVER) flows.store(runs, key, value);
        };
        within({ ...MODULE, receiver: engine }, () => {
            for (const member of of.members) {
                if (ts.isConstructorDeclaration(member) || !member.name)
                    continue;
                const isStatic = Boolean(
                    ts.getCombinedModifierFlags(member) &
                    ts.ModifierFlags.Static,
                );
                const owner = isStatic ? held : engine;
                if (ts.isPropertyDeclaration(member))
                    storeNamed(
                        owner,
                        member.name,
                        member.initializer && expression(member.initializer),
                    );
                else if (hasBody(member)) define(owner, member);
            }
        });
        return held;
    };
    /** Has an object hold a method, or what an accessor gives and takes. */
    const define = (
        owner: Place,
        member: PinnedFunction & { readonly name?: ts.Node },
    ): void => {
        const name = member.name as ts.PropertyName;
        const value = functionValue(member, owner);
        if (ts.isGetAccessor(member))
            storeNamed(owner, name, run(value, owner, []));
        else if (ts.isSetAccessor(member)) {
            const key = staticPropertyKey(checker, name);
            run(value, owner, [
                {
                    held: read(owner, key ?? EVERY),
                    type: checker.getAnyType(),
                    spread: false,
                },
            ]);
        } else storeNamed(owner, name, value);
    };
    const storeNamed = (
        owner: Place,
        name: ts.PropertyName,
        held: Place | undefined,
    ): void => {
        if (ts.isComputedPropertyName(name)) expression(name.expression);
        flows.store(
            owner,
            staticPropertyKey(checker, name) ??
                (ts.isComputedPropertyName(name)
                    ? unnamedKey(name.expression)
                    : NAMES),
            held,
        );
    };
    /** The names an access may read or write; undefined where only the run knows them. */
    const accessNames = (
        node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    ): readonly string[] | undefined => {
        if (ts.isPropertyAccessExpression(node)) return [node.name.text];
        return pinnedKeyNames(node.argumentExpression);
    };
    /** The key a store under an expression only the run knows holds its value by. */
    const unnamedKey = (key: ts.Expression): string =>
        holdsOnly(typeOf(key), ["number"]) ? ELEMENTS : NAMES;

    /** Has a declared name, or each one of a pattern, hold what it is given. */
    const bind = (name: ts.BindingName, held: Place | undefined): void => {
        if (ts.isIdentifier(name)) {
            flowTo(held, variable(declaredSymbol(checker, name)!));
            return;
        }
        const type = typeOf(name);
        for (const [index, element] of name.elements.entries()) {
            if (ts.isOmittedExpression(element)) continue;
            const { propertyName } = element;
            const key = ts.isArrayBindingPattern(name)
                ? String(index)
                : propertyName
                  ? staticPropertyKey(checker, propertyName)
                  : (element.name as ts.Identifier).text;
            if (propertyName && ts.isComputedPropertyName(propertyName))
                expression(propertyName.expression);
            const given =
                held &&
                (element.dotDotDotToken
                    ? remaining(held, ts.isArrayBindingPattern(name))
                    : flows.either(
                          read(held, key ?? EVERY),
                          ts.isArrayBindingPattern(name)
                              ? iterated(held, type)
                              : undefined,
                      ));
            bind(
                element.name,
                flows.either(
                    given,
                    element.initializer && expression(element.initializer),
                ),
            );
        }
    };
    /** What a rest element of a pattern takes. */
    const remaining = (held: Place, isList: boolean): Place => {
        if (isList) return listOf(read(held, INDEXED));
        const rest = made("record");
        flows.copy(held, rest);
        return rest;
    };

    /** Has a store write a name of an object, or any: an element of what one of the engine's objects holds, `OF_HOST`. */
    const writeOf = (
        {
            expression: written,
        }: ts.PropertyAccessExpression | ts.ElementAccessExpression,
        object: Place,
        name: string | undefined,
    ): void => {
        const holder = unwrapExpression(written);
        const owner =
            ts.isPropertyAccessExpression(holder) &&
            (name === undefined || isElementKey(name))
                ? expression(holder.expression)
                : undefined;
        if (!owner) {
            flows.write(object, name);
            return;
        }
        const key = (holder as ts.PropertyAccessExpression).name.text;
        for (const own of [true, false]) {
            const owners = flows.place((each) => own === (each.host === host));
            flow(owner, owners);
            flows.write(read(owners, key), own ? OF_HOST + (name ?? "") : name);
        }
    };

    /** Has what an assignment writes hold a value. */
    const assign = (target: ts.Expression, held: Place | undefined): void => {
        const node = unwrapExpression(target);
        if (ts.isIdentifier(node)) {
            flowTo(held, identifier(node));
            return;
        }
        if (
            ts.isPropertyAccessExpression(node) ||
            ts.isElementAccessExpression(node)
        ) {
            const object = expression(node.expression);
            if (ts.isElementAccessExpression(node))
                expression(node.argumentExpression);
            if (!object || object === platform) return;
            for (const name of accessNames(node) ?? [undefined]) {
                writeOf(node, object, name);
                flows.store(
                    object,
                    name ??
                        unnamedKey(
                            (node as ts.ElementAccessExpression)
                                .argumentExpression,
                        ),
                    held,
                );
            }
            return;
        }
        if (ts.isArrayLiteralExpression(node)) {
            for (const [index, element] of node.elements.entries())
                if (ts.isSpreadElement(element))
                    assign(
                        element.expression,
                        held && listOf(read(held, INDEXED)),
                    );
                else if (!ts.isOmittedExpression(element))
                    assignDefaulted(element, held && read(held, String(index)));
            return;
        }
        if (ts.isObjectLiteralExpression(node)) {
            for (const property of node.properties)
                if (ts.isSpreadAssignment(property))
                    assign(property.expression, held && remaining(held, false));
                else if (ts.isShorthandPropertyAssignment(property))
                    assign(
                        property.name,
                        held && read(held, property.name.text),
                    );
                else if (ts.isPropertyAssignment(property))
                    assignDefaulted(
                        property.initializer,
                        held &&
                            read(
                                held,
                                staticPropertyKey(checker, property.name) ??
                                    EVERY,
                            ),
                    );
            return;
        }
        contractError(node, "An assignment the engine's flows do not follow.");
    };
    const assignDefaulted = (
        target: ts.Expression,
        held: Place | undefined,
    ): void => {
        if (
            ts.isBinaryExpression(target) &&
            target.operatorToken.kind === ts.SyntaxKind.EqualsToken
        )
            assign(target.left, flows.either(held, expression(target.right)));
        else assign(target, held);
    };

    const identifier = (node: ts.Identifier): Place | undefined => {
        const symbol = resolvedSymbol(checker, node);
        return symbol && declaredValue(symbol);
    };

    const passed = (args: readonly ts.Expression[] | undefined): Passed[] =>
        (args ?? []).map((each) => {
            const spread = ts.isSpreadElement(each);
            const value = spread ? each.expression : each;
            return {
                held: expression(value),
                // Most of what is passed is never asked its type, which is long to find.
                get type() {
                    return typeOf(value);
                },
                spread,
                form: () => ({
                    names: pinnedKeyNames(value),
                    elements:
                        ts.isArrayLiteralExpression(value) &&
                        checker.isTupleType(typeOf(value)) &&
                        !value.elements.some(ts.isSpreadElement)
                            ? value.elements.map(typeOf)
                            : undefined,
                }),
            };
        });

    /** What the library's or the platform's function a call names does. */
    const libraryCall = (
        call: ts.CallExpression,
        declaration: ts.SignatureDeclaration,
        given: readonly Passed[],
    ): Place | undefined => {
        const callee = unwrapExpression(call.expression);
        const member = namedMember(checker, callee);
        const own = libraryStaticMember(checker, callee);
        const owner = declaration.parent;
        const receiver =
            member && !own
                ? {
                      held: expression(member.expression),
                      type: typeOf(member.expression),
                      spread: false,
                  }
                : undefined;
        // The device copies the descriptors it is given.
        if (declarationOrigin(declaration) === "webgpu")
            return typed(call, () => platform);
        const name = own
            ? `${own.owner}.${own.name}`
            : member && ts.isInterfaceDeclaration(owner)
              ? prototypeMethodName(owner, member.name)
              : (member?.name ??
                (ts.isIdentifier(callee) ? callee.text : undefined));
        if (name === undefined)
            contractError(
                call,
                "A library call the engine's flows cannot name.",
            );
        return typed(call, () => library(name, receiver, given, typeOf(call)));
    };

    const call = (node: ts.CallExpression): Place | undefined => {
        const callee = unwrapExpression(node.expression);
        if (callee.kind === ts.SyntaxKind.ImportKeyword) {
            const [specifier] = node.arguments;
            const module = specifier && moduleNamed(specifier);
            if (specifier) expression(specifier);
            return promiseOf(module ? namespace(module) : hidden);
        }
        const given = passed(node.arguments);
        if (callee.kind === ts.SyntaxKind.SuperKeyword) {
            const of = ts.findAncestor(node, ts.isClassDeclaration);
            const base = of && baseOf(of);
            if (base) run(base, undefined, given);
            return undefined;
        }
        const declaration = calledDeclaration(checker, node);
        const origin = declaration && declarationOrigin(declaration);
        if (
            declaration &&
            (origin === "default-lib" ||
                origin === "dom" ||
                origin === "webgpu") &&
            // A value of one of the library's function types is no function of its own.
            !(
                ts.isCallSignatureDeclaration(declaration) &&
                libraryGlobal(checker, callee) === undefined
            ) &&
            !ts.isFunctionTypeNode(declaration)
        )
            return libraryCall(node, declaration, given);
        const member =
            ts.isPropertyAccessExpression(callee) ||
            ts.isElementAccessExpression(callee)
                ? expression(callee.expression)
                : undefined;
        const answer = run(expression(callee), member, given);
        if (declaration || !member || !ts.isPropertyAccessExpression(callee))
            return typed(node, () => answer);
        // The pin has types that lack a member its code calls, which may be
        // the library's; what the platform's answers holds nothing of a program.
        const type = typeOf(node);
        return flows.either(
            answer,
            ...untypedMethods(callee.name.text).map((name) =>
                library(
                    name,
                    { held: member, type, spread: false },
                    given,
                    type,
                ),
            ),
        );
    };

    const construct = (node: ts.NewExpression): Place | undefined => {
        const given = passed(node.arguments);
        const name = libraryGlobal(checker, node.expression);
        if (name === undefined)
            return typed(node, () =>
                run(expression(node.expression), undefined, given),
            );
        return typed(
            node,
            () => construction(name, given, typeOf(node)) ?? platform,
        );
    };

    const objectLiteral = (node: ts.ObjectLiteralExpression): Place => {
        const owner = isHandle(checker.getContextualType(node) ?? typeOf(node))
            ? engine
            : made("record");
        for (const [index, property] of node.properties.entries())
            if (ts.isPropertyAssignment(property))
                storeNamed(
                    owner,
                    property.name,
                    expression(property.initializer),
                );
            else if (ts.isShorthandPropertyAssignment(property))
                storeNamed(owner, property.name, identifier(property.name));
            else if (ts.isSpreadAssignment(property)) {
                const from = expression(property.expression);
                if (from)
                    flows.copy(
                        from,
                        owner,
                        closedPropertyNames(
                            checker,
                            typeOf(property.expression),
                        ),
                        node.properties
                            .slice(index + 1)
                            .flatMap(
                                ({ name }) =>
                                    (name &&
                                        staticPropertyKey(checker, name)) ??
                                    [],
                            ),
                    );
            } else if (hasBody(property)) define(owner, property);
        return owner;
    };
    const arrayLiteral = (node: ts.ArrayLiteralExpression): Place => {
        const list = made("Array");
        const named =
            checker.isTupleType(typeOf(node)) &&
            !node.elements.some(ts.isSpreadElement);
        for (const [index, each] of node.elements.entries())
            if (ts.isSpreadElement(each))
                flows.store(
                    list,
                    ELEMENTS,
                    iterated(
                        expression(each.expression),
                        typeOf(each.expression),
                    ),
                );
            else
                flows.store(
                    list,
                    named ? String(index) : ELEMENTS,
                    expression(each),
                );
        return list;
    };

    const binary = (node: ts.BinaryExpression): Place | undefined => {
        const { left, right } = node;
        switch (node.operatorToken.kind) {
            case ts.SyntaxKind.EqualsToken: {
                const held = expression(right);
                assign(left, held);
                return held;
            }
            case ts.SyntaxKind.BarBarEqualsToken:
            case ts.SyntaxKind.QuestionQuestionEqualsToken:
            case ts.SyntaxKind.AmpersandAmpersandEqualsToken: {
                const held = expression(right);
                assign(left, held);
                return flows.either(expression(left), held);
            }
            case ts.SyntaxKind.BarBarToken:
            case ts.SyntaxKind.QuestionQuestionToken:
                return flows.either(expression(left), expression(right));
            // The left of an `&&` it gives holds no object; the last of a sequence is what it gives.
            case ts.SyntaxKind.AmpersandAmpersandToken:
            case ts.SyntaxKind.CommaToken:
                expression(left);
                return expression(right);
            case ts.SyntaxKind.InstanceOfKeyword:
                expression(left);
                return undefined;
            default:
                expression(right);
                if (isAssignmentOperator(node.operatorToken.kind))
                    assign(left, undefined);
                else expression(left);
                return undefined;
        }
    };

    /** What an expression of the engine's gives, having found the flows of what it runs. */
    const expression = (value: ts.Expression): Place | undefined => {
        const node = unwrapExpression(value);
        if (ts.isIdentifier(node)) return identifier(node);
        if (ts.isPropertyAccessExpression(node)) {
            const symbol = ts.isIdentifier(node.expression)
                ? resolvedSymbol(checker, node.expression)
                : undefined;
            // A library's global holds nothing of the engine's.
            if (symbol && declaredIn(symbol, "default-lib")) return undefined;
            const object = expression(node.expression);
            return object && typed(node, () => read(object, node.name.text));
        }
        if (ts.isElementAccessExpression(node)) {
            const object = expression(node.expression);
            expression(node.argumentExpression);
            return (
                object &&
                typed(node, () =>
                    flows.either(
                        ...(
                            accessNames(node) ?? [
                                unnamedKey(node.argumentExpression) === ELEMENTS
                                    ? INDEXED
                                    : EVERY,
                            ]
                        ).map((name) => read(object, name)),
                    ),
                )
            );
        }
        if (ts.isCallExpression(node)) return call(node);
        if (ts.isNewExpression(node)) return construct(node);
        if (ts.isBinaryExpression(node)) return binary(node);
        if (ts.isObjectLiteralExpression(node)) return objectLiteral(node);
        if (ts.isArrayLiteralExpression(node)) return arrayLiteral(node);
        if (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
            return functionValue(node);
        if (ts.isConditionalExpression(node)) {
            expression(node.condition);
            return flows.either(
                expression(node.whenTrue),
                expression(node.whenFalse),
            );
        }
        if (ts.isAwaitExpression(node))
            return awaited(
                expression(node.expression),
                typeOf(node.expression),
            );
        if (
            ts.isPrefixUnaryExpression(node) ||
            ts.isPostfixUnaryExpression(node)
        ) {
            if (
                node.operator === ts.SyntaxKind.PlusPlusToken ||
                node.operator === ts.SyntaxKind.MinusMinusToken
            )
                assign(node.operand, undefined);
            else expression(node.operand);
            return undefined;
        }
        if (ts.isDeleteExpression(node)) {
            assign(node.expression, undefined);
            return undefined;
        }
        if (ts.isVoidExpression(node) || ts.isTypeOfExpression(node)) {
            expression(node.expression);
            return undefined;
        }
        if (ts.isTemplateExpression(node)) {
            for (const span of node.templateSpans) expression(span.expression);
            return undefined;
        }
        switch (node.kind) {
            case ts.SyntaxKind.ThisKeyword:
                return scope.receiver;
            case ts.SyntaxKind.StringLiteral:
            case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
            case ts.SyntaxKind.NumericLiteral:
            case ts.SyntaxKind.BigIntLiteral:
            case ts.SyntaxKind.RegularExpressionLiteral:
            case ts.SyntaxKind.TrueKeyword:
            case ts.SyntaxKind.FalseKeyword:
            case ts.SyntaxKind.NullKeyword:
            case ts.SyntaxKind.MetaProperty:
            case ts.SyntaxKind.OmittedExpression:
                return undefined;
            default:
                return contractError(
                    node,
                    "An expression the engine's flows do not follow.",
                );
        }
    };

    /** Finds the flows of a statement, or of a part of one. */
    const visit = (node: ts.Node): void => {
        if (
            ts.isTypeNode(node) ||
            ts.isInterfaceDeclaration(node) ||
            ts.isTypeAliasDeclaration(node) ||
            // One nothing names does not run.
            ts.isFunctionDeclaration(node) ||
            ts.isClassDeclaration(node)
        )
            return;
        if (ts.isVariableDeclaration(node))
            bind(node.name, node.initializer && expression(node.initializer));
        else if (ts.isReturnStatement(node)) {
            if (node.expression) returns(node.expression);
        } else if (ts.isThrowStatement(node))
            flow(expression(node.expression), thrown);
        else if (ts.isCatchClause(node)) {
            if (node.variableDeclaration)
                bind(node.variableDeclaration.name, thrown);
            visit(node.block);
        } else if (ts.isForOfStatement(node)) {
            const each = iterated(
                expression(node.expression),
                typeOf(node.expression),
            );
            const held = node.awaitModifier && each ? settled(each) : each;
            const { initializer } = node;
            if (ts.isVariableDeclarationList(initializer))
                bind(initializer.declarations[0]!.name, held);
            else assign(initializer, held);
            visit(node.statement);
        } else if (ts.isForInStatement(node)) {
            expression(node.expression);
            visit(node.statement);
        } else if (ts.isLabeledStatement(node)) visit(node.statement);
        else if (ts.isBreakOrContinueStatement(node)) return;
        else if (ts.isExpression(node)) expression(node);
        else ts.forEachChild(node, visit);
    };

    const operations = new Map<string, Place | undefined>();
    return {
        made: engine,
        operation: (name) => {
            if (!operations.has(name)) {
                const symbol = pinned.exportedSymbol(name);
                operations.set(name, symbol && symbolValue(symbol));
            }
            return operations.get(name);
        },
    };
}
