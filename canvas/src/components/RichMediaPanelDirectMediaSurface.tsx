import { SharedWebpageSurface } from '@/components/SharedWebpageSurface'
import { ImageToGlbSurface } from '@/features/image-to-glb/ImageToGlbSurface'
import ZoomPanViewport from '@/features/panels/views/preview-panel/ui/ZoomPanViewport'
import { CardMediaHoverPreview, useCardMediaHoverPreview } from '@/lib/cards/CardMediaHoverPreview'
import { CardMediaPreview } from '@/lib/cards/CardMediaPreview'
import { LS_KEYS } from '@/lib/config'
import { shouldUseDirectRichMediaPanelSrcDocSandbox } from '@/lib/render/richMediaPanelSrcDoc'
import { resolveIframeSandbox } from 'grph-shared/rich-media/iframe'
import type { RichMediaPanelProps } from './RichMediaPanel.types'
import type { RichMediaPanelModel } from './useRichMediaPanelModel'
import { MediaDownloadOverlay } from '@/lib/ui/MediaKindOverlay'
import { XrSceneMediaSurface } from '@/features/three/XrSceneMediaSurface'

export function RichMediaPanelDirectMediaSurface(args: {
  model: RichMediaPanelModel
  props: RichMediaPanelProps
}) {
  const { model, props } = args
  const hoverPreview = useCardMediaHoverPreview<HTMLElement>()
  const hoverPreviewUrl = model.mediaSrc || model.openUrl || model.rawUrl
  const directVideoControls = model.kind === 'video' && (props.videoControls !== false || model.contentInteractive)
  const directVideoPassivePlayback = model.kind === 'video' && !directVideoControls
  if (props.panel?.xrScene) {
    return (
      <XrSceneMediaSurface
        projection={props.panel.xrScene}
        title={model.title}
        onReady={() => model.setReady(true)}
      />
    )
  }
  if (model.kind === 'model') {
    const sourceUrl = model.mediaSrc || model.rawUrl
    const modelViewerInteractive = model.contentInteractive || props.selected === true
    return (
      <section
        className="relative h-full w-full overflow-hidden"
        data-kg-rich-media-model-surface="1"
        style={{ background: 'transparent', pointerEvents: 'auto' }}
      >
        <ImageToGlbSurface
          sourceUrl={sourceUrl}
          title={model.title}
          interactive={modelViewerInteractive}
          onReady={() => model.setReady(true)}
          onError={() => {
            if (!model.fallbackToRawSrc()) model.setReady(true)
          }}
        />
      </section>
    )
  }
  if (model.kind === 'image' || model.kind === 'svg' || model.kind === 'video') {
    return (
      <section
        ref={hoverPreview.anchorRef}
        {...hoverPreview.anchorProps}
        className="group relative h-full w-full overflow-hidden"
        data-kg-rich-media-zoom-pan-viewport="1"
        style={{ background: 'transparent', pointerEvents: 'auto' }}
      >
        {model.directVideoFallbackSrcDoc && !model.directVideoUsesInlinePreview ? (
          <section
            aria-hidden="true"
            data-kg-rich-media-video-srcdoc-fallback="1"
            className="absolute inset-0 overflow-hidden"
            style={{ pointerEvents: 'none', zIndex: 0 }}
          >
            <SharedWebpageSurface
              renderMode="iframe"
              webpageUrl={model.openUrl || model.rawUrl}
              title={`${model.title} HTML preview`}
              iframeSrc="about:blank"
              iframeSrcDoc={model.directVideoFallbackSrcDoc}
              iframeRef={model.directVideoFallbackFrameRef}
              iframeAllow="fullscreen; accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              iframeSandbox={shouldUseDirectRichMediaPanelSrcDocSandbox(model.directVideoFallbackSrcDoc) ? resolveIframeSandbox('direct') : undefined}
              iframeScrolling="no"
              iframeReferrerPolicy="no-referrer"
              style={{
                background: 'transparent',
                border: 0,
                display: 'block',
                height: '100%',
                pointerEvents: 'none',
                width: '100%',
              }}
              onLoad={() => {
                model.setReady(true)
                model.syncInlineSrcDocTheme()
                model.scheduleInlineSrcDocTimelineFrameBurst()
              }}
            />
          </section>
        ) : null}
        <ZoomPanViewport
          open={Boolean(model.mediaSrc) || model.directVideoUsesInlinePreview}
          storageKey={LS_KEYS.previewZoomPanMedia}
          getContentSize={() => model.directMediaZoomContentSize}
          fitOnOpen
          fitKey={`${model.kind}:${model.mediaSrc}:${props.videoPoster || ''}`}
          frameAspectRatio={model.directMediaZoomContentSize.w / Math.max(1, model.directMediaZoomContentSize.h)}
          framePaddingPx={0}
          wheelZoomBehavior="active"
          showControls={false}
          showZoomIndicator={false}
          frameClassName="bg-transparent"
          contentFillsFrame
          transparentBackground
          disablePan
          lockViewportAtFitScale
          frameSelectionProps={model.directMediaPreviewSelectionProps}
        >
          {model.directVideoUsesInlinePreview ? (
            <SharedWebpageSurface
              renderMode="iframe"
              webpageUrl={model.openUrl || model.rawUrl}
              title={`${model.title} HTML preview`}
              iframeSrc="about:blank"
              iframeSrcDoc={model.directVideoFallbackSrcDoc}
              iframeRef={model.directVideoFallbackFrameRef}
              iframeAllow="fullscreen; accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              iframeSandbox={shouldUseDirectRichMediaPanelSrcDocSandbox(model.directVideoFallbackSrcDoc) ? resolveIframeSandbox('direct') : undefined}
              iframeLoading="eager"
              iframeScrolling="no"
              iframeReferrerPolicy="no-referrer"
              iframeSelectableSurfaceDataAttr
              className="block h-full w-full select-none border-0"
              style={{ background: 'transparent', pointerEvents: props.videoControls === true ? 'auto' : 'none' }}
              onLoad={() => {
                model.setReady(true)
                model.syncInlineSrcDocTheme()
                model.scheduleInlineSrcDocTimelineFrameBurst()
              }}
            />
          ) : (
            <CardMediaPreview
              kind={model.kind === 'svg' ? 'svg' : model.kind}
              renderMode={props.renderMode}
              url={model.mediaSrc}
              title={model.title}
              {...model.directMediaPreviewCardProps}
              interactive={model.contentInteractive}
              fit="contain"
              videoControls={directVideoControls}
              videoMuted={directVideoPassivePlayback ? true : undefined}
              videoAutoPlay={directVideoPassivePlayback ? true : undefined}
              videoLoop={directVideoPassivePlayback ? true : undefined}
              videoPoster={model.kind === 'video' ? props.videoPoster : undefined}
              mediaThumbnailDataAttr
              onMediaElement={model.handleDirectMediaElement}
              onVideoElement={model.kind === 'video' ? model.handleDirectVideoElement : undefined}
              onReady={() => model.setReady(true)}
              onError={() => {
                if (!model.fallbackToRawSrc()) model.setReady(true)
              }}
              mediaStyle={model.buildDirectMediaStyle(
                'block',
                model.kind === 'video' ? 'rgba(2, 6, 23, 0.72)' : 'transparent',
              )}
            />
          )}
        </ZoomPanViewport>
        {model.mediaSrc ? (
          <MediaDownloadOverlay
            href={model.mediaSrc}
            kind={model.kind === 'svg' ? 'image' : model.kind}
            appearance="hover"
            className="bottom-auto top-1"
          />
        ) : null}
        <CardMediaHoverPreview
          anchorRef={hoverPreview.anchorRef}
          kind={model.kind}
          open={hoverPreview.show}
          title={model.title}
          tooltipId={hoverPreview.tooltipId}
          url={hoverPreviewUrl}
          onClose={hoverPreview.close}
        />
      </section>
    )
  }
  if (model.kind === 'audio') {
    return (
      <section ref={hoverPreview.anchorRef} {...hoverPreview.anchorProps} className="group relative h-full w-full overflow-hidden">
        <CardMediaPreview
          kind={model.kind}
          url={model.mediaSrc}
          title={model.title}
          {...model.directMediaPreviewCardProps}
          fit="contain"
          onMediaElement={model.handleDirectMediaElement}
          onReady={() => model.setReady(true)}
          onError={() => {
            if (!model.fallbackToRawSrc()) model.setReady(true)
          }}
          mediaStyle={model.buildDirectMediaStyle('flex', 'transparent')}
        />
        {model.mediaSrc ? (
          <MediaDownloadOverlay href={model.mediaSrc} kind="audio" appearance="hover" className="bottom-auto top-1" />
        ) : null}
        <CardMediaHoverPreview
          anchorRef={hoverPreview.anchorRef}
          kind="audio"
          open={hoverPreview.show}
          title={model.title}
          tooltipId={hoverPreview.tooltipId}
          url={hoverPreviewUrl}
          onClose={hoverPreview.close}
        />
      </section>
    )
  }
  return null
}
