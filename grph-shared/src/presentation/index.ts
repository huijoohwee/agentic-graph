export {
  buildPresentationArtifactFromDeck, buildPresentationArtifactFromMarkdown, type PresentationArtifact, type PresentationArtifactInput, type PresentationDeckInput,
} from './presentationArtifact.js'
export {
  checkPresentation, duplicateSlide, openPresentation, removeSlides, reorderSlides, savePresentation, setSlideHidden, setSlideNotes, setSlideTransition, slideParts, type PresentationFile, type PresentationProblem,
} from './pptxFile.js'
export { readPresentation, type ReadPresentation } from './pptxRead.js'
export { fillPresentationTemplate, type FilledPresentationTemplate, type FillPresentationTemplateInput, type TemplatePicture, type TemplateShapeText } from './pptxTemplate.js'
export { readPresentationAsMarkdown, type PresentationMarkdown, type PresentationToMarkdownOptions } from './pptxToMarkdown.js'
export { listSlideAssetSources, ASSET_LIMITS, type SlideAssets } from './slideAssets.js'
export { readSlideParagraphs, type SlideParagraph, type SlideRun } from './slideBlocks.js'
export { parseSlideChart, slideChartFence, type SlideChart, type SlideChartSeries, type SlideChartStyle } from './slideChart.js'
export { renderSlideChartSvg } from './slideChartSvg.js'
export { buildSlideDeckSpec, DECK_LIMITS, type BuildSlideDeckSpecOptions, type SlideDeckSpec, type SlideElementKind, type SlideElementSpec, type SlideFinding, type SlideFindingCode, type SlideLayoutKind, type SlideShape, type SlideSpec } from './slideDeck.js'
export { editSlides, readSlideBodies, type SlideEdit, type SlideSettingValues } from './slideEdit.js'
export { lintSlideDeck } from './slideLint.js'
export { renderSlideDeckSvg, type RenderSlideOptions } from './slideSvg.js'
export { SLIDE_STEP_EFFECTS, SLIDE_TRANSITIONS } from './slideSettings.js'
