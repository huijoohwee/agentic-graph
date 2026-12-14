import { execTest, TestResult } from './testRunnerUtils'

const modSchema = () => import('@/__tests__/schema.test')
const modLayoutPositioning = () => import('@/__tests__/layoutPositioning.test')
const modLayoutDatasetKeyStable = () => import('@/__tests__/layoutDatasetKeyStable.test')
const modCanvas3dMode = () => import('@/__tests__/canvas3dMode.test')
const modCanvasXrSessionPolicy = () => import('@/__tests__/canvasXrSessionPolicy.test')
const modCanvasXrPanelSurface = () => import('@/__tests__/canvasXrPanelSurface.test')
const modCanvasXrSharedSurfaceOwnership = () => import('@/__tests__/canvasXrSharedSurfaceOwnership.test')
const modCanvasXrTropicalPlaygroundSurface = () => import('@/__tests__/canvasXrTropicalPlaygroundSurface.test')
const modXrAgenticEcsComposition = () => import('@/__tests__/xrAgenticEcsComposition.test')
const modXrMotionReferencePackage = () => import('@/__tests__/xrMotionReferencePackage.test')
const modXrCameraMoves = () => import('@/__tests__/xrCameraMoves.test')
const modXrShootWorkflow = () => import('@/__tests__/xrShootWorkflow.test')
const modXrAnimationRuntime = () => import('@/__tests__/xrAnimationRuntime.test')
const modXrSharedAssetControlRuntime = () => import('@/__tests__/xrSharedAssetControlRuntime.test')
const modMotionControlRuntime = () => import('@/__tests__/motionControlRuntime.test')
const modMotionControlLiteRtReadiness = () => import('@/__tests__/motionControlLiteRtReadiness.test')
const modMotionControlLiveCameraReadiness = () => import('@/__tests__/motionControlLiveCameraReadiness.test')
const modMotionControlStartStopRace = () => import('@/__tests__/motionControlStartStopRace.test')
const modMotionCaptureLifecycleFailure = () => import('@/__tests__/motionCaptureLifecycleFailure.test')
const modMotionControlSmoothing = () => import('@/__tests__/motionControlSmoothing.test')
const modMotionControlBoundingBox = () => import('@/__tests__/motionControlBoundingBox.test')
const modMotionControlMultiObjectIdentification = () => import('@/__tests__/motionControlMultiObjectIdentification.test')
const modMotionControlCleanRoomBoundary = () => import('@/__tests__/motionControlCleanRoomBoundary.test')
const modMotionControlCapturePlatform = () => import('@/__tests__/motionControlCapturePlatform.test')
const modMotionCaptureSnapshotStability = () => import('@/__tests__/motionCaptureSnapshotStability.test')
const modMotionCaptureResearchIntegrity = () => import('@/__tests__/motionCaptureResearchIntegrity.test')
const modMotionControlCaptureInvocation = () => import('@/__tests__/motionControlCaptureInvocation.test')
const modMotionCapturePeerRuntime = () => import('@/__tests__/motionCapturePeerRuntime.test')
const modXrKeyboardChoreography = () => import('@/__tests__/xrKeyboardChoreography.test')
const modXrSubjectMotionConstraints = () => import('@/__tests__/xrSubjectMotionConstraints.test')
const modXrLegacyPositionWriterConstraints = () => import('@/__tests__/xrLegacyPositionWriterConstraints.test')
const modXrMotionControlAcceptanceConstraints = () => import('@/__tests__/xrMotionControlAcceptanceConstraints.test')
const modXrPhysicsPlayheadOwnership = () => import('@/__tests__/xrPhysicsPlayheadOwnership.test')
const modXrPhysicsHomeSceneAuthorityContract = () => import('@/__tests__/xrPhysicsHomeSceneAuthorityContract.test')
const modXrPhysicsRuntime = () => import('@/__tests__/xrPhysicsRuntime.test')
const modXrPhysicsTuning = () => import('@/__tests__/xrPhysicsTuning.test')
const modXrArPlacementRuntime = () => import('@/__tests__/xrArPlacementRuntime.test')
const modWorkspaceImportXrSpatialCaptureIngestion = () => import('@/__tests__/workspaceImportXrSpatialCaptureIngestion.test')
const modWorkspaceImportXrSpatialCaptureLaunchUrl = () => import('@/__tests__/workspaceImportXrSpatialCaptureLaunchUrl.test')
const modWorkspaceImportXrSpatialCaptureRuntime = () => import('@/__tests__/workspaceImportXrSpatialCaptureRuntime.test')
const modAgentGraphImportFidelity = () => import('@/__tests__/agentGraphImportFidelity.test')
const modAgentGraphLaunchIntegration = () => import('@/__tests__/agentGraphLaunchIntegration.test')
const modAgentGraphHostAdapter = () => import('@/__tests__/agentGraphHostAdapter.test')
const modAgentGraphHostAdapterProgress = () => import('@/__tests__/agentGraphHostAdapterProgress.test')
const modModelAssetRenderPayloadCache = () => import('@/__tests__/modelAssetRenderPayloadCache.test')
const modSpatialCaptureRenderPerformance = () => import('@/__tests__/spatialCaptureRenderPerformance.test')
const modGaussianSplatEditorModel = () => import('@/__tests__/gaussianSplatEditorModel.test')
const modGaussianSplatEditorSurface = () => import('@/__tests__/gaussianSplatEditorSurface.test')
const modVideoSequenceTimelinePreset = () => import('@/__tests__/videoSequenceTimelinePreset.test')
const modCanvasViewDisplayControls = () => import('@/__tests__/canvasViewDisplayControls.test')
const modCanvasViewCardWidgetDisplayControls = () => import('@/__tests__/canvasViewCardWidgetDisplayControls.test')
const modXrAssetConversion = () => import('@/__tests__/xrAssetConversionHarness.test')
const modPmfVoxelImport = () => import('@/__tests__/pmfVoxelImport.test')
const modPmfVoxelVisibility = () => import('@/__tests__/pmfVoxelVisibility.test')
const modVoxelCameraPose = () => import('@/__tests__/voxelCameraPose.test')

export const runSchemaTests = async (results: TestResult[]) => {
  await execTest(results, 'schema.validateDefaults', async () => {
    const mod = await modSchema()
    await mod.testValidateSchemaFillsDefaults()
  })
  await execTest(results, 'schema.behaviorDefaults', async () => {
    const mod = await modSchema()
    await mod.testValidateSchemaBehaviorDefaults()
  })
  await execTest(results, 'schema.typeCRUD', async () => {
    const mod = await modSchema()
    await mod.testAddRenameRemoveNodeType()
  })
  await execTest(results, 'schema.nodePropertyCRUD', async () => {
    const mod = await modSchema()
    await mod.testUpsertRemoveNodeProperty()
  })
  await execTest(results, 'schema.alphaDecayClamp', async () => {
    const mod = await modSchema()
    await mod.testClampAlphaDecay()
  })
  await execTest(results, 'schema.collisionRadiusClamp', async () => {
    const mod = await modSchema()
    await mod.testClampCollisionRadiusUsesSharedBounds()
  })
  await execTest(results, 'schema.semanticNodeRadiusUsesProps', async () => {
    const mod = await modSchema()
    await mod.testRenderNodeRadiusSemanticRespectsNodeSizeAndImportance()
  })
  await execTest(results, 'layout.positioning.cacheKeyAndSkip', async () => {
    const mod = await modLayoutPositioning()
    await mod.testLayoutPositioningSkipsReseedOnToggle()
  })
  await execTest(results, 'layout.positioning.cacheKeyUsesRenderVariant', async () => {
    const mod = await modLayoutPositioning()
    await mod.testLayoutPositioningCacheKeyUsesRenderVariant()
  })
  await execTest(results, 'layout.positioning.variantChangeForcesLayout', async () => {
    const mod = await modLayoutPositioning()
    await mod.testLayoutPositioningForcesLayoutWhenVariantChanges()
  })
  await execTest(results, 'layout.datasetKey.stableAcrossRevision', async () => {
    const mod = await modLayoutDatasetKeyStable()
    await mod.testLayoutDatasetKeyStableAcrossRevision()
  })
  await execTest(results, 'canvas.3dMode.geospatialGuard', async () => {
    const mod = await modCanvas3dMode()
    await mod.testVoxelModeRejectsGeospatialMode()
  })
  await execTest(results, 'canvas.viewSelection.xrSurfaceMode', async () => {
    const mod = await modCanvasXrSharedSurfaceOwnership()
    await mod.testXrModeNormalizesAndCanvasViewSelectionActivatesSurface()
  })
  await execTest(results, 'canvas.xrMode.storeActivationSharedOwner', async () => {
    const mod = await modCanvasXrSharedSurfaceOwnership()
    await mod.testCanvasStoreRoutesXrActivationThroughSharedOwner()
  })
  await execTest(results, 'canvas.xrMode.nativeSessionPolicy', async () => {
    const mod = await modCanvasXrSessionPolicy()
    await mod.testXrSessionPolicyPrefersNativeArWithoutProviderDependency()
  })
  await execTest(results, 'canvas.xrMode.panelSurface', async () => {
    const mod = await modCanvasXrPanelSurface()
    await mod.testXrModeUsesCanonicalFloatingPanel()
  })
  await execTest(results, 'canvas.xrMode.sharedSurfaceOwnershipBoundaries', async () => {
    const mod = await modCanvasXrSharedSurfaceOwnership()
    await mod.testXrSceneSurfaceOwnershipSourceBoundaries()
  })
  await execTest(results, 'canvas.xrMode.sameDocumentPreservesMediaTimeline', async () => {
    const mod = await modCanvasXrSharedSurfaceOwnership()
    await mod.testSameDocumentXrMetadataPreservesMediaAndTimelineWorkspace()
  })
  await execTest(results, 'canvas.xrMode.agenticEcsCompositionBoundary', async () => {
    const mod = await modXrAgenticEcsComposition()
    await mod.testXrAgenticEcsCompositionBoundaryRemainsExplicit()
  })
  await execTest(results, 'canvas.xrMode.motionReferencePackage', async () => {
    const mod = await modXrMotionReferencePackage()
    await mod.testXrMotionReferencePackageIsNativeDeterministicAndGraphBacked()
  })
  await execTest(results, 'canvas.xrMode.cameraMoves', async () => {
    const mod = await modXrCameraMoves()
    await mod.testXrCameraMovesRideSubjectsAndExport()
  })
  await execTest(results, 'canvas.xrMode.shootWorkflow', async () => {
    const mod = await modXrShootWorkflow()
    await mod.testXrShootWorkflowMarksRigsRetimeAndExports()
  })
  await execTest(results, 'canvas.xrMode.animationRuntime', async () => {
    const mod = await modXrAnimationRuntime()
    await mod.testXrAnimationRuntimeIsNativeInvocableAndExportable()
  })
  await execTest(results, 'canvas.xrMode.sharedAssetControlRuntime', async () => {
    const mod = await modXrSharedAssetControlRuntime()
    await mod.testSharedXrAssetControlsDriveMediaMotionTimelineAndGroundedGameMode()
  })
  await execTest(results, 'canvas.xrMode.motionControlRuntime', async () => {
    const mod = await modMotionControlRuntime()
    await mod.testMotionControlRuntimeIsLiteRtInvocableAndXrReady()
  })
  await execTest(results, 'canvas.xrMode.motionControlLiteRtReadiness', async () => {
    const mod = await modMotionControlLiteRtReadiness()
    await mod.testMotionControlLiteRtReadinessUsesProductionModelOwner()
  })
  await execTest(results, 'canvas.xrMode.motionControlLiveCameraReadiness', async () => {
    const mod = await modMotionControlLiveCameraReadiness()
    await mod.testMotionControlLiveCameraProofUsesProductionCaptureLifecycle()
  })
  await execTest(results, 'canvas.xrMode.motionControlStartStopRace', async () => {
    const mod = await modMotionControlStartStopRace()
    await mod.testMotionControlExplicitStopCancelsConcurrentStart()
  })
  await execTest(results, 'canvas.xrMode.motionControlSmoothing', async () => {
    const mod = await modMotionControlSmoothing()
    await mod.testMotionControlSmoothingIsInferenceRateInvariant()
  })
  await execTest(results, 'canvas.xrMode.motionControlWebMcpRuntime', async () => {
    const mod = await modMotionControlRuntime()
    await mod.testMotionControlWebMcpReusesCanonicalXrTargets()
  })
  await execTest(results, 'canvas.xrMode.motionControlBoundingBoxRuntime', async () => {
    const mod = await modMotionControlBoundingBox()
    await mod.testMotionControlBoundingBoxReusesTrackedRoiAndDefaultsOff()
  })
  await execTest(results, 'canvas.xrMode.motionControlBoundingBoxInvocation', async () => {
    const mod = await modMotionControlBoundingBox()
    await mod.testMotionControlBoundingBoxIsStrictlyInvocableWithoutCamera()
  })
  await execTest(results, 'canvas.xrMode.motionControlMultiObjectIdentification', async () => {
    const mod = await modMotionControlMultiObjectIdentification()
    await mod.testMotionControlBoundingBoxIdentifiesAllAuthoredXrSubjects()
  })
  await execTest(results, 'canvas.xrMode.motionControlCleanRoomBoundary', async () => {
    const mod = await modMotionControlCleanRoomBoundary()
    await mod.testMotionControlProductionRemainsCleanRoomAndDependencyFree()
  })
  await execTest(results, 'canvas.xrMode.motionControlCapturePlatform', async () => {
    const mod = await modMotionControlCapturePlatform()
    await mod.testMotionCapturePlatformIsProviderNeutralBoundedAndEvidenceGraded()
  })
  await execTest(results, 'canvas.xrMode.motionCaptureSnapshotStability', async () => {
    const mod = await modMotionCaptureSnapshotStability()
    await mod.testMotionCaptureUiSnapshotsStayStableForReactExternalStores()
  })
  await execTest(results, 'canvas.xrMode.motionCaptureLifecycleFailure', async () => {
    const mod = await modMotionCaptureLifecycleFailure()
    await mod.testMotionCaptureLifecycleTeardownIsFailureSafe()
  })
  await execTest(results, 'canvas.xrMode.motionCaptureResearchIntegrity', async () => {
    const mod = await modMotionCaptureResearchIntegrity()
    await mod.testMotionCaptureResearchGradePreservesRecordingLocalEvidence()
  })
  await execTest(results, 'canvas.xrMode.motionControlCaptureInvocation', async () => {
    const mod = await modMotionControlCaptureInvocation()
    await mod.testMotionCaptureInvocationAndWebMcpConvergeWithoutPayloadDisclosure()
  })
  await execTest(results, 'canvas.xrMode.motionCapturePeerRuntime', async () => {
    const mod = await modMotionCapturePeerRuntime()
    await mod.testMotionCapturePeerRuntimeSharesOnlyBoundedDerivedObservations()
  })
  await execTest(results, 'canvas.xrMode.keyboardChoreography', async () => {
    const mod = await modXrKeyboardChoreography()
    await mod.testXrKeyboardChoreographySharesBrowserAndMcpMotion()
  })
  await execTest(results, 'canvas.xrMode.subjectMotionConstraints', async () => {
    const mod = await modXrSubjectMotionConstraints()
    await mod.testXrSubjectMotionIsFootprintCollisionAndPhysicsAware()
  })
  await execTest(results, 'canvas.xrMode.legacyPositionWriterConstraints', async () => {
    const mod = await modXrLegacyPositionWriterConstraints()
    await mod.testXrLegacyPositionWritersAreConstrainedAndAtomic()
  })
  await execTest(results, 'canvas.xrMode.motionControl.acceptanceConstraints', async () => {
    const mod = await modXrMotionControlAcceptanceConstraints()
    await mod.testXrMotionControlAcceptanceConstraints()
  })
  await execTest(results, 'canvas.xrMode.physics.playheadOwnership', async () => {
    const mod = await modXrPhysicsPlayheadOwnership()
    await mod.testXrPhysicsPlayheadHydrationPreservesActiveOwnership()
  })
  await execTest(results, 'canvas.xrMode.physics.homeSceneAuthority', async () => {
    const mod = await modXrPhysicsHomeSceneAuthorityContract()
    await mod.testXrPhysicsHomeSceneAuthorityRejectsFallbackVariants()
  })
  await execTest(results, 'canvas.xrMode.physics.sourceIdentityLifecycle', async () => {
    const mod = await modXrSubjectMotionConstraints()
    await mod.testXrPhysicsHydrationUsesFullSourceIdentity()
  })
  await execTest(results, 'canvas.xrMode.animation.constrainedMoveObject', async () => {
    const mod = await modXrSubjectMotionConstraints()
    await mod.testXrAnimationMcpReportsConstrainedMoveObjectResolution()
  })
  await execTest(results, 'canvas.xrMode.animation.constrainedActionPath', async () => {
    const mod = await modXrSubjectMotionConstraints()
    await mod.testXrAnimationActionPathsRespectPhysicsAndSceneGeometry()
  })
  await execTest(results, 'canvas.xrMode.physics.nativeDeterministicRuntime', async () => {
    const mod = await modXrPhysicsRuntime()
    await mod.testXrPhysicsRuntimeIsNativeDeterministicAndDataDriven()
  })
  await execTest(results, 'canvas.xrMode.physics.rateInvariantContactDrag', async () => {
    const mod = await modXrPhysicsTuning()
    await mod.testXrPhysicsTuningIsRateInvariantAndRotationAware()
  })
  await execTest(results, 'canvas.xrMode.arPlacement.sessionLifecycle', async () => {
    const mod = await modXrArPlacementRuntime()
    await mod.testXrArPlacementRuntimeIsSessionScopedAndRaceSafe()
  })
  await execTest(results, 'canvas.xrMode.arPlacement.failClosedFrames', async () => {
    const mod = await modXrArPlacementRuntime()
    await mod.testXrArPlacementRuntimeRejectsInvalidAndForeignFrames()
  })
  await execTest(results, 'workspace.import.xrSpatialCapture.localPlyManifestCache', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyLocalUsesSourceManifestCache())
  await execTest(results, 'workspace.import.xrSpatialCapture.localPlyRuntimePendingPayload', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyLocalRuntimeLoadsPendingPayload())
  await execTest(results, 'workspace.import.xrSpatialCapture.localPlyRuntimeBrowserCache', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyLocalRuntimeLoadsBrowserCacheFallback())
  await execTest(results, 'workspace.import.xrSpatialCapture.localPlyRuntimeOperatorSourceRoot', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyLocalRuntimeLoadsOperatorSourceRoot())
  await execTest(results, 'workspace.import.xrSpatialCapture.urlPlyManifestCache', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyUrlUsesCachedManifestWithoutPayloadFetch())
  await execTest(results, 'workspace.import.xrSpatialCapture.urlPlyHeadMimeHint', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testWorkspaceImportXrStandalonePlyUrlUsesHeadMimeHintForExtensionlessAssets())
  await execTest(results, 'workspace.import.xrSpatialCapture.genericUrlSkipsSpatialProbe', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testWorkspaceImportXrStandaloneGenericUrlSkipsSpatialHeadProbe())
  await execTest(results, 'workspace.import.xrSpatialCapture.launchUrlBridgeFallback', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testLaunchImportUrlFallsBackWhenBridgeCreatesNoWorkspacePath())
  await execTest(results, 'workspace.import.url.launchBridgeSuccess', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testLaunchImportUrlSkipsFallbackWhenBridgeCreatesWorkspacePath())
  await execTest(results, 'workspace.import.url.launchBridgeHandled', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testLaunchImportUrlSkipsFallbackWhenBridgeHandledWithoutWorkspacePath())
  await execTest(results, 'workspace.import.xrSpatialCapture.launchLocalFilesBridgeFallback', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testLaunchImportLocalFilesFallsBackWhenBridgeRejects())
  await execTest(results, 'workspace.import.xrSpatialCapture.launchUrlFallbackXrMode', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testLaunchImportUrlFallbackActivatesXrModeForStandalonePlyUrl())
  await execTest(results, 'workspace.import.launchUrlFallback.pdfOpensEditor', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testLaunchImportUrlFallbackOpensEditorWorkspaceForPdfUrl())
  await execTest(results, 'workspace.import.xrSpatialCapture.launchLocalFilesFallbackXrMode', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testLaunchImportLocalFilesFallbackActivatesXrModeForStandalonePlyFile())
  await execTest(results, 'workspace.import.xrSpatialCapture.launchFormats', async () => (await modWorkspaceImportXrSpatialCaptureLaunchUrl()).testWorkspaceImportXrStandalonePlyLaunchImportFormatsStayAdvertised())
  await execTest(results, 'workspace.import.agentGraph.handledSuppressesFallback', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphHandledResultSuppressesLegacyFallbackWithoutCreatedPaths())
  await execTest(results, 'workspace.import.agentGraph.repositoryUsesCanonicalHost', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphRepositoryUrlUsesCanonicalHostAndPreservesProjectionIds())
  await execTest(results, 'workspace.import.agentGraph.repositoryFailsClosedWithoutHost', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphRepositoryUrlFailsClosedWithoutCanonicalHost())
  await execTest(results, 'workspace.import.agentGraph.repositoryRejectsUnsafeUrl', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphRepositoryUrlRejectsUnsafeVariants())
  await execTest(results, 'workspace.import.agentGraph.incompleteFailsClosed', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphIncompleteRepositoryImportFailsClosed())
  for (const name of ['testFolderImportPersistsNativeArtifactAndCancellationPreservesGraph', 'testRetainedJsonReopensEvidenceAndRejectsCorruption', 'testRenderBudgetPrioritizesSelectionWithoutGrowing', 'testStatisticsKeepLoadedGraphAndSelectionScope'] as const) {
    await execTest(results, `workspace.import.fidelity.${name}`, async () => (await modAgentGraphImportFidelity())[name]())
  }
  await execTest(results, 'workspace.import.agentGraph.folderUsesOpaqueCapability', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphFolderUsesOpaqueHostCapability())
  await execTest(results, 'workspace.import.agentGraph.browserFolderFallbackIsSmall', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphBrowserFolderFallbackIsSmallAndExplicit())
  await execTest(results, 'workspace.import.agentGraph.projectionIsBounded', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphCanvasProjectionRejectsUnboundedPayload())
  await execTest(results, 'workspace.import.agentGraph.projectionRejectsPrivatePaths', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphCanvasProjectionRejectsPrivatePathsAndNonCanonicalIds())
  await execTest(results, 'workspace.import.agentGraph.projectionRejectsOversizedProperties', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphCanvasProjectionRejectsOversizedProperties())
  await execTest(results, 'workspace.import.agentGraph.projectionBlocksMutations', async () => (await modAgentGraphLaunchIntegration()).testAgentGraphCanvasProjectionBlocksGraphContentMutations())
  await execTest(results, 'workspace.import.agentGraph.hostOpaqueFolderGrant', async () => (await modAgentGraphHostAdapter()).testAgentGraphHostUsesOpaqueContentAddressedFolderGrant())
  await execTest(results, 'workspace.import.agentGraph.hostStrictMultipartFolder', async () => (await modAgentGraphHostAdapter()).testAgentGraphHostStrictFolderCommitCompletesMultipartRuntime())
  await execTest(results, 'workspace.import.agentGraph.hostStreamsFolder', async () => (await modAgentGraphHostAdapter()).testAgentGraphBrowserAdapterStreamsFolderAndSkipsGeneratedTrees())
  await execTest(results, 'workspace.import.agentGraph.hostStreamsRepositoryProgress', async () => (await modAgentGraphHostAdapterProgress()).testAgentGraphBrowserAdapterStreamsRepositoryProgress())
  await execTest(results, 'workspace.import.agentGraph.hostRepositoryBoundary', async () => (await modAgentGraphHostAdapter()).testAgentGraphHostRepositoryBoundaryIsStrictAndPathSafe())
  await execTest(results, 'workspace.import.agentGraph.defaultCanvasHostRoute', async () => (await modAgentGraphHostAdapter()).testAgentGraphDefaultCanvasBridgeRunsSourceBackedRepositoryIngest())
  await execTest(results, 'workspace.import.agentGraph.defaultCanvasHostOwner', async () => (await modAgentGraphHostAdapter()).testAgentGraphToolbarLauncherOwnsDefaultHostRegistration())
  await execTest(results, 'workspace.import.agentGraph.hostBoundsBrowserProjection', async () => (await modAgentGraphHostAdapter()).testAgentGraphHostRejectsOversizedProjectionBeforeBrowserTransfer())
  await execTest(results, 'workspace.import.xrSpatialCapture.noLegacyModelExports', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyDoesNotAdvertiseGltfGlbExports())
  await execTest(results, 'workspace.import.xrSpatialCapture.spatialRendererNoGraphFallback', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyUsesSpatialRendererInsteadOfGraphFallback())
  await execTest(results, 'workspace.import.xrSpatialCapture.runtimeCacheBudget', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyRuntimeCachesBudgetedLoads())
  await execTest(results, 'workspace.import.xrSpatialCapture.noValidationAssetHardcodes', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyManifestForbidsValidationAssetHardcodes())
  await execTest(results, 'workspace.import.xrSpatialCapture.plyParserGeometryColor', async () => (await modWorkspaceImportXrSpatialCaptureIngestion()).testWorkspaceImportXrStandalonePlyParserPreservesGeometryAndColor())
  await execTest(results, 'workspace.import.xrSpatialCapture.plyParserFidelityDefaults', async () => (await modWorkspaceImportXrSpatialCaptureRuntime()).testWorkspaceImportXrStandalonePlyParserHandlesEndianSamplingAndPartialGaussianRows())
  await execTest(results, 'workspace.import.xrSpatialCapture.runtimeCacheDedupPrune', async () => (await modWorkspaceImportXrSpatialCaptureRuntime()).testWorkspaceImportXrStandalonePlyRuntimeDedupesAndBoundsParsedLoadCache())
  await execTest(results, 'workspace.import.xrSpatialCapture.adaptiveRenderBudget', async () => (await modWorkspaceImportXrSpatialCaptureRuntime()).testWorkspaceImportXrStandalonePlyRuntimeUsesAdaptiveRenderBudget())
  await execTest(results, 'workspace.import.xrSpatialCapture.boundedGaussianSortCadence', async () => {
    const mod = await modSpatialCaptureRenderPerformance()
    await mod.testSpatialCaptureRenderStageUsesBoundedGaussianSortCadence()
  })
  await execTest(results, 'canvas.xrMode.gaussianSplatEditorModel', async () => {
    const mod = await modGaussianSplatEditorModel()
    await mod.testGaussianSplatEditorModelInspectsFiltersAndExports()
  })
  await execTest(results, 'canvas.xrMode.gaussianSplatEditorRuntime', async () => {
    const mod = await modGaussianSplatEditorModel()
    await mod.testGaussianSplatEditorRuntimePreservesSceneDrafts()
  })
  await execTest(results, 'canvas.xrMode.gaussianSplatEditorVisibilitySortParity', async () => {
    const mod = await modGaussianSplatEditorModel()
    await mod.testGaussianSplatEditorVisibilityPreservesSourceOrderAfterDegenerateSort()
  })
  await execTest(results, 'canvas.xrMode.gaussianSplatEditorSurface', async () => {
    const mod = await modGaussianSplatEditorSurface()
    await mod.testGaussianSplatEditorSurfaceIsWiredAndCleanRoom()
  })
  await execTest(results, 'workspace.import.xrSpatialCapture.workerParserTransfer', async () => (await modWorkspaceImportXrSpatialCaptureRuntime()).testWorkspaceImportXrStandalonePlyRuntimeUsesTransferBackedWorkerParser())
  await execTest(results, 'canvas.viewSelection.shared3dSurfaceModeOwner', async () => {
    const mod = await modCanvasXrSharedSurfaceOwnership()
    await mod.testCanvasSurfaceMode3dSelectionUsesSharedOwner()
  })
  await execTest(results, 'canvas.frontmatter.xrSharedPanelSurfaceOwner', async () => {
    const mod = await modCanvasXrSharedSurfaceOwnership()
    await mod.testXrSurfaceFrontmatterPresetActivatesXrCanvasMode()
  })
  await execTest(results, 'canvas.frontmatter.draftWorkspaceSeedNonRuntime', async () => {
    const mod = await modCanvasXrSharedSurfaceOwnership()
    await mod.testDraftWorkspaceSeedFrontmatterExitsXrAndClosesPanels()
  })
  await execTest(results, 'canvas.frontmatter.liveXrSurvivesTropicalStageReplay', async () => {
    const mod = await modCanvasXrTropicalPlaygroundSurface()
    await mod.testLiveXrSurfaceSurvivesTropicalStageAnd3dHostReplay()
  })
  await execTest(results, 'canvas.xr.tropicalPlaygroundNativeSurface', async () => {
    const mod = await modCanvasXrTropicalPlaygroundSurface()
    mod.testTropicalPlaygroundNativeSurfaceOwners()
  })
  await execTest(results, 'canvas.renderSettings.xrModeSelect', async () => {
    const mod = await modCanvas3dMode()
    await mod.testRenderSettings3dModeSelectPreservesXrMode()
  })
  await execTest(results, 'canvas.frontmatter.videoSequenceTimelineStoryboardPreset', async () => {
    const mod = await modVideoSequenceTimelinePreset()
    await mod.testVideoSequenceTimelinePresetRespectsExplicitStoryboardRenderer()
  })
  await execTest(results, 'canvas.frontmatter.panelRoutingPreset', async () => {
    const mod = await modVideoSequenceTimelinePreset()
    await mod.testCanvasFrontmatterPresetAppliesExplicitPanelRouting()
  })
  await execTest(results, 'canvas.frontmatter.strybldrGanttRoutingSerialization', async () => {
    const mod = await modVideoSequenceTimelinePreset()
    await mod.testStrybldrSerializerEmitsBottomPanelGanttRouting()
  })
  await execTest(results, 'canvas.viewDisplayControls.gridSnap.all2dRenderers', async () => {
    const mod = await modCanvasViewDisplayControls()
    await mod.testAll2dRenderersExposeSharedGridSnapDisplayControls()
  })
  await execTest(results, 'canvas.viewDisplayControls.boardLayout.all2dRenderers', async () => {
    const mod = await modCanvasViewDisplayControls()
    await mod.testAll2dRenderersExposeSharedBoardLayoutDisplayControl()
  })
  await execTest(results, 'canvas.viewDisplayControls.aspectRatio.all2dRenderers', async () => {
    const mod = await modCanvasViewDisplayControls()
    await mod.testAll2dRenderersExposeSharedAspectRatioDisplayControl()
  })
  await execTest(results, 'canvas.xrMode.glbAssetRenderGate', async () => {
    const mod = await modCanvas3dMode()
    await mod.testXrModeRendersGlbAssetDocumentsWithoutWebxrSessionGate()
  })
  await execTest(results, 'canvas.xrMode.graphSpatialStage', async () => {
    const mod = await modCanvas3dMode()
    await mod.testXrModeGraphSceneUsesDistinctSpatialStageInsteadOfPlain3dGlobe()
  })
  await execTest(results, 'canvas.xrMode.gltfAssetRenderGate', async () => {
    const mod = await modCanvas3dMode()
    await mod.testXrModeRendersGltfAssetDocumentsWithoutWebxrSessionGate()
  })
  await execTest(results, 'canvas.xrMode.flatModelFacingStability', async () => {
    const mod = await modCanvas3dMode()
    await mod.testXrModePreservesFlatModelFacingInsteadOfAutoRotatingAway()
  })
  await execTest(results, 'canvas.xrMode.modelAssetDocumentScopedRenderIdentity', async () => {
    const mod = await modCanvas3dMode()
    await mod.testXrModeModelAssetSwitchUsesDocumentScopedRenderIdentity()
  })
  await execTest(results, 'canvas.xrMode.modelAssetCameraXyzReset', async () => {
    const mod = await modCanvas3dMode()
    await mod.testXrModeModelAssetSwitchResetsCameraXyzCoordinates()
  })
  await execTest(results, 'canvas.xrMode.gltfIngestParseRenderPipeline', async () => {
    const mod = await modCanvas3dMode()
    await mod.testXrModeGltfIngestParseRenderPipelineUsesNeutralPayload()
  })
  await execTest(results, 'canvas.xrMode.modelAssetRenderPayloadCache', async () => {
    const mod = await modModelAssetRenderPayloadCache()
    await mod.testModelAssetRenderPayloadCachesPendingLocalGlbReads()
  })
  await execTest(results, 'canvas.xrMode.modelAssetRenderPayloadRevisionIdentity', async () => {
    const mod = await modModelAssetRenderPayloadCache()
    await mod.testModelAssetRenderPayloadDoesNotReuseSameLengthRevision()
  })
  await execTest(results, 'canvas.xrAsset.pngToSvgHarness.vtracerZeroToken', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrPngToSvgHarnessUsesVTracerAndZeroTokenCost()
  })
  await execTest(results, 'canvas.xrAsset.pngToSvgHarness.inputFallbacks', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrPngToSvgHarnessFallsBackBeforeToolExecution()
  })
  await execTest(results, 'canvas.xrAsset.pngToSvgHarness.pathBudget', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrPngToSvgHarnessFallsBackForPathBudget()
  })
  await execTest(results, 'canvas.xrAsset.pngTextureFidelity.glbAndGltf', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrPngToGlbAndGltfEmbedSourceTextureFidelity()
  })
  await execTest(results, 'canvas.xrAsset.generatedImageModel.centeredXyzCoordinates', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrGeneratedImageModelUsesCenteredXyzCoordinates()
  })
  await execTest(results, 'canvas.xrAsset.svgToGlbCompiler.unsafeSvgGuard', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrSvgToGlbCompilerRejectsUnsafeSvg()
  })
  await execTest(results, 'canvas.xrAsset.svgToGlbCompiler.manifestInspect', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrSvgToGlbCompilerProducesValidXrManifest()
  })
  await execTest(results, 'workspace.import.xrImage.localSvgToGlbAndGltf', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrImageLocalSvgImportCreatesSourceFilesAndModelArtifacts()
  })
  await execTest(results, 'workspace.import.xrImage.urlPngToGlbAndGltf', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrImageUrlPngImportCreatesSourceFilesAndModelArtifacts()
  })
  await execTest(results, 'workspace.import.xrImage.absoluteUrlPngFilename', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrImageUrlAbsolutePngImportPreservesLocalFilename()
  })
  await execTest(results, 'workspace.import.xrImage.absoluteUrlPngUnicodeFilename', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrImageUrlAbsolutePngImportPreservesUnicodeFilename()
  })
  await execTest(results, 'workspace.import.xrImage.githubBlobPngFilename', async () => {
    const mod = await modXrAssetConversion()
    await mod.testXrImageUrlGithubBlobPngImportNormalizesAndPreservesFilename()
  })
  await execTest(results, 'canvas.viewSelection.voxelGeospatialGuard', async () => {
    const mod = await modCanvas3dMode()
    await mod.testCanvasViewSelectionBlocksVoxelDuringGeospatialMode()
  })
  await execTest(results, 'canvas.viewSelection.rendererOptionsStaySelectable', async () => {
    const mod = await modCanvas3dMode()
    await mod.testCanvasViewRendererOptionsStaySelectableAcrossInactiveVoxelState()
  })
  await execTest(results, 'canvas.viewSelection.mobileFirstGroupedOrder', async () => {
    const mod = await modCanvas3dMode()
    await mod.testCanvasViewMenuKeepsMobileFirstGroupedOrder()
  })
  await execTest(results, 'canvas.viewSelection.geospatialReturnsToCanvasView', async () => {
    const mod = await modCanvas3dMode()
    await mod.testGeospatialSurfaceModeReturnsToCanvasView()
  })
  await execTest(results, 'canvas.viewSelection.timelineDisplayControl', async () => {
    const mod = await modCanvas3dMode()
    await mod.testCanvasViewTimelineToggleUsesSharedViewModeOption()
  })
  await execTest(results, 'canvas.viewSelection.minimapDisplayControl', async () => {
    const mod = await modCanvasViewDisplayControls()
    await mod.testStoryboardMinimapDisplayControlIsDisabled()
  })
  await execTest(results, 'canvas.viewSelection.cardWidgetDisplayControls', async () => {
    const mod = await modCanvasViewCardWidgetDisplayControls()
    await mod.testCardWidgetDisplayControlsAreRendererNeutral()
  })
  await execTest(results, 'canvas.viewSelection.rendererActivates2dSurface', async () => {
    const mod = await modCanvas3dMode()
    await mod.testCanvasViewRendererSelectionActivates2dSurface()
  })
  await execTest(results, 'canvas.viewSelection.storyboardWidgetLayoutRebalance', async () => {
    const mod = await modCanvas3dMode()
    await mod.testStoryboardWidgetLayoutMenuRequestsBalancedRebalance()
  })
  await execTest(results, 'canvas.3dMode.persistedGeospatialGuard', async () => {
    const mod = await modCanvas3dMode()
    await mod.testCanvas3dModeSetterRejectsVoxelWhileGeospatialModeIsPersisted()
  })
  await execTest(results, 'canvas.geospatialPreference.ignoresLegacyUnversionedTrue', async () => {
    const mod = await modCanvas3dMode()
    await mod.testGeospatialOverlayPreferenceIgnoresLegacyUnversionedTrue()
  })
  await execTest(results, 'schema.tabEnterText', async () => {
    const mod = await modSchema()
    await mod.testSchemaTabEnterText()
  })
  await execTest(results, 'schema.persistenceWrites', async () => {
    const mod = await modSchema()
    await mod.testSchemaPersistenceWrites()
  })
  await execTest(results, 'schema.resetImportTextSync', async () => {
    const mod = await modSchema()
    await mod.testResetImportSchemaTabTextSync()
  })
  await execTest(results, 'schema.resetImportApplyModifiedTextSync', async () => {
    const mod = await modSchema()
    await mod.testResetImportSchemaTabApplyModifiedSync()
  })
  await execTest(results, 'schema.uiApplyUsesLatestStoreSchema', async () => {
    const mod = await modSchema()
    await mod.testSchemaUiApplyUsesLatestStoreSchema()
  })
  await execTest(results, 'schema.uiApplyRegistrationGuardsAgainstImportRace', async () => {
    const mod = await modSchema()
    await mod.testSchemaUiApplyRegistrationGuardsAgainstImportRace()
  })
  await execTest(results, 'schema.parseSchemaTextRejectsInvalidJson', async () => {
    const mod = await modSchema()
    await mod.testParseSchemaTextRejectsInvalidJson()
  })

  await execTest(results, 'io.pmfVoxel.import.siblingRepoOptional', async () => {
    const mod = await modPmfVoxelImport()
    await mod.testPmfVoxelImportFromSiblingRepoIfPresent()
  })
  await execTest(results, 'io.pmfVoxel.resolvers.preferImportedLayerMetadata', async () => {
    const mod = await modPmfVoxelImport()
    await mod.testPmfVoxelResolversPreferImportedLayerMetadata()
  })
  await execTest(results, 'io.pmfVoxel.adapter.reusesSharedPlainObjectGuard', async () => {
    const mod = await modPmfVoxelImport()
    await mod.testGraphIoAdapterReusesSharedPlainObjectGuardForPmfDetection()
  })
  await execTest(results, 'io.pmfVoxel.parser.reusesSharedPlainObjectGuard', async () => {
    const mod = await modPmfVoxelImport()
    await mod.testPmfVoxelParserReusesSharedPlainObjectGuard()
  })
  await execTest(results, 'io.pmfVoxel.parseRoute', async () => {
    const mod = await modPmfVoxelVisibility()
    await mod.testPmfJsonRoutesToPmfVoxelParser()
  })
  await execTest(results, 'io.pmfVoxel.multilayerVisibility', async () => {
    const mod = await modPmfVoxelVisibility()
    await mod.testPmfVoxelPositionsUseMultipleLayerHeights()
  })
  await execTest(results, 'three.voxelCamera.defaultConfig', async () => {
    const mod = await modVoxelCameraPose()
    await mod.testVoxelCameraDefaultsAreStable()
  })
  await execTest(results, 'three.voxelCamera.buildIntroPose', async () => {
    const mod = await modVoxelCameraPose()
    await mod.testVoxelCameraBuildsValidIntroPoses()
  })
}
