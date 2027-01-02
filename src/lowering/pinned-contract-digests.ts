/**
 * The pinned syntax native seams transcribe without restating it, each as
 * the digest (`syntaxDigest`) it had when its seam was read. A changed pin
 * refuses generation at the changed place with the new digest: re-read the
 * native seam against the pin, then record that digest here.
 */
export const PINNED_CONTRACT_DIGESTS = {
    /** `device-recovery-contract.ts`: the recovery run, the rebuilds, the capture and resource retirement. */
    deviceRecovery: {
        "src/engine/device-lost-recovery.ts#getState":
            "ece1db914834742800a822099bf1acf7",
        "src/engine/device-lost-recovery-run.ts#runDeviceLostRecovery":
            "384c388cbc5d6ea72b23c9200bb60d71",
        "src/engine/device-lost-recovery-run.ts#rebuildRecoverableTextures":
            "7c8a25d380411a6362227df9ef85fbd3",
        "src/engine/device-lost-recovery-run.ts#runRecoveryStep":
            "798455439d3b2c80ca56149402fb75e7",
        "src/engine/recovery-rebuild.ts#rebuildRegisteredScenes":
            "0d4164cbf6ff7fb90a088bbd16182858",
        "src/engine/recovery-rebuild.ts#rebuildSceneGpu":
            "92ca1bf8ad3c90d7a302c4a19a79dc2e",
        "src/engine/recovery-rebuild.ts#rebuildRenderables":
            "e492cc3ff56577d8ac13955591395a1c",
        "src/engine/recovery-rebuild.ts#runRecoveryStep":
            "798455439d3b2c80ca56149402fb75e7",
        "src/engine/recovery-rebuild.ts#resetFrameGraphTasks":
            "e3c9d0b48d0861723d374aa946e4cfcf",
        "src/engine/recovery-rebuild.ts#_rebuildMeshes":
            "ea8138f23f0e421a978fe347d67d5c05",
        "src/engine/recovery-rebuild.ts#uploadRetainedMesh":
            "21f4d2af0fe203a7bb95827d3e4880dc",
        "src/engine/recovery-rebuild.ts#rebuildSceneTextures":
            "535e1086a30b1de7c5f1b883cc9d0757",
        "src/engine/device-lost-recovery-capture.ts#stampTexture":
            "6daa9d2ec6d45cb728a888f5c21718e4",
        "src/engine/device-lost-recovery-capture.ts#trackDerivedTexture":
            "96a7e9bc873ccc8a3e346cf49c9c4997",
        "src/engine/device-lost-recovery-capture.ts#attachRecoveryCapture":
            "3b605dc9bb32423af3b4ac6fd4cd9ebd",
        "src/engine/device-lost-recovery-capture.ts#_retainDeviceLostRecoveryCapture":
            "03c64d388989be456699b62171122e99",
        "src/engine/device-lost-recovery-capture.ts#_releaseDeviceLostRecoveryCapture":
            "c3468427073472607f2a9842b0ce2575",
        "src/engine/gpu-resource-retirement.ts#runBatch":
            "2592e06aa51637a20eacae1599389f06",
        "src/engine/gpu-resource-retirement.ts#runGpuResourceCallbacks":
            "aeac7ea55d281833af15c33e4c9f4ce0",
        "src/engine/gpu-resource-retirement.ts#disposeGpuResourceRetirements":
            "ea68eb78da4b97995e866cc80703b9db",
    },
    /** `external-renderable-contract.ts`: the render-task protocol of a scene pass. */
    externalRenderables: {
        "src/render/draw-update-batches.ts#enableDrawBatchCollection":
            "cf8746e54300770ca3a742572ce6d8e1",
        "src/render/draw-update-batches.ts#collectBatches":
            "a2fd1906d8611ca29555c48023853a3d",
        "src/render/draw-update-batches.ts#resetBatches":
            "355b1273071c808842f4949c8eca163c",
        "src/render/draw-update-batches.ts#flushBatches":
            "e57b9d9dab0d6e20424d7972186a4c9d",
        "src/render/draw-update-batches.ts#releaseBatches":
            "75df95489c3bd2b5093e1afeb4081db8",
        "src/frame-graph/render-task-base.ts#_buildBindings":
            "42325a5782b49961600b8080f494f8ff",
        "src/frame-graph/render-task-base.ts#prepareRenderTaskPass":
            "f2d6d89aadb8efc024a40ee6742cf5c0",
        "src/frame-graph/render-task-base.ts#setTaskPassState":
            "6ce60971bcfce1c23ef72f448ff5dce1",
        "src/frame-graph/render-task-base.ts#drawTaskOpaque":
            "1761a3f5e970bbd23856da374a244aea",
        "src/frame-graph/render-task-base.ts#updateBindings":
            "4a1b5dbd4e897c946de4fbac985ed4e4",
        "src/frame-graph/render-task-base.ts#drawList":
            "d5dc4381fdd85836f4bffd9c15311fc2",
    },
    /** `gps-pass-contract.ts`: the point renderer's pass instrumentation. */
    gpsPass: {
        "src/gaussian-point-splatting/gps-pass.ts#gpsRefreshPasses":
            "ed3358cc9cd6f5419e7fd706bb952f66",
        "src/gaussian-point-splatting/gps-pass.ts#gpsPassHasDraws":
            "5ee301cbd3ab8f237b6c0394d2f78006",
        "src/gaussian-point-splatting/gps-pass.ts#gpsWithPassDepth":
            "5083943f4c5a4039c4c47ead83c1221c",
        "src/gaussian-point-splatting/gps-pass.ts#loadDescriptor":
            "08cfef1834f02c45c3b240ffb7990075",
        "src/gaussian-point-splatting/gps-pass.ts#wrapPass":
            "5a7c8af9c6bd8ed7876de90cc73e64dc",
        "src/gaussian-point-splatting/gps-pass.ts#hasRendering":
            "91539ebe12ab914791b78d00c00b2f61",
        "src/gaussian-point-splatting/gps-pass.ts#execute":
            "4c85919db39b8468d1a0d4806dfcf791",
        "src/gaussian-point-splatting/gps-pass.ts#installGpsPasses":
            "0f3ff660ddc2681e6a3473ff7225123c",
    },
    /** `rotation-pointer-contract.ts`: slices of `createPlaneRotationGizmo`, and the body of `createPointerDrag` (`dragDefaults`). */
    rotationFactory: {
        initialState: "4174dda189371ac9fb659bfd743800c8",
        canvasRegistration: "605d70c6c6a78b8af6f4f5fe3d7e05d2",
        dragGuard: "6c27cb6725b394b0db27a933f12cc915",
        dragTarget: "d59fbe022068aaab6104ec3c70557574",
        dragTail: "743aaa1bbe37a4b3f87975ba4f7e15ae",
        dragDefaults: "059bc9e165275f16feed04cce7dba97a",
        follow: "9ca930f709038cb799bb494dfb052a65",
        onDragStart: "8d373a667a2ebe130dc882c8e0f9bb76",
        onDragEnd: "6def1fd62d51fb951224563aadc50617",
        onHoverStart: "e85cc17de36c51bf8a68348ffb4ddf65",
        onHoverEnd: "146f23ecfc6dba4078f3eedb6abb2c4c",
    },
    /** `rotation-pointer-contract.ts`: the gizmo's attachment and disposal. */
    rotationLifecycle: {
        "src/gizmo/plane-rotation-gizmo.ts#attachPlaneRotationGizmoToNode":
            "05f4c01de99ef6622c7ddd7210fb5a67",
        "src/gizmo/plane-rotation-gizmo.ts#disposePlaneRotationGizmo":
            "81d4f5e30a8b555d7bea3b0cc7284394",
    },
    /** `physics-viewer-material.ts`: the debug line material's caches, pipeline and renderable. */
    physicsDebugLines: {
        "src/physics/physics-debug-line-material.ts#ensureDevice":
            "90b1cddafcebb0787a1d675376b1ef32",
        "src/physics/physics-debug-line-material.ts#getPipelineCache":
            "231569e7a2dde7bb1d8c49a05746ee3b",
        "src/physics/physics-debug-line-material.ts#clearPhysicsDebugLinePipelineCache":
            "a8da321a646d400e0abc5ffe8fcc4b9d",
        "src/physics/physics-debug-line-material.ts#createPhysicsDebugLineMaterial":
            "3843d860a4641fe566831fe12025719f",
        "src/physics/physics-debug-line-material.ts#getOrCreateLinePipeline":
            "920b51ab625e1ac839812c06cdee6b9d",
        "src/physics/physics-debug-line-material.ts#getMeshBindGroupLayout":
            "ed68739d210b20f9335c1ab8df4a6f1f",
        "src/physics/physics-debug-line-material.ts#buildLineRenderable":
            "0f16fdaf9af7615b3fc74bd30d550843",
        "src/physics/physics-debug-line-material.ts#packWorld":
            "4c42915fb237f045c5bb96d7544eff3b",
    },
    /** `physics-viewer-material.ts`: the body of `physicsDebugLineGroupBuilder`. */
    physicsDebugLineGroup: "2a27336cf15158e90404830d3f51bfd3",
    /** `physics-mesh-lowerer.ts`: the bodies of `MeshAccumulator`'s members. */
    physicsAccumulator: {
        constructor: "1a0fda86543bbcb9ddc82aa84cf1d596",
        addNodeMeshes: "211b942837c70c6c49f500e9bc8bc8e9",
        getVertices: "9e194a8430aeaedf88eff3db0cecb19d",
        getTriangles: "46593c5162486df213a3c04c3ab17e1e",
        freeBuffer: "47dbb3172e760a68b9c7f4632c67ced1",
        _addDescendantMeshes: "21cb08aaeb05b4f95c90b110f72b5b28",
    },
} as const;
