---
title: "agentic-graph Collaboration Runtime Contract"
doc_type: "Runtime Contract"
status: "active"
contract_version: 92
frontmatter_contract: "required"
ci_command_timeout_ms: 300000
ci_command_timeout_overrides:
  - command: ["node", "canvas/scripts/run_agent_mission_browser_smoke.mjs"]
    timeout_ms: 900000
  - command: ["npm", "-C", "canvas", "run", "test:smoke:xr-v2:browser"]
    timeout_ms: 900000
  - command: ["npm", "run", "check:agentic-travel-commerce-platform"]
    timeout_ms: 900000
  - command: ["npm", "run", "travel-commerce:test"]
    timeout_ms: 900000
  # Isolate measured expensive commands; all but the first retain their five-minute limits.
  # Hosted runners took 156s to over 300s for the spatial full-app check on near-identical code.
  - command: ["npm", "run", "spatial-workspace:full-app"]
    timeout_ms: 600000
  - command: ["node", "canvas/scripts/run_block_editor_browser_smoke.mjs", "--build"]
    timeout_ms: 300000
  - command: ["node", "canvas/scripts/run_python_learning_browser_smoke.mjs"]
    timeout_ms: 300000
  - command: ["node", "canvas/scripts/run_production_runtime_readiness_e2e.mjs"]
    timeout_ms: 900000
  - command: ["node", "canvas/scripts/run_python_learning_offline_smoke.mjs", "--build"]
    timeout_ms: 300000
  - command: ["npm", "run", "runtime:test:core"]
    timeout_ms: 300000
invocation:
  actions: ["/change", "/fix", "/refactor", "/verify", "/release"]
  required_pr_keys: ["action", "scope", "actor", "base_sha"]
  scope_pattern: "^#[a-z0-9]+(?:[.-][a-z0-9]+)*$"
  actor_pattern: "^@[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$"
  base_sha_pattern: "^[0-9a-f]{40}$"
coordination:
  base_branch: "main"
  branch_pattern: "^agent/[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$"
  unique_active_scope: true
  protected_push_refs: ["refs/heads/main"]
local_development:
  canonical_mode: "canonical"
  task_mode: "task"
  mode_environment_variable: "AG_DEV_SOURCE_MODE"
  worktree_policy:
    mode: "same-device-multi-worktree"
    minimum_registered_per_repository: 1
    session_end: # Graph removal policy; AOS-managed tasks use the shared authorized END/quarantine owner.
      completion_state: "completed"
      cleanup_requires: ["clean", "detached", "exact-origin-main", "explicit-target"]
      retain_states: ["canonical", "active", "delivery", "parked"]
      force_remove: false
      delete_branch: false
  canonical_sources:
    - id: "agentic-graph"
      repository_path: "."
      required_path: "."
      canonical_remote: "origin"
      canonical_branch: "main"
      fetch_required: true
      clean_required: true
      task_divergence_allowed: true
    - id: "agentic-canvas-os-docs"
      runtime_repository: "agentic-os"
      repository_path: "../agentic-os"
      required_path: "catalog/dictionaries"
      canonical_remote: "origin"
      canonical_branch: "main"
      fetch_required: true
      clean_required: true
      task_divergence_allowed: false
      pinned_ref_allowed: true
      pinned_ref_frontmatter: "docs/runtime-readiness-contract.md"
deployment:
  allowed_workflows: [".github/workflows/release.yml", ".github/workflows/miaoxyz-production-release.yml", ".github/workflows/miaoxyz-hosted-staged-release.yml", ".github/workflows/miaoxyz-d1-rehearsal.yml", ".github/workflows/travel-mesh-bootstrap.yml"]
  required_trigger: "workflow_dispatch"
  required_branch: "main"
  promotion_policy: "human-authorized-candidate"
  forbidden_triggers: ["push", "pull_request", "repository_dispatch", "schedule"]
  command_patterns: ["node\\s+\\./scripts/core-runtime-release-publications\\.mjs(?:\\s|$)", "wrangler(?:@[^ ]+)?\\s+pages\\s+deploy(?:\\s|$)", "wrangler(?:@[^ ]+)?\\s+versions\\s+(?:upload|deploy)(?:\\s|$)", "wrangler(?:@[^ ]+)?\\s+d1\\s+migrations\\s+apply(?:\\s|$)", "node\\s+\\./scripts/travel-mesh-release\\.mjs\\s+(?:deploy|rollback)(?:\\s|$)", "node\\s+\\./scripts/travel-mesh-bootstrap\\.mjs\\s+apply(?:\\s|$)", "node\\s+\\./scripts/miaoxyz-production-release\\.mjs\\s+(?:prepare|dry-run|deploy)(?:\\s|$)", "node\\s+\\./scripts/miaoxyz-hosted-dev-release\\.mjs\\s+deploy(?:\\s|$)", "node\\s+\\./scripts/miaoxyz-catalog-publish\\.mjs\\s+publish(?:\\s|$)", "node\\s+\\./scripts/miaoxyz-d1-restore-rehearsal\\.mjs\\s+run(?:\\s|$)", "npm\\s+run\\s+[^\\n]*deploy(?!ed)[^\\s]*(?:\\s|$)"]
ci_scopes:
  sheets_release:
    roots: ["scripts/production-sheets.mjs", "scripts/agentic-sheets-source.json", "scripts/__tests__/production-sheets.test.mjs", "scripts/pages-mirror-sync.mjs", "scripts/pages-mirror-headers.mjs", "scripts/production-pages-routing.mjs", "scripts/production-mirror-artifact-entries.mjs", "scripts/verify-agentic-base-route.mjs", "scripts/run-pages-dev-promotion.mjs", ".github/workflows/release.yml"]
    commands:
      - ["npm", "run", "smoke:prepare"]
      - ["node", "--test", "scripts/__tests__/production-sheets.test.mjs"]
  data_view_browser_adapter:
    roots: ["package.json", "canvas/package.json", "grph-shared/package.json", "package-lock.json", "canvas/src/features/markdown/ui/dataViewBrowserAdapter.tsx", "canvas/scripts/build-data-view-adapter.mjs", "canvas/src/__tests__/dataViewBrowserAdapter.test.tsx", "canvas/src/tests/lib/jsdomHarness.ts", "canvas/src/tests/lib/registerCssLoader.ts", "docs/collaboration-runtime-contract.md", ".agentic-os/owner-projections.json", "canvas/src/styles/kgTokens.generated.css", "canvas/src/styles/shared-ui-profile", "grph-shared/src/ui/", "scripts/derive-design-runtime-profile.mjs", "scripts/__tests__/design-system-update.test.mjs"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/dataViewBrowserAdapter.test.tsx"]
      - ["node", "--test", "scripts/__tests__/design-system-update.test.mjs"]
  viewer_surface:
    roots: ["canvas/src/lib/markdown-core/ui/MarkdownBlockContainerCore.impl.engine.runtime.tsx", "canvas/src/lib/markdown-core/ui/markdownBlockContainerCore.editInitialization.ts", "canvas/src/__tests__/viewerSurface.test.tsx"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--import", "./canvas/src/tests/lib/registerCssLoader.ts", "--test", "canvas/src/__tests__/viewerSurface.test.tsx"]
  production_runtime_readiness_local_browser:
    roots: ["docs/TESTING.md", "canvas/scripts/run_production_runtime_readiness_e2e.mjs", "scripts/__tests__/production-runtime-ready-demo.test.mjs", "canvas/src/features/observability-workspace/ObservabilityWorkspace.tsx", "canvas/src/features/observability-workspace/host.mjs", "canvas/src/components/LiveCanvasHero.tsx", "canvas/src/features/agentic-os/LiveCanvasHeroPromptPresetPicker.tsx", "canvas/src/features/agentic-os/activateLiveCanvasHeroDemo.ts", "canvas/src/features/agentic-os/liveCanvasHeroDemoSource.ts", "docs/workspace-seeds/demo.md", "scripts/run-runtime-readiness-demo.mjs"]
    commands:
      - ["node", "canvas/scripts/run_production_runtime_readiness_e2e.mjs"]
      - ["node", "--test", "scripts/__tests__/production-runtime-ready-demo.test.mjs"]
  workspace_project_canvas:
    roots: ["canvas/src/features/workspace-project/", "canvas/viteWorkspaceProject.ts", "canvas/viteWorkspaceArtifactBridge.ts", "canvas/src/features/panels/views/HistoryView.tsx", "canvas/src/__tests__/workspaceProjectPanel.test.tsx", "canvas/src/__tests__/workspaceProjectBridge.test.ts", "canvas/src/__tests__/workspaceCrossViewSync.test.tsx", "canvas/src/__tests__/storyboardWidgetMediaRecoveryBudget.test.tsx"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/workspaceProjectPanel.test.tsx", "canvas/src/__tests__/workspaceProjectBridge.test.ts", "canvas/src/features/workspace-project/__tests__/workspaceTaskBoardViews.test.tsx", "canvas/src/features/workspace-project/__tests__/workspaceSprintViews.test.tsx"]
      - ["node", "--test", "canvas/src/features/workspace-project/__tests__/workspaceTaskSnapshot.test.mjs"]
  sequence_flow:
    roots: ["canvas/src/features/sequence", "canvas/src/__tests__/sequenceFlow.test.ts", "canvas/src/__tests__/sequenceFlowPresentation.test.tsx", "canvas/src/__tests__/sequenceFlowReadiness.test.ts", "canvas/src/lib/routing/queryParams.ts", "canvas/src/features/agentic-os/useAgenticOsRemoteGrammarAutoHydration.tsx", "canvas/src/features/workspace-fs/workspaceSeedProvider.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/sequenceFlow.test.ts", "canvas/src/__tests__/sequenceFlowPresentation.test.tsx", "canvas/src/__tests__/sequenceFlowReadiness.test.ts"]
  source_files_bootstrap:
    roots: ["canvas/src/features/workspace-fs/applyWorkspaceImportToCanvas.ts", "canvas/src/features/source-files/sourceFilesRuntimeMaterialization.ts", "canvas/src/features/source-files/sourceFileParsedState.ts", "canvas/src/__tests__/workspaceBootstrapInventoryConvergence.test.ts", "canvas/src/__tests__/workspaceSeedMaterialization.test.ts", "canvas/src/features/source-files/sourceFilesBootstrapStartup.ts", "canvas/src/features/source-files/SourceFilesPersistenceBootstrap.tsx", "canvas/src/features/source-files/useSourceFilesWorkspaceRuntime.ts", "canvas/src/features/source-files/useSourceFilesCloudSync.ts", "canvas/src/features/source-files/useSourceFilesSeedSync.ts", "canvas/src/features/source-files/sourceFilesPersistenceContracts.ts", "canvas/src/__tests__/workspaceBootstrapSourceAuthority.test.ts", "canvas/src/__tests__/sourceFilesIngestStaleGuard", "canvas/src/__tests__/helpers/sourceFilesBootstrapSource.ts", "canvas/src/__tests__/sourceFilesStorageSync.test.ts", "canvas/src/__tests__/flightSimSourceAuthorityStorage.test.ts", "canvas/src/__tests__/agentic-graph-storage-enhancement-properties-persistence.test.ts", "canvas/src/__tests__/launchSpotlightStatusCardSharedLookupRegression.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/workspaceBootstrapInventoryConvergence.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "sourceFiles.persistence.usesContentHashNotLengthOnly", "workspace.selection.switch.passiveSameTextKeepsFrontmatterPreset", "runtimePersistence.syncKey.ssot.sharedAcrossSubscriptions", "sourceFiles.ingest.bootstrap.hydratesPendingUrlSeeds", "sourceFiles.ingest.directTextPath.keepsMarkdownLikeUrls", "sourceFiles.bootstrap.mountsEagerlyBeforeIdleStartupRuntimes", "sourceFiles.bootstrap.ignoresPersistedWorkspaceBackedSourceFiles", "sourceFiles.slice.startsEmptyAndDefersWorkspaceSeedsToBootstrap", "sourceFiles.bootstrap.resyncsOnlyOnActivePathChanges", "sourceFiles.bootstrap.resyncsOnWorkspaceFsSeedChanges", "sourceFiles.parsedState.ownership.centralized", "workspaceRuntime.reusesParsedWorkspaceSourceFileInsteadOfDirectGraphOverride", "workspaceRuntime.applyUsesDirectParserPathForActiveText", "workspaceRuntime.applyGuardsStaleSourceFileSwitch", "workspaceRuntime.canvasAutoApplySkipsWidgetMode", "workspaceRuntime.refresh.setSourceFiles.immediatelySchedulesComposeApply"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "workspace.import.reusesRefreshSnapshotForApply", "workspace.import.focus.avoidsDuplicateGraphApply", "workspace.refresh.manualActions.suppressFollowUpFsEvent", "workspace.inlineText.ownership.centralized", "workspace.writeThroughAndActiveDocSync.ownership.centralized", "sourceFiles.db.persist.skipsUnchangedRows", "sourceFiles.storageSync.documentHash.forbidsParsedTextHashFeedback", "sourceFiles.bootstrap.storageInboundApply.skipsQueueEcho", "sourceFiles.bootstrap.safariStorageSync.guarded", "workspace.activeMaterialization.skipsImportWhenGraphApplyDisabled", "workspace.markdownDocumentSetter.decouplesWorkspaceViewMode", "spotlight.statusCard.sharedLookup.rootFix", "spotlight.statusCard.seedSyncDebug.tinyStatusLine", "storage.enhancement.property.02.offlineRetention", "storage.enhancement.sourceFiles.bootstrapQueueOwner", "workspaceFs.bootstrap.materialize."]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "ui.sourceFiles.ingest.staleParseGuard", "ui.sourceFiles.ingest.dedupesPendingSameText"]
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/flightSimSourceAuthorityStorage.test.ts"]
  incremental_imports:
    roots: ["canvas/src/features/workspace-fs/sourceIndex.ts", "canvas/src/features/markdown-workspace/workspaceImport/incrementalImport.ts", "canvas/src/features/markdown-workspace/workspaceImport/localImport.ts", "canvas/src/features/markdown-workspace/workspaceImport/localFolderImport.ts", "canvas/src/features/markdown-workspace/workspaceImport/pendingLocalImport.ts", "canvas/src/features/markdown-workspace/workspaceImport/refreshIndexedSource.ts", "canvas/src/lib/websites/server/websiteImportRevalidation.ts", "canvas/src/__tests__/incrementalWorkspaceImports.test.ts", "canvas/src/__tests__/incrementalWebsiteImports.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/incrementalWorkspaceImports.test.ts", "canvas/src/__tests__/incrementalWebsiteImports.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "workspace.import.localFiles", "workspace.import.localFolder", "workspace.importUrl", "policy.boundary.forbidHardcodedRuntimeValidationInput"]
  import_inventory:
    roots: ["canvas/src/features/workspace-fs/importInventory.ts", "canvas/src/features/workspace-fs/importInventoryPersistence.ts", "canvas/src/features/source-files/websiteImportSelectionSession.ts", "canvas/src/features/markdown-workspace/workspaceImport/incrementalImport.ts", "canvas/src/features/markdown-workspace/workspaceImport/localImport.ts", "canvas/src/features/markdown-workspace/workspaceImport/localFolderImport.ts", "canvas/src/lib/markdown-workspace-runtime/useMarkdownWorkspaceExplorerState.tsx", "canvas/src/__tests__/importInventory.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/importInventory.test.ts"]
  website_stable_paths:
    roots: ["canvas/src/features/workspace-fs/websiteCollections.ts", "canvas/src/features/markdown-workspace/workspaceImport/webpageUrlExport.ts", "canvas/src/features/workspace-fs/workspaceSeedProviderPaths.ts", "canvas/src/features/workspace-fs/workspaceFsPersistedReconciliation.ts", "canvas/src/features/workspace-fs/workspaceRevealInFileManager.ts", "canvas/src/features/markdown-workspace/useWorkspaceFileActions/websiteImportNodeWriter.ts", "canvas/viteWorkspaceReveal.ts", "canvas/viteWorkspaceRevealSnapshot.ts", "canvas/src/lib/websites/websiteCrawlTablePanel.ts", "canvas/src/__tests__/websiteStablePaths.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/websiteStablePaths.test.ts", "canvas/src/__tests__/websiteCollections.test.ts"]
  website_import_visibility:
    roots: ["canvas/src/features/markdown-workspace/MarkdownWorkspaceExplorer.tsx", "canvas/src/features/markdown-workspace/MarkdownWorkspaceExplorerHeaderActions.tsx", "canvas/src/lib/websites/websiteSitemapMarkdown.ts", "canvas/src/features/markdown-workspace/useWorkspaceFileActions/websiteImportAction.ts", "canvas/src/__tests__/activeWorkspaceSourceVisibility.test.tsx", "canvas/src/__tests__/websiteImportRendererDefaults.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/activeWorkspaceSourceVisibility.test.tsx", "canvas/src/__tests__/websiteImportRendererDefaults.test.ts"]
  native_document_analysis:
    roots: ["canvas/src/lib/graph/textAnalysis/", "canvas/src/lib/graph/graphragTextAnalytics.ts", "canvas/src/lib/graph/graphragTextPipeline.ts", "canvas/src/lib/graph/extractiveSummarization.ts", "canvas/src/lib/semantic-mode/keyword", "canvas/src/features/semantic-mode/keywordStopwords.ts", "canvas/src/features/panels/views/DocumentInsights.tsx", "canvas/src/features/panels/views/DocumentKeywordInsights.tsx", "canvas/src/components/DashboardCanvas/", "canvas/src/__tests__/nativeDocumentAnalysis", "canvas/src/__tests__/keywordMode.test.ts", "canvas/src/lib/parsers/documentPassageGraph", "canvas/src/workers/documentPassageGraph.worker.ts", "canvas/src/features/panels/views/DocumentPassageInsights.tsx", "canvas/src/features/markdown-workspace/documentInsightsRuntime.ts", "canvas/src/__tests__/documentPassage"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/nativeDocumentAnalysis.test.ts", "canvas/src/__tests__/nativeDocumentAnalysisPanel.test.tsx", "canvas/src/__tests__/documentPassageGraph.test.ts", "canvas/src/__tests__/documentPassageGraphWorker.test.ts", "canvas/src/__tests__/documentPassageInsights.test.tsx"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "keywordMode", "documentInsights", "dashboardCanvas", "textAnalysis", "policy.boundary.forbidHardcodedRuntimeValidationInput"]
  website_markdown_safety:
    roots: ["canvas/src/cli/convert-webpage-url-to-md.ts", "canvas/src/lib/markdown/htmlToMarkdownUnified.ts", "canvas/src/lib/markdown/htmlToMarkdownHast.ts", "canvas/src/lib/markdown/htmlToMarkdownLayout.ts", "canvas/src/lib/markdown/htmlToMarkdownMedia.ts", "canvas/src/lib/websites/server/crawlerNetworkPolicy.ts", "canvas/src/lib/websites/server/websiteImportCore.ts", "canvas/src/lib/websites/server/websiteImportStorage.ts", "canvas/src/lib/websites/server/websiteImportServer.ts", "canvas/src/lib/websites/server/nativeWebsiteCrawler.ts", "canvas/src/lib/websites/webpageClientConvert.ts", "canvas/src/lib/websites/webpageHtmlToMarkdownArtifact.ts", "canvas/src/__tests__/websiteImportSafety.test.ts", "canvas/src/__tests__/webpageConversionSafety.test.ts", "canvas/src/__tests__/crossRepoBoundaryGuards.test.ts", "canvas/src/__tests__/htmlToMarkdownUnified.test.ts", "canvas/src/__tests__/markdownGithubIngestion.test.ts", "canvas/src/__tests__/markdownImageRichMediaPreview.test.tsx", "canvas/src/__tests__/staticRichMediaPanelPreview.test.tsx", "canvas/src/__tests__/webpageLayoutToGraph.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/websiteImportSafety.test.ts", "canvas/src/__tests__/webpageConversionSafety.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "websiteImport", "webpage.htmlToArtifact", "html.unifiedToMarkdown", "workspace.importUrl", "agentReady.webMcpRuntime.importUrlControl", "policy.boundary.forbidHardcodedRuntimeValidationInput", "markdown.ingest.htmlIframe", "markdown.preview.rendersMarkdownImageVideoAudioIframe", "richMedia.panel.staticPreview", "webpage.layoutToGraph.keepsImportantHeading", "webpage.layoutToGraph.preservesSemanticWrapper"]
  website_import_selection:
    roots: ["canvas/src/lib/websites/websiteImportSelection.ts", "canvas/src/lib/websites/server/websiteImportDiscovery.ts", "canvas/src/lib/websites/server/websiteDiscoveryCache.ts", "canvas/src/lib/websites/server/websiteImportJob.ts", "canvas/src/lib/websites/server/websiteImportServerHelpers.ts", "canvas/src/lib/websites/server/websiteImportTypes.ts", "canvas/src/features/source-files/WebsiteImportSelectionView.tsx", "canvas/src/features/source-files/websiteImportSelectionSession.ts", "canvas/src/features/source-files/SourceFileWebsiteActions.tsx", "canvas/src/features/source-files/websiteImportTreeProjection.ts", "canvas/src/features/markdown-workspace/MarkdownWorkspaceSourceFilesList.tsx", "canvas/src/features/markdown-workspace/MarkdownFileTree.tsx", "canvas/src/features/panels/mainPanelTabs.ts", "canvas/src/features/panels/ui/mainPanelHelpIconLibrary.tsx", "canvas/src/components/toolbar/useCanvasToolbarContext.ts", "canvas/src/lib/toolbar/LaunchDropdownImportUrlItem.tsx", "canvas/src/features/markdown-explorer/workspaceActionBridge.ts", "canvas/src/__tests__/websiteImportSelection.test.ts", "canvas/src/__tests__/websiteImportSelectionPanel.test.tsx", "canvas/src/__tests__/websiteFolderImport.test.tsx", "canvas/src/tests/lib/importInventoryHarness.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--import", "./canvas/src/tests/lib/registerCssLoader.ts", "--test", "canvas/src/__tests__/websiteImportSelection.test.ts", "canvas/src/__tests__/websiteImportSelectionPanel.test.tsx", "canvas/src/__tests__/websiteFolderImport.test.tsx"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "websiteImport.launch", "webpage.htmlToArtifact", "html.unifiedToMarkdown"]
  source_file_icon_menu:
    roots: ["canvas/src/features/markdown-workspace/markdownFileTreeContextMenuItems.ts", "canvas/src/__tests__/markdownFileTreeContextMenuItems.test.ts", "canvas/src/features/markdown-workspace/MarkdownFileTree.tsx", "canvas/src/features/markdown-workspace/MarkdownFileTreeRowButton.tsx", "canvas/src/features/markdown-workspace/MarkdownWorkspaceSourceFilesList.tsx", "canvas/src/lib/ui/overlay.tsx", "canvas/src/features/markdown-workspace/main/viewer/floatingMenuStyles.ts", "canvas/src/lib/markdown-core/ui/MarkdownInlineSelectionToolbar.tsx", "canvas/src/__tests__/sourceFileIconMenu.test.tsx", "canvas/src/__tests__/markdownFileTreeRowButton.test.tsx", "canvas/src/__tests__/panelSemanticContract.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/sourceFileIconMenu.test.tsx"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "ui.workspace.responsiveMenusAndDataViewSurfaces", "markdown.viewer.inlineEdit.toolbar", "workspace.fileTreeContextMenu"]
  workspace_local_reveal_and_refresh:
    roots: ["canvas/src/__tests__/websiteImportStorageDefaults.test.ts", "canvas/viteWorkspaceRevealSnapshot.ts", "canvas/src/features/workspace-fs/workspaceRevealContract.ts", "canvas/src/__tests__/workspaceRevealSnapshot.test.ts", "canvas/viteWorkspaceReveal.ts", "canvas/viteWorkspaceArtifactBridge.ts", "canvas/src/features/workspace-fs/workspaceRevealInFileManager.ts", "canvas/src/lib/markdown-workspace-runtime/useMarkdownWorkspaceViewShell.tsx", "canvas/src/lib/markdown-workspace-runtime/MarkdownWorkspaceRuntime.impl.tsx", "canvas/src/features/markdown-workspace/workspaceImport/refreshWebsiteImportMarkdown.ts", "canvas/src/features/markdown-workspace/useWorkspaceFileActions/mutationActions.ts", "canvas/src/__tests__/workspaceRevealInFileManager.test.ts", "canvas/src/__tests__/workspaceRevealMenu.test.tsx", "canvas/src/__tests__/websiteImportContentRefresh.test.ts", "canvas/src/__tests__/markdownWorkspaceViewShellSelectionSource.test.tsx"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/workspaceRevealInFileManager.test.ts", "canvas/src/__tests__/workspaceRevealMenu.test.tsx", "canvas/src/__tests__/workspaceRevealSnapshot.test.ts", "canvas/src/__tests__/websiteImportStorageDefaults.test.ts", "canvas/src/__tests__/websiteImportContentRefresh.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "workspace.selection.fileExplorer", "markdown.workspace.viewShell.noFileRowFormatControls", "webpage.htmlToArtifact", "html.unifiedToMarkdown"]
  storyboard_collision_scaling:
    roots: ["canvas/src/components/StoryboardWidgetCanvas/storyboardFixedCardCollisionLayout2d.ts", "canvas/src/components/StoryboardWidgetCanvas/useStoryboardCardOverlayProjection2d.ts", "canvas/src/features/parsers/canvasFrontmatterPreset.ts", "canvas/src/__tests__/storyboardCollisionScaling.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/storyboardCollisionScaling.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "storyboardWidget.widget.collision", "storyboardWidget.widget.collectiveCameraMotion.freezesBalancedWorldLayout", "ui.storyboard.fixedCardOverlay"]
  workspace_storage_sync_polling:
    roots: ["canvas/src/lib/markdown-workspace-runtime/useMarkdownWorkspaceExplorerState.tsx", "canvas/src/__tests__/workspaceStorageSyncPolling.test.tsx"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/workspaceStorageSyncPolling.test.tsx"]
  workspace_autosave_scheduling:
    roots: ["canvas/src/lib/markdown-workspace-runtime/markdownWorkspaceRuntime.stateSync.ts", "canvas/src/__tests__/workspaceAutosaveScheduling.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/workspaceAutosaveScheduling.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "markdownWorkspace.autosave", "markdown.workspace.sourceRevision.autosave", "settings.documentStorage"]
  webpage_request_resources:
    roots: ["canvas/src/lib/websites/webpageTextRequestCache.ts", "canvas/src/lib/websites/webpageSandboxDoc.ts", "canvas/src/lib/websites/webpagePreviewEmbeddedContent.ts", "canvas/src/__tests__/webpagePreviewEmbeddedContent.test.ts", "canvas/src/lib/websites/webpageHtmlPreviewBudget.ts", "canvas/src/__tests__/webpageHtmlPreviewBudget.test.ts", "canvas/src/__tests__/webpageIframeLoadStability.test.tsx", "canvas/src/__tests__/webpageIframeSrcdocLargeHtml.test.ts", "canvas/src/lib/websites/webpageIframeSrcdoc.ts", "canvas/src/features/markdown-workspace/main/useWebpageIframeSrcdoc.ts", "canvas/src/lib/websites/server/nativeWebsiteCrawler.ts", "canvas/src/__tests__/webpageArtifactResources.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/webpageArtifactResources.test.ts", "canvas/src/__tests__/webpageArtifactCancellation.test.ts", "canvas/src/__tests__/webpageHtmlPreviewBudget.test.ts", "canvas/src/__tests__/webpageIframeLoadStability.test.tsx", "canvas/src/__tests__/webpagePreviewEmbeddedContent.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "webpage.iframeSrcdoc.boundsLargeHtml"]
  markdown_scroll_resources:
    roots: ["canvas/src/lib/markdown-core/ui/markdownPreviewViewerMode.ts", "canvas/src/features/parsers/markdownLargeDocumentGraph.ts", "canvas/src/features/parsers/default.ts", "canvas/src/__tests__/markdownScrollResourceBudget.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/markdownScrollResourceBudget.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "markdown.preview.largeImport.scrollStability", "markdown.largeDense.summaryGraphBeforeFullParse", "markdown.frontmatterFlowGraph.flowDiagrams.largeMarkdownParserPath"]
  website_import_progress:
    roots: ["canvas/src/features/markdown-workspace/useWorkspaceFileActions/websiteImportAction.ts", "canvas/src/features/markdown-workspace/useWorkspaceFileActions/websiteImportNodeWriter.ts", "canvas/src/features/markdown-workspace/useWorkspaceFileActions/websiteImportExplorerProgress.ts", "canvas/src/features/workspace-fs/websiteImportRefreshGuard.ts", "canvas/src/features/workspace-fs/upsertWorkspaceTextDocument.ts", "canvas/src/features/workspace-fs/ensureFolderTreeIfMissing.ts", "canvas/src/features/workspace-fs/workspaceFsInitialization.ts", "canvas/src/__tests__/websiteImportProgress.test.ts", "canvas/src/__tests__/workspaceFsMutationInitialization.test.ts", "canvas/src/lib/websites/websitePathUtils.ts", "canvas/src/features/source-files/SourceFilesPersistenceBootstrap.tsx", "canvas/src/lib/markdown-workspace-runtime/useMarkdownWorkspaceOpenSourceFilesEvent.ts", "canvas/src/__tests__/websiteImportExplorerLifecycle.test.tsx", "canvas/src/__tests__/sourceFilesIngestStaleGuard.test.ts", "canvas/src/lib/websites/webpageIframeSrcdoc.ts", "canvas/src/__tests__/webpageArtifactCancellation.test.ts"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/websiteImportProgress.test.ts", "canvas/src/__tests__/workspaceFsMutationInitialization.test.ts", "canvas/src/__tests__/websiteImportExplorerLifecycle.test.tsx", "canvas/src/__tests__/webpageArtifactCancellation.test.ts"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "sourceFiles.bootstrap.resyncsOnlyOnActivePathChanges", "sourceFiles.bootstrap.resyncsOnWorkspaceFsSeedChanges", "workspace.refresh.manualActions.suppressFollowUpFsEvent"]
  website_import_canvas:
    roots: ["canvas/src/lib/websites/websiteCrawlCanvasMarkdown.ts", "canvas/src/__tests__/nativeWebsiteCrawler.test.ts"]
    commands:
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "websiteImport.native.canvasDownloads", "websiteImport.launch"]
  webpage_content:
    roots: ["canvas/src/lib/websites/server/websiteImportServer.ts", "canvas/src/lib/websites/webpageHtmlToMarkdownArtifact.ts", "canvas/src/lib/websites/webpageHtmlSnapshotMarkdown.ts", "canvas/src/lib/markdown/htmlToMarkdownUnified.ts", "canvas/src/lib/markdown/htmlContentRoot.ts", "canvas/src/__tests__/webpageHtmlToMarkdownArtifact.test.ts"]
    commands:
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "webpage.htmlToArtifact", "html.unifiedToMarkdown", "markdown.sourceFaithful"]
  webpage_toolbar:
    roots: ["canvas/src/features/markdown-workspace/MarkdownWorkspaceToolbar.tsx", "canvas/src/lib/markdown-workspace-runtime/useMarkdownWorkspaceDerivedViews.tsx", "canvas/src/__tests__/markdownWorkspaceTheme.test.ts", "canvas/src/__tests__/markdownWorkspaceToolbarWebpageViewControls.test.tsx"]
    commands:
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "markdown.workspace.toolbar.autoRoutesImageMode", "ui.markdown.workspace.toolbar.webpageViewControls", "markdown.workspace.toolbar.viewerAndHtmlRenderTogetherAfterSelection"]
  spatial_workspace:
    roots: ["canvas/src/features/three/spatialWorkspace", "canvas/src/features/three/SpatialWorkspaceReview.tsx", "canvas/src/features/three/XrSubjectTransformEditor.tsx", "canvas/src/features/workspace-table/workspaceSceneMetadataAuthoring.ts", "canvas/src/hooks/store/graph-data-slice/graphDataFrontmatterFlowSync.ts", "canvas/src/hooks/store/graph-data-slice/graphDataNodeActions.ts", "canvas/src/features/agent-ready/xrSceneWebMcpTools.ts", "canvas/src/features/agent-ready/agentic-graph-agent-ready-tool-contract.mjs", "canvas/src/__tests__/spatialWorkspace", "canvas/scripts/run_spatial_workspace_browser_smoke.mjs", "canvas/scripts/run_spatial_workspace_full_app_smoke.mjs", "canvas/scripts/lib/aviation-evidence-offline-proof.mjs", "canvas/scripts/lib/spatial-smoke-diagnostics.mjs", "canvas/src/features/strybldr/strybldrTimelineBottomPanelLayout.ts", "canvas/src/features/markdown-workspace/useWorkspaceFileActions/core.ts"]
    commands:
      - ["npm", "run", "spatial-workspace:test"]
      - ["npm", "run", "spatial-workspace:browser"]
      - ["npm", "run", "spatial-workspace:full-app"]
  block_editor:
    roots: ["canvas/src/features/block-editor/", "canvas/src/__tests__/blockEditor", "canvas/src/features/workspace-fs/", "canvas/src/lib/markdown-workspace-runtime/markdownWorkspaceRuntime.io.ts", "canvas/src/__tests__/workspaceFsPersistenceReload.test.ts", "canvas/scripts/run_block_editor_browser_smoke.mjs"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/blockEditorNative.test.tsx", "canvas/src/__tests__/blockEditorWorkspace.test.tsx"]
      - ["npm", "-C", "canvas", "run", "test:ci:unit", "--", "workspaceFs.indexedDb."]
      - ["node", "canvas/scripts/run_block_editor_browser_smoke.mjs", "--build"]
  xr_subject:
    roots: ["canvas/src/features/three/XrAuthoredSubjectGeometry.tsx", "canvas/src/features/three/XrSceneLibrarySubject.tsx", "canvas/src/features/three/XrSubject", "canvas/src/features/three/xrSubject", "canvas/src/features/three/xrMotionReferenceModel.ts", "canvas/src/features/three/xrMotionReferenceRuntime", "canvas/src/features/three/xrMotionReferenceSubjectPlacement.ts", "canvas/src/features/three/XrMotionReferenceRuntimeBridge.tsx", "canvas/src/__tests__/xrSubjectAuthoring.test.tsx", "canvas/src/tests/registry/postParserCases3Tail.ts"]
    commands:
      - ["npm", "-C", "canvas", "run", "test:ci:unit", "--", "xr.subject.draft.sourceAndSelectionFence", "xr.subject.editor.documentFenceAndPersistence"]
  evidence_analysis:
    roots: ["canvas/src/features/evidence-analysis/", "canvas/public/evidence-analysis/", "canvas/src/features/agent-ready/evidenceAnalysisAgentReadyContract.mjs", "canvas/src/features/agent-ready/evidenceAnalysisWebMcpTools.ts", "canvas/src/features/agent-ready/agentic-graph-agent-ready-tool-contract.mjs", "canvas/src/features/agent-ready/webMcpToolRegistry.ts", "canvas/src/features/agent-ready/webMcpToolExposure.mjs", "mcp/local-tool-contract.js", "mcp/server.js"]
    commands:
      - ["node", "--test", "canvas/src/features/evidence-analysis/tests/evidence-core.test.mjs", "canvas/src/features/evidence-analysis/tests/evidence-readsb.test.mjs", "canvas/src/features/evidence-analysis/tests/volume-project.test.mjs", "canvas/src/features/evidence-analysis/tests/arrival-analysis.test.mjs", "canvas/src/features/evidence-analysis/tests/route-benchmark.test.mjs", "canvas/src/features/evidence-analysis/tests/notice-triage.test.mjs", "canvas/src/features/evidence-analysis/tests/evidenceTools.test.mjs"]
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/features/evidence-analysis/ui/EvidenceUi.test.tsx", "canvas/src/features/evidence-analysis/ui/evidenceInput.test.ts"]
      - ["npm", "-C", "canvas", "run", "test:ci:unit", "--", "agentReady.webMcpRuntime.scope.budgets", "agentReady.webMcpRuntime.scope.workspace"]
  python_learning:
    roots: ["canvas/src/features/python-learning/", "canvas/src/__tests__/pythonLearning", "canvas/scripts/run_python_learning_", "canvas/src/features/testing/PythonLearningSmokePage.tsx", "canvas/vitePythonLearningOffline.mjs", "canvas/viteServiceWorkerRevisionAuthority.mjs", "canvas/vitePwaRuntimeCachePolicy.ts", "canvas/src/features/agent-ready/agentic-graph-agent-ready-tool-contract.mjs", "canvas/src/features/agent-ready/webMcpToolRegistry.ts", "canvas/src/features/agent-ready/webMcpToolExposure.mjs"]
    commands:
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "canvas/src/__tests__/pythonLearning.test.ts", "canvas/src/__tests__/pythonLearningLifecycle.test.ts", "canvas/src/__tests__/pythonLearningOffline.test.ts"]
      - ["npm", "-C", "canvas", "run", "test:ci:unit", "--", "agentReady.webMcpRuntime.scope.budgets", "agentReady.webMcpRuntime.scope.workspace"]
      - ["node", "canvas/scripts/run_python_learning_browser_smoke.mjs"]
      - ["node", "canvas/scripts/run_python_learning_offline_smoke.mjs", "--build"]
  design_review:
    roots: ["grph-shared/src/ui/kgToken", "canvas/src/lib/ui/tokens-ssot.ts", "canvas/src/lib/markdown.ts", "canvas/src/cli/gen-kg-tokens-css.ts", "canvas/src/features/design/", "canvas/src/features/design-system/", "canvas/src/features/agent-ready/localCanvasTopologyInspection.ts", "canvas/src/__tests__/designTokenSummary.test.ts", "canvas/src/__tests__/kgTokenSsot.test.ts", "canvas/scripts/verify_design_browser_smoke.mjs"]
    commands:
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "design.editor", "design.layers", "ui.tokens.ssot", "ui.designTokens", "ui.designSystem", "canvasView", "markdown.frontmatterParse", "markdown.frontmatter.parsesCanvasWorkspacePreset", "markdown.frontmatter.cachesPresetByFrontmatterBlock"]
      - ["node", "canvas/scripts/verify_design_browser_smoke.mjs"]
  node_impact_inspector:
    roots: ["canvas/src/features/graph-inspector/", "canvas/src/__tests__/nodeImpactInspector.test.tsx", "canvas/src/features/panels/views/OrchestratorSettingsSection.tsx", "canvas/src/features/agent-graph/agentGraphVisualEvidence.ts", "mcp/agent-graph/neighborhood.mjs", "mcp/agent-graph/query-core.mjs"]
    commands:
      - ["npm", "run", "agent-graph:check"]
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--import", "./canvas/src/tests/lib/registerCssLoader.ts", "--test", "canvas/src/__tests__/nodeImpactInspector.test.tsx"]
  agent_mission_control:
    roots: ["canvas/scripts/lib/mission-authored-state-readiness.mjs", "canvas/scripts/lib/mission-authored-state-readiness.test.mjs", "canvas/src/components/DashboardCanvas", "canvas/scripts/lib/mission-phase-observation.mjs", "canvas/scripts/lib/panel-close-helpers.mjs", "scripts/__tests__/agent-mission-stages.test.mjs", "canvas/src/features/agentic-os/LiveCanvasHeroPromptPresetPicker.tsx", "canvas/src/features/agent-ready/agentWorkflowImport.ts", "canvas/src/features/agent-ready/agentRunImport.ts", "canvas/src/features/agent-ready/AgentRunSpanViews.tsx", "canvas/src/__tests__/agentWorkflowImport.test.ts", "canvas/viteWorkflowArchiveBridge.mjs", "scripts/__tests__/workflow-archive-bridge.test.mjs", "canvas/src/features/agent-ready/durableRunStream.ts", "canvas/src/components/toolbar/Canvas2dRendererSelect.tsx", "canvas/src/components/toolbar/canvasViewTypes.ts", "canvas/src/lib/canvas/canvasViewInvocationContract.mjs", "canvas/src/features/markdown/ui/useMarkdownPreviewTokens.ts", "canvas/src/features/markdown-workspace/main/presentation/MarkdownWorkspacePresentationSurface.tsx", "canvas/src/features/markdown-workspace/main/types.ts", "canvas/src/features/markdown-workspace/main/MarkdownWorkspaceMain.tsx", "canvas/src/features/markdown-workspace/main/useWorkspaceExportBridge.ts", "canvas/src/features/agent-ready/agentRunInspectionStore.ts", "canvas/src/features/agent-ready/agentRunWorkspaceDocument.ts", "canvas/src/features/agent-ready/agentMissionSourceFiles.tsx", "canvas/src/components/CanvasViewContainer.tsx", "canvas/src/lib/canvas/canvasContainerSizing.ts", "canvas/scripts/lib/verify-canvas-container-sizing.mjs", "canvas/scripts/lib/verify-dashboard-widgets.mjs", "canvas/src/components/EmbeddedEditorShell.tsx", "canvas/src/components/CanvasViewport.tsx", "canvas/src/features/panels/MainPanel.tsx", "canvas/src/features/agent-ready/AgenticOsMissionControl.tsx", "canvas/src/features/agent-ready/missionControlProjection.ts", "canvas/src/features/agent-ready/durableRunTransport.ts", "canvas/src/components/FlowCanvas.tsx", "canvas/src/components/FlowCanvas/FlowCanvasInspection.tsx", "canvas/src/components/FlowCanvas/shared.ts", "canvas/src/features/panels/views/DashboardView.tsx", "canvas/src/features/graph-data-table/ui/GraphDataTableDomTableView.tsx", "canvas/viteDurableRunBridge.mjs", "canvas/src/__tests__/missionControlProjection.test.ts", "canvas/src/__tests__/durableRunWebMcp.test.ts", "canvas/scripts/run_agent_mission_browser_smoke.mjs", "canvas/scripts/verify_agent_mission_browser_smoke.mjs", "package.json", "package-lock.json"]
    commands:
      - ["npm", "run", "agent-mission:check"]
      - ["node", "--test", "canvas/scripts/lib/mission-authored-state-readiness.test.mjs"]
  pages_catalog_publication:
    roots: ["scripts/pages-mirror-agent-ready.mjs", "scripts/pages-mirror-sync.mjs", "scripts/__tests__/sync-pages-stale-asset-cleanup.test.mjs"]
    commands:
      - ["npm", "--prefix", "grph-shared", "run", "build"]
      - ["node", "--test", "scripts/__tests__/sync-pages-stale-asset-cleanup.test.mjs"]
  native_docs_dev_loader:
    roots: ["canvas/viteWorkspaceMirrorReadRoots.ts", "scripts/__tests__/vite-native-docs-mirror.test.mjs"]
    commands:
      - ["node", "--test", "scripts/__tests__/vite-native-docs-mirror.test.mjs"]
      - ["npm", "run", "check"]
  local_runtime_review:
    roots: ["scripts/local-runtime", "scripts/local-review-contract.mjs", "scripts/worktree-policy.mjs", "scripts/production-release-authorization.mjs", "scripts/__tests__/local-runtime.test.mjs", "scripts/__tests__/local-review-contract.test.mjs"]
    commands:
      - ["npm", "run", "test:local-review"]
  native_runtime_docs:
    roots: ["mcp/agentic-os-doc-sources.mjs", "mcp/agentic-canvas-os-docs-", "schemas/production-runtime-readiness.v2.schema.json", "scripts/runtime-docs-sources.mjs", "scripts/seed-storage-docs-to-cloudflare.mjs", "scripts/production-browser-preflight.mjs", "scripts/production-runtime-readiness.mjs", "scripts/promote-agentic-canvas-os-revision.mjs"]
    commands:
      - ["node", "--test", "mcp/__tests__/agentic-os-doc-sources.test.mjs", "scripts/__tests__/production-runtime-readiness.test.mjs", "scripts/__tests__/production-release-contract.test.mjs", "scripts/__tests__/workspace-seed-authority.test.mjs", "scripts/__tests__/promote-agentic-canvas-os-revision.test.mjs"]
  protected_ci_evidence:
    roots: [".agentic-os-ci-evidence.json", ".agentic-os-delivery-dispositions.json", ".github/actions/protected-ci-evidence/", "scripts/ci-evidence-inputs.mjs", "scripts/__tests__/ci-evidence-inputs.test.mjs", "scripts/check-delivery-disposition-evidence.mjs", "scripts/__tests__/delivery-disposition-evidence.test.mjs", "docs/reports/production-delivery-evidence-", "docs/reports/agentic-graph-delivery-evidence-", "docs/reports/miaoxyz-production-delivery-evidence-"]
    commands: [["node", "--test", "scripts/__tests__/ci-evidence-inputs.test.mjs", "scripts/__tests__/delivery-disposition-evidence.test.mjs"]]
  production_scope_transition:
    roots: ["scripts/verify-production-service-worker-upgrade.mjs", "scripts/production-service-worker-profile.mjs", "scripts/production-pages-routing.mjs", "scripts/__tests__/production-service-worker-profile.test.mjs", "scripts/__tests__/production-scope-redirects.test.mjs"]
    commands:
      - ["node", "--test", "scripts/__tests__/production-service-worker-profile.test.mjs", "scripts/__tests__/production-scope-redirects.test.mjs"]
  production_rollback_baseline:
    roots: ["scripts/production-rollback-baseline.mjs", "scripts/lib/production-rollback-baseline.mjs", "scripts/lib/production-terminal-persistence.mjs", "scripts/__tests__/production-rollback-baseline.test.mjs", "scripts/__tests__/production-terminal-persistence.test.mjs"]
    commands:
      - ["npm", "run", "smoke:prepare"]
      - ["node", "--test", "scripts/__tests__/production-rollback-baseline.test.mjs", "scripts/__tests__/production-terminal-persistence.test.mjs"]
  production_terminal_authorization:
    roots: ["scripts/production-terminal-authorization.mjs", "scripts/production-canonical-release-state.mjs", "scripts/__tests__/production-terminal-authorization.test.mjs"]
    commands:
      - ["node", "--test", "scripts/__tests__/production-terminal-authorization.test.mjs", "scripts/__tests__/production-release-authorization.test.mjs"]
  gamexr_production:
    roots: ["scripts/production-gamexr.mjs", "scripts/__tests__/production-gamexr.test.mjs", "config/production-gamexr.json", ".github/workflows/release.yml"]
    commands:
      - ["npm", "run", "smoke:prepare"]
      - ["node", "--test", "scripts/__tests__/production-gamexr.test.mjs"]
  core_runtime_release:
    roots: ["scripts/production-mirror-maintenance-proof.mjs", "scripts/__tests__/production-mirror-maintenance-proof.test.mjs", "scripts/production-mirror-artifact.mjs", "scripts/production-mirror-artifact-entries.mjs", "config/production-release-profile.json", "scripts/runtime-release-profile.mjs", "scripts/runtime-release-migrations.mjs", "scripts/__tests__/runtime-release-migrations.test.mjs", "scripts/core-runtime-release-", "scripts/travel-mesh-release.mjs", "scripts/travel-mesh-release-plan.mjs", "scripts/travel-mesh-release-bindings.mjs", "scripts/__tests__/core-runtime-release.test.mjs", "scripts/pages-production-deployment.mjs", "scripts/run-pages-dev-promotion.mjs", "scripts/verify-data-views-dev.mjs", "scripts/__tests__/pages-production-deployment.test.mjs", "cloudflare/workers/agentic-graph-storage/storageCoreReadiness", "cloudflare/workers/agentic-graph-storage/storageBrowserSession", "cloudflare/workers/agentic-graph-storage/storageSessionExchange", "canvas/src/lib/storage/agentic-graph-storage-worker-env-contract.ts", "cloudflare/workers/agentic-graph-storage/index.ts", ".github/workflows/release.yml"]
    commands:
      - ["npm", "run", "smoke:prepare"]
      - ["node", "--test", "scripts/__tests__/production-mirror-maintenance-proof.test.mjs", "scripts/__tests__/core-runtime-release.test.mjs", "scripts/__tests__/core-runtime-release-domain.test.mjs", "scripts/__tests__/production-mirror-artifact.test.mjs", "scripts/__tests__/runtime-release-migrations.test.mjs", "scripts/__tests__/pages-production-deployment.test.mjs"]
      - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--test", "cloudflare/workers/agentic-graph-storage/storageCoreReadiness.test.ts", "cloudflare/workers/agentic-graph-storage/storageBrowserSession.test.ts", "cloudflare/workers/agentic-graph-storage/storageSessionExchange.test.ts"]
  dependencies:
    roots: ["package.json", "package-lock.json", "canvas/package.json", "canvas/package-lock.json", "contracts/package.json", "grph-shared/package.json", "gympgrph/package.json", "mcp/package.json", "web/package.json"]
    commands: [["npm", "run", "check"], ["npm", "run", "runtime:check"], ["node", "scripts/check-design-system-ktv.mjs"]]
  canvas:
    roots: ["canvas/src/", "canvas/scripts/", "grph-shared/src/", "gympgrph/src/", "scripts/check-design-system-ktv.mjs"]
    commands: [["npm", "run", "check"], ["node", "scripts/check-design-system-ktv.mjs"]]
  shared_cards: {roots: ["scripts/check-design-system-ktv.mjs", "canvas/src/components/StoryboardWidget", "canvas/src/components/RichMediaPanel", "canvas/src/components/useRichMediaPanel", "canvas/src/components/DashboardCanvas/DashboardWidgetPalette.tsx", "canvas/src/features/agent-ready/probeTree", "canvas/src/features/toolbar/WidgetPalette", "canvas/src/features/toolbar/widgetPalette", "canvas/src/lib/cards/", "canvas/src/lib/render/mediaPanel", "canvas/src/lib/render/richMediaPanel", "canvas/src/lib/storyboardWidget/"], commands: [["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "floatingPropsPanel.widgetPalette", "graph.groupPanel.firstClassSurfaceAndInvocation", "ui.flowCanvas.richMediaPanel", "canvas.probeTree", "canvas.storyboardWidget.probeTree"]]}
  video_agent_contract: {roots: ["canvas/src/components/timeline/", "canvas/src/features/gitgraph/", "canvas/src/lib/render/richMediaPanelSrcDoc.ts", "canvas/src/lib/render/richMediaTimelineSync.ts", "canvas/src/features/strybldr/", "canvas/src/lib/routing/queryParams.ts", "canvas/src/features/workspace-fs/workspaceFs.ts", "canvas/src/lib/video-download/", "canvas/vite.config.ts", "canvas/src/features/video-agent/", "canvas/src/features/chat/", "canvas/src/features/canvas/utils.ts", "canvas/src/features/toolbar/", "canvas/src/features/parsers/canvasFrontmatterPreset.ts", "canvas/src/hooks/store/uiSliceInitialState.ts", "canvas/src/lib/toolbar/", "canvas/src/components/Toolbar.tsx", "canvas/src/components/StoryboardWidgetCanvas/", "canvas/src/components/StoryboardCanvas.tsx", "canvas/src/components/StoryboardWidget/", "canvas/src/components/RichMediaPanelDirectMediaSurface.tsx", "canvas/src/features/markdown-explorer/workspaceActionBridge.ts", "canvas/src/lib/config.env.ts", "canvas/src/lib/url.ts", "canvas/src/features/settings/registry-ui.workspace.ts", "canvas/src/lib/workspace/workspaceStoreSyncSettings.ts", "cloudflare/pages/video-download.mjs", "canvas/src/__tests__/videoAgentTimelineScale.test.ts", "canvas/src/__tests__/videoAgentPipeline.test.ts", "canvas/src/__tests__/videoDownloadImportUrl.test.ts", "canvas/src/__tests__/strybldrWorkspaceParserFallback.test.ts"], commands: [["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "videoAgent", "toolbar.importUrl.videoDownload", "strybldr.runAll.videoSourceWritesVideoAgentAnalysisPacket"], ["node", "--test", "mcp/__tests__/video-agent-workflow.test.mjs", "mcp/__tests__/video-agent-runtime.test.mjs", "mcp/__pbt__/video-agent.pbt.test.mjs"]]}
  ci_coverage_meta: {roots: ["docs/collaboration-runtime-contract.md", "canvas/src/tests/registry/", "canvas/src/__tests__/ciCoverageMetaContract.test.ts", "canvas/src/__tests__/agenticVideoCanvasDemoRuntimeReady.test.ts", "canvas/src/__tests__/chatHistoryWorkspaceOutput.test.ts", "canvas/src/__tests__/richMediaPanelSrcDocAudioBridge.test.ts", "canvas/src/__tests__/strybldrWorkspaceParserFallback.test.ts", "canvas/src/__tests__/videoAgentFrameAnalysisProjection.test.ts", "canvas/src/__tests__/videoAgentFrameTablePanel.test.ts", "canvas/src/__tests__/videoAgentGeneratedOutputE2E.test.ts", "canvas/src/__tests__/videoAgentMediaProjection.test.ts", "canvas/src/__tests__/videoAgentPipeline.test.ts", "canvas/src/__tests__/videoAgentTimelineScale.test.ts", "canvas/src/__tests__/videoAgentTranscriptUnavailableImport.test.ts", "canvas/src/__tests__/videoAgentValidationConfig.test.ts", "canvas/src/__tests__/videoAgentValidationInput.test.ts", "canvas/src/__tests__/videoDownloadImportUrl.test.ts"], commands: [["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "ci.coverage.sourceContractScopeBinding"]]}
  storage_parent_child_browser:
    roots: ["package.json", "package-lock.json", "canvas/package.json", "canvas/package-lock.json", "canvas/src/lib/storage/", "canvas/src/features/source-files/sourceFilesInboundStorageApply", "canvas/scripts/run_storage_auth_browser_smoke.mjs", "canvas/scripts/verify_storage_auth_browser_smoke.mjs", "cloudflare/workers/agentic-graph-storage/storageOAuth", "cloudflare/workers/agentic-graph-storage/storageBrowserSession", "canvas/src/features/panels/views/preview-panel/ui/PreviewOverlay.tsx", "canvas/scripts/run_storage_parent_child_browser_smoke.mjs", "canvas/scripts/verify_storage_parent_child_browser_smoke.mjs", "canvas/scripts/lib/run-local-vite-browser-smoke.mjs", "canvas/scripts/lib/local-chromium-executable.mjs", "docs/documents/agentic-graph-storage-sync-document.companion.md"]
    commands:
      - ["npm", "--prefix", "canvas", "run", "test:storage-parent-child-browser-smoke"]
      - ["node", "canvas/scripts/run_storage_auth_browser_smoke.mjs"]
  rich_media_preview_timing:
    roots: ["canvas/schemas/rich-media-catalog-preview-timing.v1.schema.json", "canvas/scripts/lib/rich-media-catalog-preview-timing-schema.mjs", "canvas/scripts/validate_rich_media_catalog_preview_timing.mjs", "canvas/scripts/__tests__/rich-media-catalog-preview-timing-schema.test.mjs", "canvas/scripts/run_rich_media_browser_smoke.mjs", "canvas/scripts/verify_rich_media_browser_smoke.py", "canvas/src/features/testing/RichMediaBrowserSmokePage.tsx", "canvas/src/features/testing/richMediaBrowserSmokeFixtures.json", "canvas/src/__tests__/richMediaBrowserSmokeContract.test.ts"]
    commands:
      - ["npm", "--prefix", "canvas", "run", "test:smoke:rich-media:timing-schema"]
      - ["npm", "--prefix", "canvas", "run", "test:ci:unit", "--", "richMedia.browserSmokeContract"]
  xr_v2_video_editor:
    roots: ["canvas/src/features/xr-v2/", "canvas/src/components/timeline/", "canvas/src/features/gitgraph/", "canvas/src/features/testing/XrV2RuntimeSmokePage.tsx", "canvas/src/features/testing/xrV2BrowserObservationSupport.ts", "canvas/scripts/run_xr_v2_browser_smoke.mjs", "canvas/scripts/verify_xr_v2_browser_smoke.mjs", "scripts/xr-v2/", "scripts/video-editor/", "scripts/run-xr-v2-source-smoke.mjs", "scripts/run-video-editor-source-smoke.mjs", "scripts/__tests__/xr-v2-source-smoke.test.mjs", "scripts/__tests__/video-editor-source-smoke.test.mjs", "docs/documents/agentic-graph-ar-vr-xr-prd-tad-adr-mvp-gtm.md", "docs/documents/agentic-graph-xr-v2-runtime-readiness.md", "docs/documents/agentic-graph-2d-renderer-enhancement-design.md", "docs/TESTING.md", "docs/runtime-api.md"]
    commands: [["npm", "run", "xr-v2:review-ready"]]
  xr_mp4_export:
    roots: ["canvas/src/features/three/", "canvas/src/lib/three/", "canvas/src/features/xr-v2/", "canvas/src/features/markdown-workspace/main/exports/", "canvas/scripts/run_xr_scene_mp4_browser_smoke.mjs", "docs/workspace-seeds/agentic-graph-ar-vr-xr-runtime-readiness-demo.md"]
    commands:
      - ["node", "canvas/scripts/run_xr_scene_mp4_browser_smoke.mjs"]
  surface_policy:
    roots: ["config/surface-registry.json", "config/license-registry.json", "schemas/surface-registry.v1.schema.json", "scripts/surface/", "data/surface/", "docs/discoverability-ip-protection-runtime.md"]
    commands:
      - ["npm", "run", "surface:verify"]
  runtime:
    roots: ["cloudflare/workers/", "contracts/", "ecs/", "mcp/", "web/"]
    commands:
      - ["npm", "run", "runtime:check"]
  travel_commerce:
    roots: ["src/archive/", "src/bundle/", "src/cache/", "src/gate/", "src/ledger/", "src/registry/", "src/runtime/", "src/travel-commerce/", "src/ui/", "cloudflare/d1/migrations/0012_travel_agency.sql", "cloudflare/d1/migrations/0017_marketplace_authoring_fence.sql", "cloudflare/workers/agentic-graph-agentic-travel-commerce/", "cloudflare/workers/agentic-graph-marketplace/", "cloudflare/workers/agentic-graph-mcp/", "cloudflare/workers/agentic-graph-payment/", "cloudflare/workers/agentic-graph-storage/", "cloudflare/workers/agentic-graph-travel-commerce/", "cloudflare/workers/agentic-graph-travel-discovery/", "cloudflare/workers/agentic-graph-travel-experience-discovery/", "cloudflare/workers/agentic-graph-travel-ollama-overflow/", "cloudflare/workers/agentic-graph-travel-operator-gateway/", "cloudflare/workers/agentic-graph-travel-settlement-executor/", "tests/travel-commerce/", "scripts/travel-commerce/", "scripts/travel-mesh-bootstrap-authorization.mjs", "scripts/travel-mesh-bootstrap.mjs", "scripts/travel-mesh-release-inventory.mjs", "scripts/travel-mesh-release.mjs", "scripts/travel-mesh-release-plan.mjs", "scripts/travel-mesh-release-probes.mjs", "scripts/__tests__/travel-mesh-release-provider-proof.test.mjs", "scripts/__tests__/travel-mesh-release.test.mjs", "canvas/src/features/testing/TravelCommerceDemoPage.tsx", "canvas/src/features/panels/views/travelAgencyPaymentApiDocs.ts", "canvas/public/travel-commerce-demo-offline.html", "canvas/public/travel-commerce-demo-sw.js", "docs/documents/agentic-graph-agentic-travel-agencies-prd-tad-adr-mvp-gtm.md"]
    commands:
      - ["npm", "run", "check:agentic-travel-commerce-platform"]
  xrpl_paid_resource:
    roots: ["package.json", "package-lock.json", "grph-shared/package.json", "grph-shared/src/payments/agenticCommercePaidResourceSsot.ts", "grph-shared/src/payments/xrplClassicAddress.ts", "cloudflare/d1/migrations/0018_agentic_commerce_paid_resources.sql", "cloudflare/pages/agentic-graph-agent-ready", "cloudflare/workers/shared/d1.ts", "cloudflare/workers/agentic-graph-payment/agenticCommercePaidResource", "cloudflare/workers/agentic-graph-payment/agenticCommerceX402Xrpl.ts", "cloudflare/workers/agentic-graph-payment/index.ts", "cloudflare/workers/agentic-graph-payment/travelAgency/boundedJson.ts", "cloudflare/workers/agentic-graph-payment/wrangler.toml", "cloudflare/workers/agentic-graph-payment/tsconfig.xrpl-x402.json", "cloudflare/workers/agentic-graph-payment/vitest.net-settlement.config.mts", "cloudflare/workers/agentic-graph-payment/vitest.strytree-ledger.config.mts", "cloudflare/workers/agentic-graph-payment/__tests__/agentic-commerce-x402-xrpl-", "cloudflare/workers/agentic-graph-payment/__tests__/agenticCommerceXrplRouteTestSupport.ts", "cloudflare/workers/agentic-graph-travel-discovery/", "scripts/configure-xrpl-x402-paid-resource.mjs", "scripts/check-xrpl-x402-paid-resource.mjs", "scripts/check-xrpl-x402-pages-candidate.mjs", "scripts/smoke-xrpl-x402-paid-resource.mjs", "scripts/stripe-payment-script-runtime.mjs", "scripts/pages-mirror-agent-ready.mjs", "scripts/__tests__/xrpl-x402-paid-resource-", "docs/documents/agentic-graph-xrpl-x402-paid-resource-prd-tad-adr-mvp-gtm.md"]
    commands: [["npm", "run", "payment:x402:xrpl:source-check"]]
  release_tests: {roots: ["docs/collaboration-runtime-contract.md", "package.json", "package-lock.json", "canvas/package.json", "canvas/tsconfig.json", ".github/workflows/", ".github/actions/", "scripts/__tests__/core-runtime-release", "scripts/__tests__/miaoxyz-", "scripts/__tests__/pages-rule-limits", "scripts/__tests__/production-", "scripts/__tests__/release-test-coverage", "scripts/__tests__/travel-mesh-release", "scripts/agent-ready-commerce-checks", "scripts/cloudflare-public-html", "scripts/collaboration-contract.mjs", "scripts/core-runtime-release-", "scripts/legacy-mirror-inventory", "scripts/lib/pages-rule-limits", "scripts/lib/production-", "scripts/lib/seed-storage-documents-d1", "scripts/miaoxyz-", "scripts/mirror-namespace-contract", "scripts/native-release-", "scripts/observe-production-", "scripts/pages-mirror-headers", "scripts/production-", "scripts/publish-production-mirror.sh", "scripts/runtime-docs-sources", "scripts/runtime-release-", "scripts/travel-mesh-", "scripts/verify-production-", "scripts/workspace-seed-", "scripts/xr-v2/", "canvas/src/__tests__/helpers/", "canvas/src/components/DashboardCanvas/dashboardWidgetToolContract", "canvas/src/features/agent-ready/", "canvas/src/features/canvas/canvasDocShareToken", "canvas/src/features/canvas/liveCanvasHeroSourceSelectionContract", "canvas/src/features/evidence-analysis/tools/", "canvas/src/features/game-city-sim/citySimMcpContract", "canvas/src/features/game-flight-sim/flightSimMcpContract", "canvas/src/features/game-fps/gameModeMcpContract", "canvas/src/features/group-panel/groupPanelContract", "canvas/src/features/immersive-media/immersiveMediaMcpContract", "canvas/src/features/markdown-workspace/MarkdownFileTree", "canvas/src/features/python-learning/learningToolContract", "canvas/src/features/rich-media/richMediaTextMarkdownContract", "canvas/src/features/strybldr/cameraMcpContract", "canvas/src/features/three/motionControlMcpContract", "canvas/src/features/three/xrAnimationMcpContract", "canvas/src/features/three/xrSceneMcpContract", "canvas/src/features/xr-v2/semanticTwinTemplates", "canvas/src/lib/canvas/canvasInteractionInvocationContract", "canvas/src/lib/canvas/canvasViewInvocationContract", "canvas/src/lib/graph/keyTypeValue", "canvas/src/lib/storage/", "canvas/src/lib/toolbar/", "canvas/src/lib/ui/SemanticSelect", "canvas/src/lib/ui/theme-tokens", "cloudflare/d1/migrations/", "cloudflare/pages/", "cloudflare/shared/", "cloudflare/workers/agentic-graph-travel-operator-gateway/access-jwt", "cloudflare/workers/commerce-provider-runtime-contract", "cloudflare/workers/miaoxyz/", "cloudflare/workers/shared/", "cloudflare/workers/agentic-graph-storage/blob", "cloudflare/workers/agentic-graph-storage/canvas", "cloudflare/workers/agentic-graph-storage/chat", "cloudflare/workers/agentic-graph-storage/collaborationBridge", "cloudflare/workers/agentic-graph-storage/contract", "cloudflare/workers/agentic-graph-storage/crawler", "cloudflare/workers/agentic-graph-storage/d1BlobStore", "cloudflare/workers/agentic-graph-storage/db", "cloudflare/workers/agentic-graph-storage/devicePrincipal", "cloudflare/workers/agentic-graph-storage/index", "cloudflare/workers/agentic-graph-storage/knowledge-source/", "cloudflare/workers/agentic-graph-storage/media", "cloudflare/workers/agentic-graph-storage/mutationProcessor", "cloudflare/workers/agentic-graph-storage/sharedCanvasNode/", "cloudflare/workers/agentic-graph-storage/storage", "cloudflare/workers/agentic-graph-storage/travelAgencySide", "contracts/agentic-os-package-pin", "contracts/semantic-key", "grph-shared/src/collaboration/", "grph-shared/src/hash/", "grph-shared/src/ui/", "mcp/agentic-", "mcp/bounded-file-reader", "src/runtime/bounded-json"], commands: [["npm", "run", "smoke:prepare"], ["node", "--test", "scripts/__tests__/release-test-coverage.test.mjs", "scripts/__tests__/core-runtime-release.test.mjs", "scripts/__tests__/travel-mesh-release.test.mjs", "scripts/__tests__/travel-mesh-release-provider-proof.test.mjs", "scripts/__tests__/production-browser-preflight.test.mjs", "scripts/__tests__/production-release-schema-reconciliation.test.mjs", "scripts/__tests__/miaoxyz-hosted-dev-release.test.mjs", "scripts/__tests__/miaoxyz-hosted-dev-release-args.test.mjs", "scripts/__tests__/production-browser-history-rollback.test.mjs", "scripts/__tests__/production-forward-heal-baseline.test.mjs", "scripts/__tests__/production-gateway.test.mjs", "scripts/__tests__/production-release-csp-contract.test.mjs", "scripts/__tests__/production-release-dependency-install.test.mjs", "scripts/__tests__/production-release-recovery.test.mjs", "scripts/__tests__/production-service-worker-registration-proof.test.mjs", "scripts/__tests__/pages-rule-limits.test.mjs"]]}
  presentation_export: {roots: ["docs/collaboration-runtime-contract.md", "grph-shared/src/presentation/", "grph-shared/src/document/", "grph-shared/src/office/", "grph-shared/src/markdown/", "grph-shared/src/rich-media/mediaKind", "grph-shared/src/ui/design-runtime-profile", "grph-shared/src/ui/fontStacks", "grph-shared/src/url", "canvas/src/styles/shared-ui-profile", "grph-shared/__tests__/presentation-", "grph-shared/__tests__/document-", "grph-shared/__tests__/markdown-office-", "grph-shared/__tests__/fixtures/presentation", "mcp/export-", "mcp/local-tool-contract.js", "mcp/server.js", "mcp/__tests__/export-", "scripts/export-", "scripts/fleet.js", "scripts/verify-export-live.mjs", "scripts/__tests__/export-", "scripts/__tests__/presentation-test-coverage"], commands: [["npm", "--prefix", "grph-shared", "run", "build"], ["node", "--test", "grph-shared/__tests__/document-changes.test.mjs", "grph-shared/__tests__/document-editing.test.mjs", "grph-shared/__tests__/document-markdown.test.mjs", "grph-shared/__tests__/document-owner.test.mjs", "grph-shared/__tests__/markdown-office-artifacts.test.mjs", "grph-shared/__tests__/markdown-office-workbook.test.mjs", "grph-shared/__tests__/presentation-chart.test.mjs", "grph-shared/__tests__/presentation-comments.test.mjs", "grph-shared/__tests__/presentation-deck.test.mjs", "grph-shared/__tests__/presentation-edit.test.mjs", "grph-shared/__tests__/presentation-owner.test.mjs", "grph-shared/__tests__/presentation-read.test.mjs", "grph-shared/__tests__/presentation-media.test.mjs", "grph-shared/__tests__/presentation-motion.test.mjs", "grph-shared/__tests__/presentation-package.test.mjs", "grph-shared/__tests__/presentation-source.test.mjs", "grph-shared/__tests__/presentation-template.test.mjs", "mcp/__tests__/export-deck.test.mjs", "mcp/__tests__/export-google-adapter.test.mjs", "mcp/__tests__/export-ledger.test.mjs", "mcp/__tests__/export-microsoft-adapter.test.mjs", "mcp/__tests__/export-provider-auth.test.mjs", "mcp/__tests__/export-publish-core.test.mjs", "mcp/__tests__/export-publish-runtime.test.mjs", "mcp/__tests__/export-publish-stdio-e2e.test.mjs", "scripts/__tests__/export-cli.test.mjs", "scripts/__tests__/export-deck.test.mjs", "scripts/__tests__/export-document.test.mjs", "scripts/__tests__/presentation-test-coverage.test.mjs"]]}
  documentation:
    roots: ["docs/", "CodeWiki.md", "README.md", "goal.md"]
    commands: []
  collaboration:
    roots: [".github/", ".githooks/", "AGENTS.md", "docs/branch-protection.md", "docs/collaboration-runtime-contract.md", "docs/conflict-resolution.md", "schemas/collaboration-runtime-report.v1.schema.json", "schemas/collaboration-runtime-validation.v1.schema.json", "schemas/immutable-release-manifest.v1.schema.json", "scripts/collaboration-contract.mjs", "scripts/collaboration-runtime-report.mjs", "scripts/immutable-release-manifest.mjs", "scripts/create-immutable-release-manifest.mjs", "scripts/validate-immutable-release-manifest.mjs", "scripts/publish-immutable.mjs", "scripts/install-production-release-dependencies.sh", "scripts/production-release-authorization.mjs", "scripts/travel-mesh-bootstrap-authorization.mjs", "scripts/travel-mesh-bootstrap.mjs", "scripts/travel-mesh-release-inventory.mjs", "scripts/travel-mesh-release.mjs", "scripts/travel-mesh-release-plan.mjs", "scripts/travel-mesh-release-probes.mjs", "scripts/run-pre-push-gate.mjs", "scripts/print-collaboration-runtime-report-example.mjs", "scripts/print-collaboration-runtime-report-schema.mjs", "scripts/print-collaboration-runtime-validation-schema.mjs", "scripts/validate-collaboration-runtime-report.mjs", "scripts/validate-collaboration-runtime-validation.mjs", "scripts/runtime-readiness-contract.mjs", "scripts/runtime-docs-workflow-policy.mjs", "scripts/resolve-runtime-docs-dependency.mjs", "scripts/worktree-policy.mjs", "scripts/check-worktree-policy.mjs", "scripts/dev-source-consistency.mjs", "scripts/check-dev-source-consistency.mjs", "scripts/check-collaboration-runtime.mjs", "scripts/check-pre-push-refs.mjs", "scripts/run-affected-ci.mjs", ".agentic-os-validation.json", "scripts/__tests__/repository-validation.test.mjs", "scripts/__tests__/collaboration-contract.test.mjs", "scripts/__tests__/collaboration-runtime-report.test.mjs", "scripts/__tests__/dev-source-consistency.test.mjs", "scripts/__tests__/immutable-release-manifest.test.mjs", "scripts/__tests__/production-release-authorization.test.mjs", "scripts/__tests__/production-release-contract.test.mjs", "scripts/__tests__/runtime-readiness-contract.test.mjs", "scripts/__tests__/travel-mesh-release-provider-proof.test.mjs", "scripts/__tests__/travel-mesh-release.test.mjs", "scripts/__tests__/worktree-policy.test.mjs"]
    commands:
      - ["npm", "run", "test:collaboration-contract"]
      - ["node", "--test", "scripts/__tests__/integration-build-memory-policy.test.mjs", "scripts/__tests__/integration-main-recheck.test.mjs"]
ci_exact_path_scopes:
  canvas:
    scope_local: true
    entries:
      - path: "canvas/src/__tests__/launchCopilot.test.ts"
        commands:
          - ["env", "TSX_TSCONFIG_PATH=canvas/tsconfig.json", "node", "--import", "tsx", "--import", "./canvas/scripts/source-authority-test-bootstrap.mjs", "--test", "canvas/src/__tests__/launchCopilot.test.ts"]
  runtime:
    scope_local: true
    entries:
      - path: "mcp/__tests__/launch-copilot-contract.test.mjs"
        commands:
          - ["node", "--test", "mcp/__tests__/launch-copilot-contract.test.mjs"]
  travel_commerce:
    entries:
      - path: "cloudflare/workers/agentic-graph-travel-commerce/worker-configuration.d.ts"
        commands:
          - ["npm", "run", "travel-commerce:worker:types:check"]
          - ["npm", "run", "travel-commerce:typecheck"]
      - path: "cloudflare/workers/agentic-graph-mcp/worker-configuration.d.ts"
        commands:
          - ["npm", "run", "travel-commerce:mcp:types:check"]
          - ["npm", "run", "travel-commerce:mcp:typecheck"]
      - path: "cloudflare/workers/agentic-graph-travel-experience-discovery/worker-configuration.d.ts"
        commands:
          - ["npm", "run", "travel-commerce:experience-discovery:types:check"]
          - ["npm", "run", "travel-commerce:experience-discovery:typecheck"]
      - path: "cloudflare/workers/agentic-graph-storage/worker-configuration.d.ts"
        commands:
          - ["npm", "run", "storage:worker:types:check"]
          - ["npm", "run", "travel-commerce:shared-canvas:typecheck"]
      - path: "cloudflare/workers/agentic-graph-travel-settlement-executor/worker-configuration.d.ts"
        commands:
          - ["npm", "run", "travel-commerce:settlement-executor:types:check"]
          - ["npm", "run", "travel-commerce:settlement-executor:typecheck"]
      - path: "cloudflare/workers/agentic-graph-travel-operator-gateway/worker-configuration.d.ts"
        commands:
          - ["npm", "run", "travel-commerce:operator-gateway:types:check"]
          - ["npm", "run", "travel-commerce:operator-gateway:typecheck"]
      - path: "cloudflare/workers/agentic-graph-marketplace/worker-configuration.d.ts"
        commands:
          - ["npm", "run", "marketplace:worker:types:check"]
          - ["npm", "run", "marketplace:typecheck"]
ci_command_expansions:
  - command: ["npm", "run", "agent-mission:check"]
    verify_script: true
    steps:
      - ["node", "--test", "scripts/__tests__/workflow-archive-bridge.test.mjs", "scripts/__tests__/agent-mission-stages.test.mjs"]
      - ["npm", "-C", "canvas", "run", "test:ci:unit", "--", "agentReady.missionControl.projection", "agentReady.webMcpRuntime.durableRun"]
      - ["node", "canvas/scripts/run_agent_mission_browser_smoke.mjs"]
  - command: ["npm", "run", "xr-v2:review-ready"]
    steps:
      - ["npm", "run", "xr-v2:source-runner:test"]
      - ["npm", "run", "video-editor:source-runner:test"]
      - ["npm", "run", "check"]
      - ["npm", "run", "xr-v2:unit"]
      - ["npm", "run", "video-editor:unit"]
      - ["npm", "run", "video-editor:compatibility"]
      - ["npm", "run", "video-editor:source-ready"]
      - ["npm", "run", "xr-v2:source-ready"]
      - ["npm", "-C", "canvas", "run", "test:smoke:xr-v2:browser"]
  - command: ["npm", "run", "check"]
    verify_script: true
    steps:
      - ["npm", "run", "check", "--workspace=@agentic-graph/canvas"]
  - command: ["npm", "run", "runtime:check"]
    verify_script: true
    steps:
      - ["npm", "run", "runtime:test"]
      - ["npm", "run", "repository-pack:check"]
      - ["npm", "run", "sme-care-agent:canvas-demo:check"]
      - ["npm", "-C", "canvas", "run", "test:ci:unit", "--", "smeCareAgent.canvasEvidence.runtimeReady"]
      - ["node", "./scripts/check-runtime-ready.mjs"]
  - command: ["npm", "run", "runtime:test"]
    verify_script: true
    steps:
      - ["npm", "run", "runtime:test:core"]
      - ["npm", "run", "storage:relay:test"]
  - command: ["npm", "run", "check:agentic-travel-commerce-platform"]
    verify_script: true
    steps:
      - ["npm", "run", "travel-commerce:supply-chain:check"]
      - ["npm", "run", "collaboration:contract:check"]
      - ["npm", "run", "test:collaboration-contract"]
      - ["npm", "run", "hygiene:check"]
      - ["npm", "run", "marketplace:worker:types:check"]
      - ["npm", "run", "travel-commerce:worker:types:check"]
      - ["npm", "run", "travel-commerce:mcp:types:check"]
      - ["npm", "run", "travel-commerce:experience-discovery:types:check"]
      - ["npm", "run", "travel-commerce:shared-canvas:types:check"]
      - ["npm", "run", "travel-commerce:settlement-executor:types:check"]
      - ["npm", "run", "travel-commerce:operator-gateway:types:check"]
      - ["npm", "run", "marketplace:typecheck"]
      - ["npm", "run", "travel-commerce:shared-canvas:typecheck"]
      - ["npm", "run", "travel-commerce:typecheck"]
      - ["npm", "run", "travel-commerce:mcp:typecheck"]
      - ["npm", "run", "travel-commerce:experience-discovery:typecheck"]
      - ["npm", "run", "travel-commerce:overflow:typecheck"]
      - ["npm", "run", "travel-commerce:settlement-executor:typecheck"]
      - ["npm", "run", "travel-commerce:operator-gateway:typecheck"]
      - ["npm", "run", "marketplace:test"]
      - ["npm", "run", "travel-commerce:overflow:test"]
      - ["npm", "run", "travel-commerce:settlement-executor:test"]
      - ["npm", "run", "travel-commerce:operator-gateway:test"]
      - ["npm", "run", "travel-commerce:overflow:workers-ai:check"]
      - ["npm", "run", "travel-commerce:shared-canvas:test"]
      - ["npm", "run", "storage:relay:test"]
      - ["npm", "run", "travel-commerce:storage-client:test"]
      - ["npm", "run", "storage:shared-node:pbt"]
      - ["npm", "run", "check", "--workspace=@agentic-graph/canvas"]
      - ["npm", "run", "travel-commerce:test"]
      - ["npm", "run", "travel-commerce:services:test"]
      - ["npm", "run", "travel-commerce:demo:browser"]
      - ["npm", "run", "marketplace:dry-run"]
      - ["npm", "run", "travel-commerce:dry-run"]
      - ["npm", "run", "travel-commerce:services:dry-run"]
      - ["npm", "run", "travel-commerce:settlement-executor:dry-run"]
      - ["npm", "run", "travel-commerce:net-settlement:dry-run"]
      - ["npm", "run", "travel-commerce:operator-gateway:dry-run"]
      - ["npm", "run", "travel-commerce:overflow:dry-run"]
      - ["npm", "run", "travel-commerce:shared-canvas:dry-run"]
fallback_commands:
  - ["npm", "run", "check"]
---

# agentic-graph Collaboration Runtime Contract

## Authority

This opening YAML frontmatter is the machine source of truth for collaboration grammar, local source identity, deployment isolation, and affected-scope CI selection. Runtime scripts parse it directly; workflow files must not duplicate its source registry or path-to-command mapping.
The protected Git guideline and checker under `huijoohwee.github.io/scripts/` are an external advisory projection. This contract and its repository-owned executable checks remain `agentic-graph`'s collaboration source of truth. `agentic-graph` may consume the upstream rule intent and exact protected revision, but it must not copy that guideline, checker implementation, rule catalog, or fixtures into this repository.

An exact-path CI scope may narrow only its own composite command when the complete normalized change set consists exclusively of declared repository-relative file paths. Other matching scopes still run normally. Any mixed, unknown, directory, configuration, or source path falls back to the ordinary affected-scope plan. An exact test mapping may explicitly select `scope_local: true` when its command executes the complete named test and no runtime source changes are exempted. Every changed path within that scope must then have an exact mapping; changes in other scopes keep their own checks. Unmatched paths restore the broader matching scope commands as well as the ordinary fallback. Launch Copilot uses this boundary for its native UI and contract test files. Any additional Canvas or runtime source change restores that scope's broader checks. The default whole-change-set boundary remains in force for all other mappings. Generated Worker binding declarations use this closed mapping to validate only their repository-owned generator output and matching consumer typecheck. The runtime scope still runs normally, and `ci:integration` retains its common prechecks before affected-command selection. The runner uses a complete, rename-disabled, NUL-delimited committed diff, includes local untracked paths, and rejects malformed/noncanonical path inventories. Git inventory failure is a blocking error rather than an empty successful plan. Native pull-request runs derive that inventory from `GITHUB_BASE_REF`. Protected-refresh `workflow_dispatch` runs use the workflow-validated `AGENTIC_OS_PR_BASE_REF` when the native base is empty, and reject differing nonempty native and canonical bases. This keeps refreshed merge candidates scoped to the pull request versus its current base rather than the imported first-parent `main` delta.

## Invocation Grammar

Every non-draft pull request starts with a YAML frontmatter declaration.
Leading HTML comment wrappers around that declaration are ignored:

```yaml
---
action: /change
scope: "#canvas.render"
actor: "@developer-or-codex-task"
base_sha: "0123456789abcdef0123456789abcdef01234567"
---
```

- `/` declares one operation.
- `#` declares one semantic ownership scope.
- `@` declares one accountable human or Codex task.
- `base_sha` records the exact upstream `origin/main` commit used to start the work.

Draft pull requests may omit the declaration while their scope is being formed. A pull request must contain a valid declaration before it becomes ready for review.

## Ownership And Conflict Prevention

- Each device keeps one canonical main worktree and may add registered task worktrees detached from fetched `origin/main` before claim.
- One task owns each writable task worktree, branch, semantic scope, lease, and draft pull request.
- One semantic scope has one active implementation owner.
- Every task branch uses `agent/<device>/<semantic-scope>` and starts from the declared `origin/main` commit.
- If two active changes claim the same scope, serialize them or explicitly hand over ownership before further edits.
- Resolve conflicts in the highest upstream source owner, then regenerate derived artifacts.
- Do not commit lease files, lock records, or other coordination state that creates repository churn. Pull request metadata carries live task ownership.

## Continuous Integration

- `Integration Gate` is the sole required merge status.
- `Integration Gate` generates `agentic-graph.immutable-release-manifest/v1` from the exact pull-request head, source tree, pinned Agentic Canvas OS commit, and matching catalog revision; it uploads, downloads, and revalidates the exact bytes and digest before the canonical gate. Individually green repository checks do not replace this pair proof.
- The gate validates this contract, runs source/build conflict compliance, and selects additional commands from `ci_scopes` based on changed paths.
- Dev CI never writes a Prod mirror. After protected `main` integration and exact localhost review, the release workflow may create one ephemeral production candidate; it cannot deploy or publish before exact-candidate human authorization.
- Commands are arrays rather than shell strings, preventing shell interpolation and keeping execution provider-neutral.
- Affected CI expands declared composite commands through `ci_command_expansions` before exact-argv deduplication. Verified expansions must exactly match the root package script and cannot omit npm lifecycle hooks; drift blocks selection. The manual focused command remains unchanged, while shared prerequisites such as `npm run check` execute once and each expanded component retains the canonical per-command timeout. The pinned agentic-os process runner bounds output, cancels process groups, and emits numeric progress every 30 seconds; progress never grants passing or release authority.
- `ci_command_timeout_overrides` carries the rare longer-running commands that need a stricter per-command bound than the global default. XR browser smoke uses a 15-minute cap because first-run Playwright downloads can consume a material slice of CI time on fresh GitHub runners.
- Every affected-scope command has the canonical bounded timeout; non-terminating checks fail closed instead of freezing the gate.
- Native validation runs the complete affected selection in disjoint checks: `standard` contains commands within `ci_command_timeout_ms`, and each command with a larger declared timeout owns a separate `extended-<command-digest>` check. Exact command digests bind these selectors to this contract without duplicating its command catalog. Every declared partition must appear exactly once in the native policy or execution fails before running checks. Each extended check requires the standard check; unselected commands do no work. Existing per-command limits and the 15-minute native check ceiling remain in force. The default source command runs every partition. CI exports the aggregate native receipt so the last result cannot hide an earlier failure.
- For a pull request, the longest check (`canvas/scripts/run_agent_mission_browser_smoke.mjs`) runs in the `Agent mission browser check` job on its own machine. The gate's own run names that partition and leaves it out; `Integration Gate` then requires that job's pass before it seals evidence. A failed, cancelled, skipped, missing or unreadable result fails the gate. Every other event runs the check inside the gate.
- Unknown changed paths fail safe through `fallback_commands`.
- `npm test` and `ci:affected` enter the pinned Agentic OS validation runner. This contract remains the only affected-command map, consumed by `ci:affected:source`; no second command map is introduced. The shared runner binds exact source inputs and fresh CI event context. Its receipt covers the selected owner plan, never full-suite parity.
- Local selection includes committed `origin/main...HEAD`, staged/unstaged changes and untracked files. PR, push and merge-group selection uses the event-bound exact base resolved by Agentic OS. The already-verified protected refresh retains its declared base-ref behavior. `npm run test:all` preserves the explicit full Canvas suite; known baseline failures stay visible.
- Protected release verification may reuse the exact successful main-push `ci:integration` evidence through the pinned Agentic OS owner and `.agentic-os-ci-evidence.json`. Graph adds the current affected-path/command plan and Python/Chrome versions to its input binding. Current worktree and collaboration checks, release build/parity, isolated and live browsers, and candidate authorization always run fresh. Any missing, stale, failed, mismatched or unavailable evidence executes the original command. The optional producer artifact has one-day retention and grants no authority. See [source evidence](documents/agentic-graph-ci-evidence-reuse.md).
- The owner plan has a 15-minute aggregate bound in addition to the existing per-command limits. It never reuses results whose browser, installed or external inputs are not bound. Broad fallback and unconditional required integration gates remain applicable.
- Superseded runs on the same pull request are cancelled. Merge-group and protected-main runs use their exact `github.sha` as the concurrency identity, so a delayed older push cannot cancel the required check for a newer protected revision.
- If GitHub misses a protected-main push event, dispatch the existing Integration workflow with `operation=protected-main-recheck`, `branch=main`, `pull_request_number=0`, the exact `expected_head_sha`, and an identifying `operation_id`, on ref `main`. The dispatch rejects any mismatch between that SHA, the Actions ref/revision, checkout HEAD, and freshly observed remote `main`. It runs the same immutable manifest, collaboration, canonical integration, and XR gates with read-only permissions. This recovery creates actual check evidence; it does not authorize a release or replace candidate review. Pull-request refresh continues to require its exact PR metadata.
- `runtime:check` owns the focused runtime/property suite, including the native `ecs/` core and MCP lifecycle, external invocation-dictionary validation, canonical stage topology, deterministic mock replay, and zero-spend proof.
- `npm run collaboration:contract:check` auto-discovers every workflow that references Agentic Canvas OS and requires dependency installation, the contract resolver, and the checkout in order; checkout repository and immutable ref must come from resolver outputs, never copied workflow YAML. The resolver-owned checkout must fetch full Git history so history-derived proof provenance remains network-free and fail-closed.
- `npm run --silent collaboration:contract:check -- --json` validates against `schemas/collaboration-runtime-report.v1.schema.json` before emitting `agentic-graph.collaboration-runtime-report/v1`, including deployment isolation, discovered runtime-docs workflow consumers and checks, pull-request coordination status, and the canonical `sourceRevision`. Integration sets that revision to the pull-request head SHA, or `github.sha` for a push, so a merge-ref checkout cannot obscure which source commit produced the artifact. Local runs derive it from `git rev-parse HEAD`. Integration validates the generated report directly, writes the machine envelope, then validates that envelope against both its schema and the exact report bytes and expected CI revision before uploading both files together as the seven-day `collaboration-contract-proof` artifact. The same-job report path has no artifact read-after-write dependency; a failed artifact upload still fails the job before the canonical gate. The report validator accepts either a file path or `-` for UTF-8 JSON from stdin; the optional leading `--json` emits structured success identity on stdout or a structured failure envelope on stderr with a nonzero exit code. Every success envelope carries the report's `sourceRevision` and `reportDigest`, the lowercase SHA-256 of the exact report bytes including whitespace and final newline. Every JSON envelope is validated against `schemas/collaboration-runtime-validation.v1.schema.json` before it is written, so contract drift fails closed.
- `npm run --silent collaboration:report:schema` emits that exact canonical Draft 2020-12 schema through the shared cached loader, so external machine consumers do not need repository-path knowledge or a copied schema.
- `npm run --silent collaboration:report:check-schema` emits the exact canonical Draft 2020-12 validation-envelope schema through the shared cached loader. Both success and failure identify themselves as `agentic-graph.collaboration-runtime-validation/v1`; consumers must use this command or the upstream schema rather than copying the envelope or error taxonomy.
- `npm run --silent collaboration:report:check-result -- <validation.json|-> [--report <report.json>] [--source-revision <40-hex-sha>]` validates a stored success or failure envelope from a file or UTF-8 stdin. `--report` requires a success envelope and compares both `reportDigest` and `sourceRevision` with the exact report. `--source-revision` requires `--report` and additionally binds that pair to the expected CI head SHA, preventing a valid pair from another commit from being replayed. It reports only human confirmation and exit status, avoiding recursive validator envelopes while giving external consumers a path-independent round-trip check.
- `npm run --silent collaboration:report:example` invokes the same validated report generator with pull-request context disabled, emitting a current schema-valid local example whose pull-request coordination status is `not-applicable`; external integration tests must use this command instead of copied fixtures.
- `npm run --silent collaboration:report:example | npm run --silent collaboration:report:check -- -` is the canonical path-independent consumer smoke test.
- `npm run --silent collaboration:report:example | npm run --silent collaboration:report:check -- --json -` is the machine-readable variant; success contains `schema`, `status`, `schemaId`, `schemaVersion`, `sourceRevision`, `reportDigest`, and `input`, while failure contains `schema`, `status`, `input`, and stable `error.code` plus `error.message`. Consumers must parse the appropriate JSON stream rather than human text or Node stack traces.

## Cross-Device Handoff

1. The sending device stops its Codex task, validates, commits, and pushes.
2. The receiving device fetches the remote and verifies the sender's exact commit SHA.
3. Only one device may resume writes to that branch; the sender remains stopped.
4. A non-fast-forward update or duplicate active semantic scope halts both tasks for explicit upstream resolution.
5. GitHub pull-request metadata is the live coordination registry; shared folders and committed lease files are forbidden.

When the canonical checkout remains owned by another semantic scope, an already-created stopped-writer commit may be published with `npm run release:publish:immutable -- --source-sha <sha> --target-ref refs/heads/agent/<device>/<scope> --expected-remote-sha <sha>`. The command compares the expected remote head, proves fast-forward ancestry, validates the source commit and tree without switching or staging, reads the exact pinned docs SHA from that source object, writes the immutable app/docs/catalog manifest only under `.git`, performs the bounded repository-owned object gate, pushes the exact object, and verifies the remote ref. Manual hook bypass, force, raw refspec push, missing manifest, or authored-file mutation is forbidden.

The visible runtime check lives in MainPanel Settings as the `Cross-device Identity Gate` KTV section. `agentic-graph-runtime-identity-runtime`, mounted once at the application root, owns the canonical app-wide identity snapshot; Settings is a read/action projection only. Agentic Canvas OS `/`, `#`, and `@` catalog hydration publishes revision/count, bounded live-provider-proof, and progressive-Agents-readiness facets into that global identity and must never become the identity owner. The docs MCP derives those facets from canonical `LIVE-AGENT-PROVIDER-PROOF.md` and `PROGRESSIVE-AGENTS.md` contracts bound to exact Git revisions; missing, malformed, or revision-mismatched evidence is `unavailable`. MainPanel displays proof usage and ownership plus the source-backed single-agent → tools → specialists progression, unconfigured default Worker, unverified provider execution, and no-external-SDK boundary without issuing or offering a provider call.

Automatic compliance uses the authenticated canvas-room transport with the dedicated global room `runtime-identity:agentic-graph:main`. The storage boundary derives an opaque principal from the persistent client installation id only after authenticating the session; the room issues short-lived challenges and relays attestations without building, changing, selecting, or persisting runtime identity. It rejects document/asset traffic, binds one principal/device/runtime identity to each authenticated socket session, and rejects one session changing principals. The application-root reporter reads the canonical identity store, binds a point-in-time snapshot to the room challenge, runtime instance, timestamps, and SHA-256 digest, then every client verifies the relayed evidence locally. MainPanel Settings projects only the resulting transport and parity state. `Copy diagnostic JSON` copies the current identity and gate snapshots as a troubleshooting fallback and is never required compliance evidence.

The automatic gate passes only with at least two distinct authenticated device principals and sessions, live device labels, and runtime instances, valid authenticated relay metadata, an unexpired matching challenge, fresh hydration within attempts zero through two, exact agentic-graph/docs/catalog SHA equality, catalog/docs equality, exact `/`, `#`, and `@` counts, matching verified proof/source revisions, and identical source-bound progressive readiness. It reports `collecting`, `pass`, `mismatch`, `stale`, or `blocked`; duplicate, replayed, expired, malformed, unavailable-proof/readiness, or mismatched evidence fails closed. Branch names remain informational. Reconnect failures are bounded per outage and reset only after a stable connected window. The Durable Object close handler publishes the authenticated peer departure and relies on the compatibility-date-owned automatic close reply; it must not issue a second close against an already-closed hibernation socket. No client, room, verifier, WebMCP tool, or Settings action may select a majority winner, refresh the catalog implicitly, mutate Git, synchronize source, or repeat the provider proof. The read-only browser tool `agentic-graph.read_local_runtime_identity` exposes the canonical local identity and current automatic gate snapshot without becoming an owner.

## Local Development Source Identity

- Normal `npm run dev` startup fetches every `local_development.canonical_sources` entry before Vite starts.
- `npm run dev:latest` is the explicit canonical-refresh path. It preflights every canonical source before mutation, requires a clean canonical main worktree, rejects divergent history, applies only `git merge --ff-only` updates there, and then delegates to the unchanged `npm run dev` gate.
- `dev:latest` never stashes, resets, pulls, switches branches, or mutates an owned task branch. If any source cannot update safely, all source fast-forwards are withheld and startup fails with the responsible identity.
- Startup accepts one or more registered worktrees per source repository, while rejecting missing, bare, prunable, or duplicate-branch registrations.
- `npm run worktree:check` exposes that registry policy as a standalone preflight without fetching, changing branches, or starting Dev. `ci:integration` runs it first so the installed pre-push hook and remote Integration Gate reject unsafe registrations before expensive validation.
- From canonical, stop lane writers and run `npm run end -- --ref=<lane> --stopped`. END applies the pinned Agentic OS profile and reports completion or its blocker; `/status` is read-only, and `reap` or recovery runs only when END names it. Do not repeat receipt diagnostics. Retirement and target cleanup retain separate evidence. First adoption requires `npm run agentic-os:setup` from clean canonical; provider policy must set `delete_branch_on_merge:false` before `land`.
- Canonical startup and `turn:end` use the same workspace check for each repository. Unrelated untracked drafts may stay in place. Tracked changes and untracked runtime sources or configuration block startup. Each canonical checkout must match its fetched revision. The port number never selects application or documentation source code.
- A canonical source that declares `pinned_ref_allowed: true` (never the `task_divergence_allowed` application source) may alternatively be checked out at the consumer-pinned dependency revision: the exact 40-character `docs_dependency.ref` read from the frontmatter of the file named by its `pinned_ref_frontmatter` property, accepted only when that pin is an ancestor of the fetched canonical SHA (`git merge-base --is-ancestor`). The satisfied binding is reported in the source identity as `<id>=pin@<sha12>` instead of `<id>=origin/main@<sha12>`; every other requirement (runtime-safe worktree, `main` branch, fetch, worktree registry) is unchanged, and unreadable or non-ancestor pins fail closed.
- The centralized Agentic Canvas OS docs entry resolves beside the registered agentic-graph main worktree, even when the command starts in a linked task worktree, and requires its `docs` root. Stale, ahead, divergent, runtime-modified, or missing sources fail closed with the responsible source identity.
- `npm run dev` and `npm run dev:apex` infer task mode when the application checkout is on a contract-valid `agent/<device>/<semantic-scope>` branch. `AG_DEV_SOURCE_MODE` remains an expert override for an explicit canonical or task check. Task mode permits divergence only for the source whose contract declares `task_divergence_allowed: true`; the shared Agentic Canvas OS docs revision must pass the canonical workspace and revision checks.
- Normal Vite startup binds `127.0.0.1` with strict port ownership. It must fail when another runtime already owns the requested port instead of opening a second IPv6 `localhost` listener that can route the same browser URL to stale sources or an unavailable local storage proxy.
- Already-running servers retain the SHA they started with. Restart them after `origin/main` advances so the startup gate can validate the new canonical source.

## Checkout-Free Object Publication
- `release:manifest:create` builds a deterministic schema-valid manifest from one exact source commit and its pinned docs contract; `release:manifest:check` binds downloaded bytes to expected app/docs SHAs and a SHA-256 manifest digest.
- `release:publish:immutable` is the only allowed non-current-HEAD publication path. It performs an expected-remote compare-and-set, fast-forward proof, object and pair validation, Git-metadata-only manifest write, exact object push, and remote read-back without switching or editing the checkout.
- The installed pre-push gate runs ordinary checkout integration only for the active branch and validates non-current object refs from their commit trees. The canonical publisher records `repository-owned-object-gate` and invokes its identical object checks before its bounded hook bypass, so an older occupied checkout cannot run unrelated checkout CI.
- The remote Integration Gate remains authoritative. Publication never merges, marks a PR ready, promotes Prod, or deploys Cloudflare.

## Deployment Boundary

- CI never deploys.
- Only a workflow listed in `deployment.allowed_workflows` may contain deployment commands.
- The allowed workflow must use the trigger declared by `deployment.required_trigger`, restricted to `deployment.required_branch`.
- A protected green merge to `main` proves Dev integration only. `turn:end` must converge canonical localhost `main` to that exact fetched revision and emit an `agentic-local-review-candidate/v1` receipt. Before dispatch, the repository-owned evidence producer emits `agentic-graph-production-release-evidence/v1`, with one preservation inventory entry and retained observation for every preserved frontier lane, or zero only when the clean-frontier materializer proves no registered non-canonical worktree remains. It also binds content digests, the last-known-good Pages deployment, publication-mirror revision, and D1 state contract. Candidate creation accepts it only through the lifecycle CLI's `--release-evidence <path>` input. Missing entries, ownership/fence/byte drift, ambiguous dispositions, or predecessor drift blocks candidate preparation; preservation evidence creates no mutation or Production authority.
- The `miaoxyz` Worker release is called only for that exact target from the protected `workflow_dispatch` controller. Its reusable staged workflow verifies the exact protected-main SHA, generates Wrangler types, performs an inert Production-config dry run, and captures the tracked Worker bytes, `/MiaoXYZ` routes, relevant `airvio.co` route inventory, D1 migration state, governance evidence digests, and active-version rollback baseline in one retained candidate. It deploys that candidate to the isolated `agentic-miaoxyz-dev` Worker and APAC D1 with no custom route or cron, then probes the `workers.dev` endpoint and emits a digest-bound Dev receipt. Production downloads the same candidate and receipt and verifies their source, candidate, artifact, config, and version identities before entering the protected `production` environment. The existing candidate-specific human authorization and rollback-safe Production deployment checks remain mandatory. The older reusable workflow is called only for `miaoxyz-catalog`.
- The workflow starts only through explicit candidate preparation on protected `main`, revalidates the exact pre-dispatch evidence bytes and local-review receipt, builds once, and loads the neutral lifecycle contract from the exact pinned Agentic Canvas OS checkout. It persists joined Integration, Runtime Review, and Candidate receipts binding the collaboration tuple, source and dependency closure, execution-policy revision, target, artifact, immutable manifest, and rollback identity before pausing at the protected `production` environment. After exact human authorization is recorded and consumed, the deploy job promotes isolated Pages Dev, verifies its readback, and binds its receipts to that candidate before the first Production mutation.
- Forward deployment requires exactly one authenticated GitHub `User` approval for the `production` environment and the prepared neutral candidate digest. The controller records and immediately consumes the single-candidate Human Authorization receipt before the first forward mutation; missing, bot, ambiguous, expired, replayed, or candidate-drifted approval fails closed. GitHub workflow concurrency serializes the target, while the neutral controller contract coalesces an identical dispatch and fences a competing candidate.
- Provider bootstrap is a separate protected, upgrade-only `workflow_dispatch` boundary. Its read-only plan binds protected source/tree, controller/workflow/Wrangler digests, an expiring owner-held packet containing exact variable/secret names and value digests but no secret bytes, and two identical complete paginated provider inventories. Apply requires `authorize travel-mesh-provider-bootstrap <planDigest>` and journals pending-before-effect. It exactly adopts the two KV, the one retained storage R2 bucket (it never creates an R2 bucket), and actual `airvio` D1 `633355bf-1a52-4085-bd3c-eba4220ff152`; deploys the route-free marketplace against that same D1; installs an unrouted, secret-free 503 MCP shell only when `agentic-mcp` is absent, and otherwise adopts the live Worker with its exact sealed subset of planned routes and domains; deploys the support Workers, commerce, exact MCP replacement, operator, and storage in that order; and proves the exact Workers AI binding/model variables from the active versions before projecting the seven routes, `storage.airvio.co`, and disabled workers.dev/previews for all ten mesh Workers. Competing named targets, incomplete pagination, inventory drift, or non-exact response-loss readback fails closed while preserving legacy resources. Only exact probes permit persistence/readback of the sealed v3 receipt; `TRAVEL_MESH_RELEASE_ENABLED=true` is the final effect.
- The protected workflow owns the complete Production sequence; no local checkout owns an equivalent path. Travel, provider, Access, and runtime credentials exist only in the exact mesh preflight/deploy/rollback step environments, except the core document-publication step receives only the owner access key and its owner/workspace/expiry metadata to publish reconciled canonical revisions through the existing storage API. The Cloudflare mutation token exists only in mesh, the exact static-only Pages Dev step, and exact Pages/D1 provider steps; install, build, lifecycle, artifact, smoke, mirror publication, and rollback-source dependency steps receive none of these credentials. Before any forward mutation, it rejects missing, empty, sentinel, sandbox, disabled, or malformed protected travel variables/secrets; validates the separately authorized bootstrap receipt, the Workers AI Free model policy and remote binding, exact KV/R2/D1 resources, routes, and all ten pre-existing Workers; and captures exactly one 100%-serving baseline version plus the complete binding allowlist for every unit. The bootstrap and live preflight must also prove `workers.dev` and preview URLs disabled for all ten Workers through the exact script-subdomain API. Normal release injects all three Commerce providers' exact protected Git source, source-owned storage compatibility revision, and authorized candidate digest through managed upload variables; bootstrap retains the source placeholders so discovery, checkout, and marketplace fail closed until that protected release succeeds. A local Wrangler dry-run must compile each protected ephemeral config, but neither preflight nor validation may provision a Worker/resource, upload a version, set a secret, deploy, or change a route. Shared MCP/storage bindings, including dashboard-managed variables and provider secrets, are preserved as the exact observed baseline union under `--keep-vars`; provider secret inventory, active-version secret inventory, preserved-name digest, and uploaded candidate inventory must agree, while travel-only Workers reject inherited names outside their managed allowlist. MCP media name/R2 pair and tool-list value remain protected inputs, and candidate verification preserves every unmanaged baseline binding byte-for-byte.
- The read-only Agentic Base key exists only in pinned dependency-install steps. The shared installer removes it before lifecycle scripts and clears SSH transport configuration before subsequent commands.
- Checkout and marketplace owner routes require distinct protected `CHECKOUT_PROVIDER_AUTH_SECRET` and `MARKETPLACE_PROVIDER_AUTH_SECRET` values. The owner independently recomputes the evidence binding, then verifies `commerce-provider-auth/v1` HMAC-SHA256 over canonical `{schema,contract,requestDigest,bindingDigest}` before returning capabilities or touching provider state. Marketplace transition request identity includes all 12 authoring-permit headers in the Commerce-defined order, so a forged lease epoch, sequence, claim, fence, expiry, target, or digest invalidates the binding and signature before D1 mutation. Runtime evidence remains secret-free; the private travel-commerce release proof signs checkout and marketplace capability probes, and the public operator readiness envelope accepts only the exact evidence shape with no authentication fields.
- After that closed preflight, the workflow deploys the already-built Pages bytes and emits `agentic-deployment-receipt/v1`. Before invoking mesh mutation it publishes fail-closed `mutation_possible` and `preserve_required` intent; only a digest-verified deploy or compensation receipt may append `receipt_sealed=true`, so process death or missing/partial outputs cannot open a terminal lifecycle carrier. It uploads the non-MCP exact-candidate Worker versions with their secrets atomically through `versions upload --secrets-file`, captures and verifies each returned version and binding inventory while those candidates remain inactive, and applies only pre-screened forward-compatible storage D1 migrations with a pre-apply bookmark and post-apply inventory. Activation is marketplace → settlement executor → isolated net settlement → flight discovery → experience discovery → overflow → travel-commerce → MCP → operator gateway → storage. Travel-commerce intentionally precedes MCP at the compatibility seam: commerce remains compatible with the active MCP baseline, while the MCP candidate binds the named `TravelAgencyGuardrailService` entrypoint that exists only in the commerce candidate. The workflow therefore uploads and verifies MCP only after the commerce candidate is serving, then activates MCP; any failure restores the already activated prefix in reverse order. Both inline failure compensation and explicit rollback are accepted only when every exact prior version is serving before and after the same protected MCP, operator, and storage dependency probes; each response body is read incrementally, cancelled above 65,536 bytes, and must expose the exact identity. An unhealthy restored mesh emits a preserve-required failure receipt. The workflow requires those exact readiness paths and response identities before emitting either travel-mesh receipt. It performs bounded direct docs D1 reconciliation/readback and emits `agentic-state-reconciliation-receipt/v1`, then verifies the immutable deployment origin, stable Pages route, and custom domains as separate transports. Exact identity, probe, browser, service-worker, and readiness-marker-byte parity are required for `agentic-live-verification-receipt/v2`.
- Only validated Live Verification v2 opens mirror publication. The workflow publishes the exact generated mirror, emits `agentic-publication-receipt/v2`, and persists the joined chain in `agentic-collaborative-release-lifecycle/v2` with `completion: production-complete`. Loose receipts, legacy lifecycle v1 observations, successful URLs, or a workflow status cannot replace the closed v2 carrier. Any new `main`, source or runtime tree, dependency closure, policy, target, artifact, manifest, receipt link, candidate digest, transport identity, or rebuild invalidates the frontier.
- Schema-map reconciliation must use the clean protected `agentic-graph` source corpus and the exact captured guideline-mirror revision. Dirty or untracked documents in any local checkout are never implicit publication input.
- After exact human authorization is recorded and consumed, the protected deploy job derives Dev assets from the verified artifact, removes Functions, `_worker.js`, and `_routes.json`, applies same-origin `connect-src` and `form-action` policy, confirms the project has no Git source, bindings, analytics injection, or custom domains, and records attempt/project/deployment receipts. A disposable local Markdown fixture must render Base Table and Multi-dimensional Table rows, Kanban groups/cards, Calendar grid, Dashboard cards, and shared view settings with cross-origin browser requests blocked. The job binds source, manifest, deployment, URL, and promotion digests to the same candidate and revalidates them before its first Production mutation. Any mismatch stops before Production mutation. The same controller then disables Cloudflare Pages Git-triggered production and preview deployments and verifies convergence. Verified Direct Upload from `Production Release` remains the sole production deployment owner.
- The GitHub `production` environment must require an authenticated human reviewer, disable administrator bypass, and restrict deployment to protected branches; credentials remain environment-scoped and least-privilege.
- Prod repositories and Cloudflare resources remain untouched by pull-request CI, local developer commands, pushes, schedules, and repository dispatches. Direct local Pages deployment, D1 reconciliation, production probing, mirror publication, or rollback is forbidden even when credentials are locally available.
- Before mutation, the workflow binds the exact last-known-good Dev and production Pages deployments, mirror revision, docs D1 state, every travel-mesh serving version, and all resource/binding evidence. A failed or ambiguous Dev attempt preserves its exact receipts and provider state and blocks production; do not infer a successful candidate or auto-delete the Dev project. A failed authorized production release stops subsequent mutation and restores every proven active travel candidate to its captured predecessor in reverse activation order independently of Pages rollback eligibility; inactive uploaded versions remain recorded, and forward-compatible storage migrations remain with their bookmark and explicit disposition. Pages and docs D1 then follow their own rollback eligibility and restoration probes. An upload with no unique candidate proof, partial/unknown migration application, provider drift, incomplete version restoration, or any failed compensation is `preserve-required`, never `rolled-back`. Once mirror publication is attempted, both Pages and mesh state are preserved for explicit reconciliation rather than creating a split published/runtime frontier. Only the joined Deployment v1 → Rollback v1 branch may close the v2 carrier as `rolled-back`; partial restore, ambiguous state, mirror movement, or publication on that branch fails closed.
