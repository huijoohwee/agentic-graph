import { usePanelTypography } from '@/lib/ui/panelTypography'
import { MainPanelTypeIcon } from '@/features/panels/ui/mainPanelHelpIconLibrary'
import { CanvasKeyTypeValueStaticRow as KeyTypeValueStaticRow } from '@/features/panels/ui/canvasKeyTypeValueStaticRow'
import { PanelColorPicker } from '@/lib/ui/PanelColorPicker'
import React from 'react';
import {
  RightAlignedValueCell,
} from 'grph-shared/react/keyTypeValueRow';
import Tooltip from 'agentic-design-system/react/hover';
import { MVP_COLOR_PALETTE } from '@/lib/graph/schema';
import { useRendererPalette } from '@/features/toolbar/hooks/useRendererPalette';
import {
  RENDERER_PALETTE_LIFECYCLE_TOOLTIP,
  RENDERER_PALETTE_ENTRY_KEY_TOOLTIP,
  RENDERER_PALETTE_ENTRY_VALUE_TOOLTIP,
} from '@/lib/config';
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens';
import { PlainTextInputEditor } from '@/components/ui/PlainTextInputEditor';
import {
  UI_RESPONSIVE_CONTROL_INLINE_FILL_CLASSNAME,
  UI_RESPONSIVE_CONTROL_VALUE_ROW_CLASSNAME,
} from '@/lib/ui/responsiveElementClasses';

const PALETTE_ENTRIES = [
  { kind: 'node', type: 'idea', label: 'Idea nodes' },
  { kind: 'node', type: 'hypothesis', label: 'Hypothesis nodes' },
  { kind: 'node', type: 'execution', label: 'Execution nodes' },
  { kind: 'node', type: 'pivot', label: 'Pivot nodes' },
  { kind: 'node', type: 'alert', label: 'Alert nodes' },
  { kind: 'edge', type: 'critical', label: 'Critical edges' },
  { kind: 'edge', type: 'neutral', label: 'Neutral edges' },
] as const;

export function RendererPaletteSettings() {
  const typography = usePanelTypography()
  const uiPanelKeyValueInputClass = typography.keyValueInputClass
  const { palette, handleUpdatePaletteColor } = useRendererPalette();

  const nodeDefaults: Record<string, string> = MVP_COLOR_PALETTE.nodes
  const edgeDefaults: Record<string, string> = MVP_COLOR_PALETTE.edges
  const nodeColors: Record<string, string | undefined> = palette.nodes
  const edgeColors: Record<string, string | undefined> = palette.edges
  const entries = PALETTE_ENTRIES.map(entry => entry.kind === 'node'
    ? { ...entry, value: nodeColors[entry.type], fallback: nodeDefaults[entry.type]! }
    : { ...entry, value: edgeColors[entry.type], fallback: edgeDefaults[entry.type]! })

  return (
    <>
      <section className="agentic-panel-section-description">
        <Tooltip
          content={RENDERER_PALETTE_LIFECYCLE_TOOLTIP}
          maxWidthPx={260}
          contentClassName={`${UI_THEME_TOKENS.tooltip.bg} ${UI_THEME_TOKENS.tooltip.text}`}
          className="break-words"
        >
          <span>
            Lifecycle palette: Blue core ideas, Yellow hypotheses, Green execution, Orange pivots, Red alerts.
          </span>
        </Tooltip>
      </section>
      <section>
      {entries.map(({ kind, type, label, value, fallback }) => (
        <KeyTypeValueStaticRow
          key={`${kind}-${type}`}
          layout="keyIconValue"
          keyNode={
            <Tooltip
              content={`${label} · renderer:palette.${kind}s.${type}. ${RENDERER_PALETTE_ENTRY_KEY_TOOLTIP}`}
              maxWidthPx={260}
              contentClassName={`${UI_THEME_TOKENS.tooltip.bg} ${UI_THEME_TOKENS.tooltip.text}`}
              className="break-words"
            >
              <span className={`${UI_THEME_TOKENS.text.primary} break-words`}>
                {label}
              </span>
            </Tooltip>
          }
          typeNode={<MainPanelTypeIcon iconKey="ktv.type.color" />}
          valueNode={
            <RightAlignedValueCell>
              <Tooltip
                content={RENDERER_PALETTE_ENTRY_VALUE_TOOLTIP}
                maxWidthPx={260}
                contentClassName={`${UI_THEME_TOKENS.tooltip.bg} ${UI_THEME_TOKENS.tooltip.text}`}
                className="w-full"
              >
                <section className={UI_RESPONSIVE_CONTROL_VALUE_ROW_CLASSNAME}>
                  <PanelColorPicker
                    value={value || fallback}
                    aria-label={`${type} colour`}
                    onValueChange={nextColor => handleUpdatePaletteColor(kind, type, nextColor)}
                  />
                  <PlainTextInputEditor
                    ariaLabel={`${label} colour value`}
                    className={`${UI_RESPONSIVE_CONTROL_INLINE_FILL_CLASSNAME} ${uiPanelKeyValueInputClass} ${UI_THEME_TOKENS.text.primary}`}
                    value={value || ''}
                    onChange={(next) => handleUpdatePaletteColor(kind, type, next)}
                    placeholder={fallback}
                  />
                </section>
              </Tooltip>
            </RightAlignedValueCell>
          }
        />
      ))}
      </section>
    </>
  );
}
