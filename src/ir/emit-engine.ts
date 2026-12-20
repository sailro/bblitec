/**
 * Engine emission coordinator: wires `EngineEmission` across its cohesive
 * submodules (`emit-engine-args.ts`, `emit-engine-calls.ts`,
 * `emit-engine-reads.ts`, `emit-engine-writes.ts`) and re-exports its public
 * interface.
 */
import { engineObjectCppType } from "../compiler/data-types/handles.js";
import { renderTextureValueCpp } from "../engine-operations.js";
import {
    NativeDefinitions,
    type EngineEmission,
    type EngineEmissionOptions,
    type EngineOperand,
    type EngineSpelled,
} from "./emit-engine-args.js";
import {
    emitEngineCall,
    emitEngineFactoredPostCreate,
    emitEngineMethod,
    emitEnginePartsTexture,
    emitEngineRenderTargetColorTexture,
    emitEngineValueMethod,
} from "./emit-engine-calls.js";
import {
    emitEngineAuditedStyle,
    emitEngineAuthoredMarkup,
    emitEngineSelectorAlternatives,
    emitEngineColorField,
    emitEngineInTest,
    emitEngineMarkupQuery,
    emitEnginePackagedFetch,
    emitEngineRead,
    emitEngineStyleAttribute,
    emitEngineTaskTexture,
    emitEngineVectorComponentRead,
    emitEngineWholeRead,
} from "./emit-engine-reads.js";
import {
    emitEngineChildPush,
    emitEngineNativeParticleStore,
    emitEngineParticleColumnWrite,
    emitEngineVectorComponentWrite,
    emitEngineVectorSet,
    emitEngineWrite,
} from "./emit-engine-writes.js";

export {
    NativeDefinitions,
    type EngineEmission,
    type EngineEmissionOptions,
    type EngineOperand,
    type EngineSpelled,
};

export function engineEmission(options: EngineEmissionOptions): EngineEmission {
    return {
        handleType: engineObjectCppType,
        call: (name, args, node, expression, factoredInit) =>
            emitEngineCall(options, name, args, node, expression, factoredInit),
        factoredPostCreate: (name, args, node, expression, target) =>
            emitEngineFactoredPostCreate(
                options,
                name,
                args,
                node,
                expression,
                target,
            ),
        inTest: (object, key) => emitEngineInTest(options, object, key),
        read: (object, name, site) =>
            emitEngineRead(options, object, name, site),
        wholeRead: (site, index) => emitEngineWholeRead(options, site, index),
        nativeParticleStore: (site, value) =>
            emitEngineNativeParticleStore(options, site, value),
        write: (...args) => {
            const store = emitEngineWrite(options, ...args);
            return typeof store === "string" ? { cpp: store } : store;
        },
        vectorComponentRead: (object, vector, component) =>
            emitEngineVectorComponentRead(options, object, vector, component),
        vectorComponentWrite: (
            object,
            vector,
            component,
            value,
            site,
            operator,
        ) =>
            emitEngineVectorComponentWrite(
                options,
                object,
                vector,
                component,
                value,
                site,
                operator,
            ),
        vectorSet: (object, vector, args, node) =>
            emitEngineVectorSet(options, object, vector, args, node),
        colorField: (object, name, kind) =>
            emitEngineColorField(options, object, name, kind),
        taskTexture: (object, site) =>
            emitEngineTaskTexture(options, object, site),
        heldTexture: renderTextureValueCpp,
        styleAttribute: (call) => emitEngineStyleAttribute(options, call),
        auditedStyle: (call) => emitEngineAuditedStyle(options, call),
        markupQuery: (call) => emitEngineMarkupQuery(options, call),
        authoredMarkup: (call) => emitEngineAuthoredMarkup(options, call),
        selectorAlternatives: (call) =>
            emitEngineSelectorAlternatives(options, call),
        packagedFetch: (call) => emitEnginePackagedFetch(options, call),
        particleColumnWrite: (site, value) =>
            emitEngineParticleColumnWrite(options, site, value),
        childPush: (parent, child, site) =>
            emitEngineChildPush(options, parent, child, site),
        valueMethod: (object, method, args, node) =>
            emitEngineValueMethod(options, object, method, args, node),
        partsTexture: (part, node) =>
            emitEnginePartsTexture(options, part, node),
        renderTargetColorTexture: (target, node) =>
            emitEngineRenderTargetColorTexture(options, target, node),
        method: (object, method, args, node) =>
            emitEngineMethod(options, object, method, args, node),
    };
}
