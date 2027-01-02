import ts from "typescript";
import { LoweredSource, LoweringContext } from "./context.js";

const CREATE_MODULE = "src/skeleton/create-skeleton.ts";
const UPDATE_MODULE = "src/skeleton/update-skeleton-bone-matrices.ts";

/**
 * The scene-authored skeleton (`src/skeleton/create-skeleton.ts` and
 * `src/skeleton/update-skeleton-bone-matrices.ts`).
 *
 * Upstream this pair is pure resource plumbing: `createSkeleton` allocates
 * the rgba32float bone-palette texture (four texels per bone, one mat4
 * column each), uploads the caller's matrices into it, widens the joint
 * indices to u32 and maps the two per-vertex buffers the skinning fragment
 * declares; `updateSkeletonBoneMatrices` mirrors a new pose into the
 * skeleton's own array and re-uploads the same row. There is no arithmetic
 * to port beyond the texture's shape, and that shape is already stated once
 * natively by `bone_palette_layout`, which both backends size their palette
 * from.
 *
 * What this lowerer emits is therefore the OWNERSHIP half: the per-vertex
 * joint/weight streams folded into the mesh's own vertex records, the
 * palette copied onto every mesh record the skeleton was assigned to, and
 * the two mesh-record marks (`gpu_deformation`, `pinned_bone_palette`) that
 * put the draw on the pin's own skinned arm. The upload itself is the
 * PAL's, unchanged: both backends already stream `MeshRecord::bone_matrices`
 * into the palette texture every frame, which is what makes an update as
 * live here as the pin's own `writeTexture` is there.
 *
 * The contract assertions below are what keeps that reading honest: if the
 * pin stops taking the palette from its caller, stops widening joints to
 * u32, or stops refusing a mismatched update, generation fails instead of
 * shipping a skeleton whose semantics moved.
 */
export class SkeletonLowerer {
    public constructor(private readonly context: LoweringContext) {}

    public lower(): LoweredSource {
        this.assertCreateContract();
        this.assertUpdateContract();
        return {
            modulePath: CREATE_MODULE,
            symbolName: "createSkeleton,updateSkeletonBoneMatrices",
            header: "",
            source: `// ${this.context.provenance(
                CREATE_MODULE,
                "createSkeleton",
                `${UPDATE_MODULE}#updateSkeletonBoneMatrices`,
            )}
#include <bblite/detail/scene_skeleton_impl.inl>
`,
        };
    }

    /**
     * `createSkeleton` still takes its palette from the caller and still
     * widens the joint indices for the uint32x4 vertex format.
     *
     * Both are load-bearing here. The palette is what this port copies onto
     * the mesh record instead of into a texture of its own, and the u32
     * widening is why `GpuVertex::joint_indices` exists beside the float
     * lane the transcribed stage reads.
     */
    private assertCreateContract(): void {
        const { declaration } = this.context.functionDeclaration(
            CREATE_MODULE,
            "createSkeleton",
        );
        const parameters = declaration.parameters.map((parameter) =>
            ts.isIdentifier(parameter.name) ? parameter.name.text : "",
        );
        const expected = [
            "engine",
            "joints",
            "weights",
            "boneCount",
            "boneData",
        ];
        for (let index = 0; index < expected.length; index += 1) {
            if (parameters[index] !== expected[index]) {
                this.context.contractError(
                    declaration,
                    `Expected createSkeleton parameter ${index} to be ` +
                        `'${expected[index]}', found ` +
                        `'${parameters[index] ?? "none"}'.`,
                );
            }
        }
        const returned = this.context.returnObject(declaration);
        this.context.assertExpressionShape(
            this.context.propertyInitializer(returned, "boneMatrices"),
            "boneData",
            "createSkeleton bone palette",
        );
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "texWidth"),
            "boneCount * 4",
            "createSkeleton bone texture width",
        );
        if (
            !this.context.hasNode(
                declaration,
                (node) =>
                    ts.isNewExpression(node) &&
                    ts.isIdentifier(node.expression) &&
                    node.expression.text === "U32",
            )
        ) {
            this.context.contractError(
                declaration,
                "Expected createSkeleton to widen its joint indices to " +
                    "u32 for the uint32x4 vertex format.",
            );
        }
    }

    /**
     * `updateSkeletonBoneMatrices` still refuses a differently sized pose
     * and still mirrors the caller's array into the skeleton's own before
     * uploading, which is why copying here loses nothing: nothing reaches
     * the GPU between the mirror and the upload.
     */
    private assertUpdateContract(): void {
        const { declaration } = this.context.functionDeclaration(
            UPDATE_MODULE,
            "updateSkeletonBoneMatrices",
        );
        const lengthCheck = this.context.findNodes(
            declaration,
            (node): node is ts.IfStatement => ts.isIfStatement(node),
        );
        if (lengthCheck.length < 2) {
            this.context.contractError(
                declaration,
                "Expected updateSkeletonBoneMatrices to keep its disposed " +
                    "and length guards.",
            );
        }
        this.context.assertExpressionShape(
            lengthCheck[1]!.expression,
            "boneMatrices.length !== skeleton.boneMatrices.length",
            "updateSkeletonBoneMatrices pose length guard",
        );
        if (
            !this.context.hasNode(
                declaration,
                (node) =>
                    ts.isCallExpression(node) &&
                    ts.isPropertyAccessExpression(node.expression) &&
                    node.expression.name.text === "set",
            )
        ) {
            this.context.contractError(
                declaration,
                "Expected updateSkeletonBoneMatrices to mirror the pose " +
                    "into the skeleton's own array.",
            );
        }
        this.context.assertExpressionShape(
            this.context.variableInitializer(declaration, "textureWidth"),
            "skeleton.boneMatrices.length / 4",
            "updateSkeletonBoneMatrices palette width",
        );
    }
}
