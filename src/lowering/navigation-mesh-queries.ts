/**
 * The navigation queries the pinned module makes through
 * `@recast-navigation/core`'s `NavMeshQuery`: `raycast`, `getClosestPoint`,
 * `computePath` and `agentGoto`.
 *
 * A wrapper method that makes one raw Detour call is a native function over
 * the PAL's raw call, its body asserted against the installed package.
 * `NavMeshQuery.computePath`, which decides between several, is lowered from
 * its own body over those, and the pinned functions are lowered over all of
 * them.
 */
import ts from "typescript";
import { doubleLiteral } from "../cpp-literals.js";
import { propertyPath } from "../compiler/syntax.js";
import { contractError } from "../source-location.js";
import {
    propertyName,
    unwrapExpression,
    type LoweringContext,
} from "./context.js";
import {
    numericObject,
    provenance,
    vectorLanes,
    WRAPPER_CORE,
    wrapperClassDeclaration,
    wrapperMethod,
    wrapperModule,
} from "./navigation-wrappers.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    absentBinding,
    collectionBinding,
    recordLiteralCpp,
    type PinnedBinding,
    type PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";

const NAVIGATION_MODULE = "src/navigation/navigation.ts";
const QUERY_CLASS = "NavMeshQuery";
/** `NavMeshQuery.defaultQueryHalfExtents`, as the generated code names it. */
const DEFAULT_EXTENTS = "navigation_default_half_extents";
/** The pinned module's `_tmpHalfExtents`. */
export const PINNED_EXTENTS = "navigation_pinned_half_extents";

/** One wrapper method: its body in the package, its native call and result. */
interface QueryMethod {
    readonly body: string;
    /** The native function over the PAL's raw call. */
    readonly callee: string;
    /** Whether the call takes a search box after its own arguments. */
    readonly searches: boolean;
    /** Each result member a lowered body may read, by its native spelling. */
    readonly members: Readonly<
        Record<string, (owner: string) => PinnedBinding>
    >;
}

const flag =
    (field: string) =>
    (owner: string): PinnedBinding => ({
        cpp: `${owner}.${field}`,
        type: "bool",
    });
const scalar =
    (field: string) =>
    (owner: string): PinnedBinding => ({
        cpp: `${owner}.${field}`,
        type: "scalar",
    });
const point = (owner: string): PinnedBinding => ({
    cpp: `query_point(${owner})`,
    type: "vec3",
});

const QUERY_METHODS: Readonly<Record<string, QueryMethod>> = {
    findNearestPoly: {
        body: `
            const nearestRefRaw = new Raw.UnsignedIntRef();
            const nearestPointRaw = new Raw.Vec3();
            const isOverPolyRaw = new Raw.BoolRef();
            const status = this.raw.findNearestPoly(vec3.toArray(position), vec3.toArray(options?.halfExtents ?? this.defaultQueryHalfExtents), options?.filter?.raw ?? this.defaultFilter.raw, nearestRefRaw, nearestPointRaw, isOverPolyRaw);
            const nearestPoint = vec3.fromRaw(nearestPointRaw);
            Raw.destroy(nearestPointRaw);
            const nearestRef = nearestRefRaw.value;
            Raw.destroy(nearestRefRaw);
            const isOverPoly = isOverPolyRaw.value;
            Raw.destroy(isOverPolyRaw);
            return { success: statusSucceed(status), status, nearestRef, nearestPoint, isOverPoly };`,
        callee: "query_nearest_poly",
        searches: true,
        members: { success: flag("success"), nearestRef: scalar("poly_ref") },
    },
    findClosestPoint: {
        body: `
            const filter = options?.filter ?? this.defaultFilter;
            const halfExtents = options?.halfExtents ?? this.defaultQueryHalfExtents;
            const resultPolyRef = new Raw.UnsignedIntRef();
            const resultPoint = new Raw.Vec3();
            const resultPointOverPoly = new Raw.BoolRef();
            const status = this.raw.findClosestPoint(vec3.toArray(position), vec3.toArray(halfExtents), filter.raw, resultPolyRef, resultPoint, resultPointOverPoly);
            const polyRef = resultPolyRef.value;
            Raw.destroy(resultPolyRef);
            const point = vec3.fromRaw(resultPoint);
            Raw.destroy(resultPoint);
            const isPointOverPoly = resultPointOverPoly.value;
            Raw.destroy(resultPointOverPoly);
            return { success: statusSucceed(status), status, polyRef, point, isPointOverPoly };`,
        callee: "query_closest_point",
        searches: true,
        members: { point },
    },
    closestPointOnPoly: {
        body: `
            const closestPointRaw = new Raw.Vec3();
            const positionOverPolyRaw = new Raw.BoolRef();
            const status = this.raw.closestPointOnPoly(polyRef, vec3.toArray(position), closestPointRaw, positionOverPolyRaw);
            const closestPoint = vec3.fromRaw(closestPointRaw);
            Raw.destroy(closestPointRaw);
            const isPointOverPoly = positionOverPolyRaw.value;
            Raw.destroy(positionOverPolyRaw);
            return { success: statusSucceed(status), status, closestPoint, isPointOverPoly };`,
        callee: "query_closest_point_on_poly",
        searches: false,
        members: { success: flag("success"), closestPoint: point },
    },
    raycast: {
        body: `
            const raycastHit = new Raw.Module.dtRaycastHit();
            const raycastOptions = options?.raycastOptions ?? 0;
            const prevRef = options?.prevRef ?? 0;
            const queryFilter = options?.filter?.raw ?? this.defaultFilter.raw;
            const status = this.raw.raycast(startRef, vec3.toArray(startPosition), vec3.toArray(endPosition), queryFilter, raycastOptions, raycastHit, prevRef);
            const result = {
                success: statusSucceed(status),
                status,
                t: raycastHit.t,
                hitNormal: vec3.fromArray(array(i => raycastHit.get_hitNormal(i), 3)),
                hitEdgeIndex: raycastHit.hitEdgeIndex,
                path: array(i => raycastHit.get_path(i), raycastHit.pathCount),
                maxPath: raycastHit.maxPath,
                pathCost: raycastHit.pathCost
            };
            Raw.destroy(raycastHit);
            return result;`,
        callee: "query_raycast",
        searches: false,
        members: { t: scalar("t") },
    },
    findPath: {
        body: `
            const filter = options?.filter ?? this.defaultFilter;
            const maxPathPolys = options?.maxPathPolys ?? 256;
            const polysArray = new UnsignedIntArray();
            polysArray.resize(maxPathPolys);
            const status = this.raw.findPath(startRef, endRef, vec3.toArray(startPosition), vec3.toArray(endPosition), filter.raw, polysArray.raw, maxPathPolys);
            return { success: statusSucceed(status), status, polys: polysArray };`,
        callee: "query_find_path",
        searches: false,
        members: {
            success: flag("success"),
            polys: (owner) => ({ cpp: `${owner}.polys`, type: "opaque" }),
            "polys.size": (owner) => ({
                cpp: `static_cast<double>(${owner}.polys.size())`,
                type: "scalar",
            }),
        },
    },
    findStraightPath: {
        body: `
            const maxStraightPathPoints = options?.maxStraightPathPoints ?? 256;
            const straightPathOptions = options?.straightPathOptions ?? 0;
            let pathPolys;
            if (Array.isArray(path)) {
                pathPolys = new UnsignedIntArray();
                pathPolys.copy(path);
            } else {
                pathPolys = path;
            }
            const straightPath = new FloatArray();
            straightPath.resize(maxStraightPathPoints * 3);
            const straightPathFlags = new UnsignedCharArray();
            straightPathFlags.resize(maxStraightPathPoints);
            const straightPathRefs = new UnsignedIntArray();
            straightPathRefs.resize(maxStraightPathPoints);
            const straightPathCountRaw = new Raw.IntRef();
            const status = this.raw.findStraightPath(vec3.toArray(start), vec3.toArray(end), pathPolys.raw, straightPath.raw, straightPathFlags.raw, straightPathRefs.raw, straightPathCountRaw, maxStraightPathPoints, straightPathOptions);
            const straightPathCount = straightPathCountRaw.value;
            Raw.destroy(straightPathCountRaw);
            if (Array.isArray(path)) {
                pathPolys.destroy();
            }
            return { success: statusSucceed(status), status, straightPath, straightPathFlags, straightPathRefs, straightPathCount };`,
        callee: "query_find_straight_path",
        searches: false,
        members: { success: flag("success") },
    },
};

/** The native functions over the raw calls, whose bodies `QUERY_METHODS` asserts. */
const QUERY_CALLS = `
/** One \`NavMeshQuery\` call: its raw outputs, and whether Detour reported success. */
struct NavQueryResult : bbl::pal::NavQueryScratch {
    bool success = false;
};
struct NavPathResult {
    std::vector<std::uint32_t> polys;
    bool success = false;
};
struct NavStraightPathResult {
    std::vector<float> points;
    double count = 0;
    bool success = false;
};
static std::array<double, 3> query_lanes(Vec3d value) { return {value.x, value.y, value.z}; }
static Vec3d query_point(const NavQueryResult& result) {
    return Vec3d{result.point.x, result.point.y, result.point.z};
}
static NavQueryResult query_nearest_poly(
    bbl::pal::NavigationHandle plugin, Vec3d position, Vec3d half_extents) {
    NavQueryResult result;
    result.position = query_lanes(position);
    result.extents = query_lanes(half_extents);
    result.success = bbl::pal::navigation_status_succeed(
        bbl::pal::navigation_raw_nearest_poly(plugin, result));
    return result;
}
static NavQueryResult query_closest_point(
    bbl::pal::NavigationHandle plugin, Vec3d position, Vec3d half_extents) {
    NavQueryResult result;
    result.position = query_lanes(position);
    result.extents = query_lanes(half_extents);
    result.success = bbl::pal::navigation_status_succeed(
        bbl::pal::navigation_raw_closest_point(plugin, result));
    return result;
}
static NavQueryResult query_closest_point_on_poly(
    bbl::pal::NavigationHandle plugin, double poly_ref, Vec3d position) {
    NavQueryResult result;
    result.poly_ref = poly_ref;
    result.position = query_lanes(position);
    result.success = bbl::pal::navigation_status_succeed(
        bbl::pal::navigation_raw_closest_point_on_poly(plugin, result));
    return result;
}
static NavQueryResult query_raycast(
    bbl::pal::NavigationHandle plugin, double start_ref, Vec3d start, Vec3d end) {
    NavQueryResult result;
    result.poly_ref = start_ref;
    result.position = query_lanes(start);
    result.end = query_lanes(end);
    result.success = bbl::pal::navigation_status_succeed(
        bbl::pal::navigation_raw_raycast(plugin, result));
    return result;
}
static NavPathResult query_find_path(
    bbl::pal::NavigationHandle plugin, double start_ref, double end_ref,
    Vec3d start, Vec3d end, double max_polys) {
    NavPathResult result;
    result.success = bbl::pal::navigation_status_succeed(bbl::pal::navigation_raw_find_path(
        plugin, start_ref, end_ref, query_lanes(start), query_lanes(end), max_polys,
        result.polys));
    return result;
}
static NavStraightPathResult query_find_straight_path(
    bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end,
    const std::vector<std::uint32_t>& polys, double max_points, double options) {
    NavStraightPathResult result;
    result.success = bbl::pal::navigation_status_succeed(bbl::pal::navigation_raw_straight_path(
        plugin, query_lanes(start), query_lanes(end), polys, max_points, options,
        result.points, result.count));
    return result;
}
`;

/** The value of `name` in an object literal a lowered body returns or passes. */
function literalMember(
    literal: ts.ObjectLiteralExpression,
    name: string,
): ts.Expression | undefined {
    for (const property of literal.properties) {
        if (
            ts.isPropertyAssignment(property) &&
            propertyName(property.name) === name
        )
            return property.initializer;
        if (
            ts.isShorthandPropertyAssignment(property) &&
            property.name.text === name
        )
            return property.name;
    }
    return undefined;
}

function objectLiteral(
    node: ts.Expression | undefined,
    at: ts.Node,
    names: readonly string[],
): ts.ObjectLiteralExpression {
    const literal = node ? unwrapExpression(node) : undefined;
    if (
        !literal ||
        !ts.isObjectLiteralExpression(literal) ||
        literal.properties.some(
            (property) =>
                !property.name ||
                !names.includes(propertyName(property.name) ?? ""),
        )
    )
        return contractError(
            node ?? at,
            `Expected a navigation record of [${names.join(", ")}].`,
        );
    return literal;
}

/** `findPath`'s and `findStraightPath`'s options, which default in the callee. */
function pathOptions(
    name: string,
    options: ts.Expression | undefined,
    call: ts.CallExpression,
    lowerer: PinnedNumericLowerer,
): string[] {
    const allowed =
        name === "findPath"
            ? ["filter", "maxPathPolys"]
            : ["maxStraightPathPoints"];
    const literal = objectLiteral(options, call, allowed);
    if (name === "findPath") {
        const capacity = literalMember(literal, "maxPathPolys");
        return [
            capacity
                ? lowerer.expression(capacity)
                : optionFallback(name, "maxPathPolys"),
        ];
    }
    const capacity = literalMember(literal, "maxStraightPathPoints");
    if (capacity && !lowerer.binding(capacity)?.staticallyAbsent)
        return contractError(
            capacity,
            "Expected computePath to leave the straight-path capacity to findStraightPath.",
        );
    return [
        optionFallback(name, "maxStraightPathPoints"),
        optionFallback(name, "straightPathOptions"),
    ];
}

/** The number `const <local> = options?.<local> ?? <n>` states in a wrapper method. */
function optionFallback(method: string, local: string): string {
    const declaration = wrapperMethod(QUERY_CLASS, method);
    for (const statement of declaration.body.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const variable of statement.declarationList.declarations) {
            if (
                !ts.isIdentifier(variable.name) ||
                variable.name.text !== local ||
                !variable.initializer
            )
                continue;
            const value = unwrapExpression(variable.initializer);
            if (
                ts.isBinaryExpression(value) &&
                value.operatorToken.kind ===
                    ts.SyntaxKind.QuestionQuestionToken &&
                ts.isNumericLiteral(value.right)
            )
                return doubleLiteral(Number(value.right.text));
        }
    }
    return contractError(
        declaration,
        `Expected ${QUERY_CLASS}.${method} to default '${local}' to a number.`,
    );
}

/**
 * `const <name> = <query>.<method>(...)` for each wrapper method: the native
 * call, its result bound to the members the method returns.
 */
function queryCall(
    context: LoweringContext,
    receiver: string,
    extents: string,
    declaration: ts.VariableDeclaration,
    lowerer: PinnedNumericLowerer,
    indent: string,
): string[] | undefined {
    const call = declaration.initializer
        ? unwrapExpression(declaration.initializer)
        : undefined;
    if (
        !call ||
        !ts.isCallExpression(call) ||
        !ts.isPropertyAccessExpression(call.expression) ||
        propertyPath(call.expression.expression)?.join(".") !== receiver ||
        !ts.isIdentifier(declaration.name)
    )
        return undefined;
    const name = call.expression.name.text;
    const method = QUERY_METHODS[name];
    if (!method)
        return contractError(
            call,
            `${QUERY_CLASS}.${name} is not a lowered navigation query.`,
        );
    const declared = wrapperMethod(QUERY_CLASS, name);
    context.assertStatementShapes(
        declared,
        declared.body.statements,
        method.body,
        `${QUERY_CLASS}.${name}`,
    );
    const own = declared.parameters.filter(
        (parameter) =>
            !ts.isIdentifier(parameter.name) ||
            parameter.name.text !== "options",
    ).length;
    if (call.arguments.length < own)
        return contractError(
            call,
            `Expected ${name} to be given its ${own} arguments.`,
        );
    const args = call.arguments
        .slice(0, own)
        .map((argument) => lowerer.expression(argument));
    const options = call.arguments[own];
    if (method.searches) {
        const literal = objectLiteral(options, call, ["halfExtents", "filter"]);
        const box = literalMember(literal, "halfExtents");
        if (!box)
            return contractError(call, `Expected ${name} to name its box.`);
        if (propertyPath(box)?.join(".") !== extents)
            return contractError(
                box,
                `Expected ${name} to search '${extents}'.`,
            );
        args.push(receiver === "this" ? DEFAULT_EXTENTS : PINNED_EXTENTS);
    } else if (name === "findPath" || name === "findStraightPath") {
        args.push(...pathOptions(name, options, call, lowerer));
    } else if (options) {
        return contractError(options, `${name} options are not lowered.`);
    }
    const local = declaration.name.text;
    lowerer.bindLocal(declaration.name, { cpp: local, type: "opaque" });
    lowerer.bindPorts(
        Object.entries(method.members).map(
            ([member, read]) => [`${local}.${member}`, read(local)] as const,
        ),
        declaration,
    );
    return [
        `${indent}const auto ${local} = ${method.callee}(${["plugin", ...args].join(", ")});`,
    ];
}

function soleDeclaration(
    node: ts.Statement,
): ts.VariableDeclaration | undefined {
    return ts.isVariableStatement(node) &&
        node.declarationList.declarations.length === 1
        ? node.declarationList.declarations[0]
        : undefined;
}

/** The glue arrays a wrapper body reads elements of, by their `get`. */
const ARRAY_READS: ReadonlyMap<string, string> = new Map([
    ["findPathResult.polys.get", "findPathResult.polys"],
    ["straightPath.get", "findStraightPathResult.points"],
]);
/** The arrays the wrapper frees by hand; the native results own theirs. */
const ARRAY_RELEASES: ReadonlySet<string> = new Set([
    "findPathResult.polys.destroy",
    "findStraightPathResult.straightPath.destroy",
    "findStraightPathResult.straightPathFlags.destroy",
    "findStraightPathResult.straightPathRefs.destroy",
]);

/** The statements of `NavMeshQuery.computePath` that hold wrapper objects. */
function wrapperPathStatement(
    context: LoweringContext,
    node: ts.Statement,
    lowerer: PinnedNumericLowerer,
    indent: string,
): string[] | undefined {
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression))
        return ARRAY_RELEASES.has(
            propertyPath(node.expression.expression)?.join(".") ?? "",
        )
            ? []
            : undefined;
    const declaration = soleDeclaration(node);
    if (!declaration?.initializer) return undefined;
    if (ts.isObjectBindingPattern(declaration.name)) {
        context.assertStatementShapes(
            node,
            [node],
            "const { straightPath, straightPathCount } = findStraightPathResult;",
            "The straight path computePath reads",
        );
        lowerer.bindPorts(
            [
                [
                    "straightPath",
                    { cpp: "findStraightPathResult.points", type: "opaque" },
                ],
                [
                    "straightPathCount",
                    { cpp: "findStraightPathResult.count", type: "scalar" },
                ],
            ],
            declaration,
        );
        return [];
    }
    if (!ts.isIdentifier(declaration.name)) return undefined;
    switch (declaration.name.text) {
        case "filter":
            // The PAL's query holds the wrapper's default filter.
            context.assertExpressionShape(
                declaration.initializer,
                "options?.filter ?? this.defaultFilter",
                "computePath's filter",
            );
            return [];
        case "halfExtents":
            context.assertExpressionShape(
                declaration.initializer,
                "options?.halfExtents ?? this.defaultQueryHalfExtents",
                "computePath's search box",
            );
            return [];
        case "maxStraightPathPoints":
            context.assertExpressionShape(
                declaration.initializer,
                "options?.maxStraightPathPoints",
                "computePath's straight-path capacity",
            );
            lowerer.bindLocal(declaration.name, absentBinding("undefined"));
            return [];
        case "points":
            context.assertExpressionShape(
                declaration.initializer,
                "[]",
                "computePath's points",
            );
            lowerer.bindLocal(declaration.name, {
                cpp: "points",
                type: "vec3-list",
            });
            return [`${indent}std::vector<Vec3d> points;`];
        default:
            return queryCall(
                context,
                "this",
                "halfExtents",
                declaration,
                lowerer,
                indent,
            );
    }
}

/** `NavMeshQuery.computePath(start, end)`, from the installed package. */
function wrapperComputePath(context: LoweringContext): string {
    const method = wrapperMethod(QUERY_CLASS, "computePath");
    const body = lowerPinnedBody(
        wrapperModule(WRAPPER_CORE),
        method.body.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ["start", { cpp: "start", type: "vec3" }],
                ["end", { cpp: "end", type: "vec3" }],
                ["options", absentBinding("undefined")],
            ]),
            calls: new Map(),
            recordLiteral: recordLiteralCpp,
            expression(node, lowerer) {
                const call = unwrapExpression(node);
                if (!ts.isCallExpression(call) || call.arguments.length !== 1)
                    return undefined;
                const array = ARRAY_READS.get(
                    propertyPath(call.expression)?.join(".") ?? "",
                );
                return array
                    ? `static_cast<double>(${array}[static_cast<std::size_t>(${lowerer.expression(call.arguments[0]!)})])`
                    : undefined;
            },
            statement: (node, lowerer, indent) =>
                wrapperPathStatement(context, node, lowerer, indent),
            returnValue(node) {
                // The pinned caller reads only success and path.
                const literal = objectLiteral(node, method, [
                    "success",
                    "error",
                    "path",
                ]);
                const success = literalMember(literal, "success");
                const path = literalMember(literal, "path");
                if (!success || !path)
                    return contractError(
                        literal,
                        "Expected computePath to return success and path.",
                    );
                if (success.kind === ts.SyntaxKind.TrueKeyword) {
                    context.assertExpressionShape(
                        path,
                        "points",
                        "computePath's path",
                    );
                    return "NavComputedPath{std::move(points), true}";
                }
                context.assertExpressionShape(
                    success,
                    "false",
                    "computePath's failure",
                );
                context.assertExpressionShape(
                    path,
                    "[]",
                    "computePath's failed path",
                );
                return "NavComputedPath{}";
            },
        },
    );
    return `// ${provenance("core", `${QUERY_CLASS}.computePath`)}
struct NavComputedPath {
    std::vector<Vec3d> path;
    bool success = false;
};
static NavComputedPath query_compute_path(
    bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end) {
${body}
}
`;
}

/** The pinned module's `const res = q.computePath(start, end)`. */
function computePathCall(
    declaration: ts.VariableDeclaration,
    lowerer: PinnedNumericLowerer,
    indent: string,
): string[] | undefined {
    const call = declaration.initializer
        ? unwrapExpression(declaration.initializer)
        : undefined;
    if (
        !call ||
        !ts.isCallExpression(call) ||
        propertyPath(call.expression)?.join(".") !== "q.computePath" ||
        !ts.isIdentifier(declaration.name)
    )
        return undefined;
    if (call.arguments.length !== 2)
        return contractError(call, "computePath options are not lowered.");
    const local = declaration.name.text;
    lowerer.bindLocal(declaration.name, { cpp: local, type: "opaque" });
    lowerer.bindPorts(
        [
            [`${local}.success`, { cpp: `${local}.success`, type: "bool" }],
            [
                `${local}.path`,
                collectionBinding(
                    `${local}.path`,
                    (element) =>
                        new Map([[element, { cpp: element, type: "vec3" }]]),
                ),
            ],
        ],
        declaration,
    );
    return [
        `${indent}const auto ${local} = query_compute_path(plugin, ${call.arguments.map((argument) => lowerer.expression(argument)).join(", ")});`,
    ];
}

/** One pinned query over the plugin's `_navMeshQuery`. */
function pinnedQuery(
    context: LoweringContext,
    api: string,
    parameters: readonly string[],
    returnValue: (node: ts.Expression, lowerer: PinnedNumericLowerer) => string,
): string {
    const { file, declaration } = context.functionDeclaration(
        NAVIGATION_MODULE,
        api,
    );
    return lowerPinnedBody(file, declaration.body!.statements, {
        bindings: new Map<string, PinnedBinding>([
            ["plugin", { cpp: "plugin", type: "opaque" }],
            ...parameters.map((name): [string, PinnedBinding] => [
                name,
                { cpp: name, type: "vec3" },
            ]),
        ]),
        calls: new Map([
            ["_assertReady", () => "assert_navigation_ready(plugin)"],
        ]),
        recordLiteral: recordLiteralCpp,
        statement(node, lowerer, indent) {
            const local = soleDeclaration(node);
            if (!local?.initializer || !ts.isIdentifier(local.name))
                return undefined;
            if (local.name.text === "q") {
                context.assertExpressionShape(
                    local.initializer,
                    "plugin._navMeshQuery",
                    "Navigation query owner",
                );
                return [];
            }
            if (
                context.expressionMatchesShape(local.initializer, "r?.t ?? 0")
            ) {
                // The wrapper's raycast always returns its result record.
                const cpp = local.name.text;
                lowerer.bindLocal(local.name, { cpp, type: "scalar" });
                return [`${indent}const double ${cpp} = r.t;`];
            }
            return (
                computePathCall(local, lowerer, indent) ??
                queryCall(
                    context,
                    api === "getClosestPoint" ? "plugin._navMeshQuery" : "q",
                    "_tmpHalfExtents",
                    local,
                    lowerer,
                    indent,
                )
            );
        },
        returnValue: (node, lowerer) =>
            node
                ? returnValue(node, lowerer)
                : contractError(declaration, `Expected ${api}'s result.`),
    });
}

/** `raycast`'s `{ hit, hitPoint? }`. */
function raycastResult(
    node: ts.Expression,
    lowerer: PinnedNumericLowerer,
): string {
    const literal = objectLiteral(node, node, ["hit", "hitPoint"]);
    const hit = literalMember(literal, "hit");
    const hitPoint = literalMember(literal, "hitPoint");
    if (!hit)
        return contractError(literal, "Expected raycast to say if it hit.");
    return `NavRaycastResult{${lowerer.expression(hit)}, ${hitPoint ? lowerer.expression(hitPoint) : "Vec3d{}"}}`;
}

/** `agentGoto` over `CrowdAgent.requestMoveTarget`, which snaps the target. */
function agentGotoDefinition(context: LoweringContext): string {
    const { declaration } = context.functionDeclaration(
        NAVIGATION_MODULE,
        "agentGoto",
    );
    context.assertStatementShapes(
        declaration,
        declaration.body!.statements,
        "crowd._crowd.getAgent(index)?.requestMoveTarget(destination);",
        "Agent move request",
    );
    const request = wrapperMethod("CrowdAgent", "requestMoveTarget");
    context.assertStatementShapes(
        request,
        request.body.statements,
        `
        const { nearestPoint, nearestRef } = this.crowd.navMeshQuery.findNearestPoly(position, {
            halfExtents: this.crowd.navMeshQuery.defaultQueryHalfExtents,
            filter: this.crowd.navMeshQuery.defaultFilter
        });
        return this.crowd.raw.requestMoveTarget(this.agentIndex, nearestRef, vec3.toArray(nearestPoint));
    `,
        "CrowdAgent.requestMoveTarget",
    );
    return `#if BBLITE_HAS_NAV_CROWD
// ${context.provenance(NAVIGATION_MODULE, "agentGoto")}
// ${provenance("core", "CrowdAgent.requestMoveTarget")}
void agent_goto(bbl::pal::NavCrowdHandle crowd, double index, Vec3d destination) {
    const int agent = static_cast<int>(index);
    if (!bbl::pal::navigation_agent_position(crowd, agent)) return;
    bbl::pal::NavQueryScratch nearest;
    nearest.position = query_lanes(destination);
    nearest.extents = query_lanes(${DEFAULT_EXTENTS});
    static_cast<void>(bbl::pal::navigation_raw_crowd_nearest_poly(crowd, nearest));
    static_cast<void>(bbl::pal::navigation_raw_request_move_target(
        crowd, agent, nearest.poly_ref, nearest.point));
}
#endif`;
}

/** The two search boxes: the pinned module's own and the wrapper's default. */
export function navigationSearchBoxes(context: LoweringContext): string {
    const file = context.sourceFile(NAVIGATION_MODULE);
    const core = wrapperModule(WRAPPER_CORE);
    const field = wrapperClassDeclaration(QUERY_CLASS).members.find(
        (member): member is ts.PropertyDeclaration =>
            ts.isPropertyDeclaration(member) &&
            propertyName(member.name) === "defaultQueryHalfExtents",
    )?.initializer;
    if (!field)
        throw new Error(
            `${QUERY_CLASS} no longer declares defaultQueryHalfExtents.`,
        );
    const box = (
        name: string,
        initializer: ts.Expression,
        owner: ts.SourceFile,
        label: string,
    ): string =>
        `inline constexpr Vec3d ${name}{${vectorLanes(
            numericObject(initializer, owner, label),
            label,
        )
            .map(doubleLiteral)
            .join(", ")}};`;
    return [
        "/** The pinned module's `_tmpHalfExtents`, and `NavMeshQuery.defaultQueryHalfExtents`. */",
        box(
            PINNED_EXTENTS,
            context.variableInitializer(file, "_tmpHalfExtents"),
            file,
            "_tmpHalfExtents",
        ),
        box(
            DEFAULT_EXTENTS,
            field,
            core,
            `${QUERY_CLASS}.defaultQueryHalfExtents`,
        ),
    ].join("\n");
}

export const navigationMeshQueryDeclarations = `struct NavRaycastResult {
    bool hit = false;
    Vec3d hit_point{};
};
NavRaycastResult nav_raycast(
    bbl::pal::NavigationHandle plugin,
    Vec3d start,
    Vec3d end);
Vec3d nav_closest_point(
    bbl::pal::NavigationHandle plugin,
    Vec3d position);
std::vector<Vec3d> nav_compute_path(
    bbl::pal::NavigationHandle plugin,
    Vec3d start,
    Vec3d end);
void agent_goto(
    bbl::pal::NavCrowdHandle crowd,
    double index,
    Vec3d destination);`;

/** The definitions, after `assert_navigation_ready`. */
export function navigationMeshQueryDefinitions(
    context: LoweringContext,
): string {
    const lowered = (api: string): string =>
        `// ${context.provenance(NAVIGATION_MODULE, api)}`;
    return `${QUERY_CALLS}
${wrapperComputePath(context)}
${lowered("raycast")}
NavRaycastResult nav_raycast(bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end) {
${pinnedQuery(context, "raycast", ["start", "end"], raycastResult)}
}
${lowered("getClosestPoint")}
Vec3d nav_closest_point(bbl::pal::NavigationHandle plugin, Vec3d position) {
${pinnedQuery(context, "getClosestPoint", ["position"], (node, lowerer) => lowerer.expression(node))}
}
${lowered("computePath")}
std::vector<Vec3d> nav_compute_path(bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end) {
${pinnedQuery(context, "computePath", ["start", "end"], (node, lowerer) => {
    const value = unwrapExpression(node);
    return ts.isArrayLiteralExpression(value) && value.elements.length === 0
        ? "{}"
        : lowerer.portBinding("out", node)!.cpp;
})}
}
${agentGotoDefinition(context)}`;
}
