export {
  buildPresentationArtifactFromDeck, buildPresentationArtifactFromMarkdown, type PresentationArtifact, type PresentationArtifactInput, type PresentationDeckInput,
} from './presentationArtifact.js'
export { listSlideAssetSources, ASSET_LIMITS, type SlideAssets } from './slideAssets.js'
export { readSlideParagraphs, type SlideParagraph } from './slideBlocks.js'
export { parseSlideChart, type SlideChart, type SlideChartSeries } from './slideChart.js'
export { buildSlideDeckSpec, DECK_LIMITS, type BuildSlideDeckSpecOptions, type SlideDeckSpec, type SlideElementKind, type SlideElementSpec, type SlideFinding, type SlideFindingCode, type SlideLayoutKind, type SlideSpec } from './slideDeck.js'
export { lintSlideDeck } from './slideLint.js'
export { renderSlideDeckSvg } from './slideSvg.js'
export { fillPresentationTemplate, type FilledPresentationTemplate, type FillPresentationTemplateInput, type TemplatePicture, type TemplateShapeText } from './pptxTemplate.js'
