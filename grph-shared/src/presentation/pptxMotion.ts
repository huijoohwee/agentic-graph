import type { SlideStepEffect, SlideTransition } from './slideSettings.js'

const TRANSITIONS: Record<SlideTransition, string> = {
  none: '', fade: '<p:fade/>', zoom: '<p:zoom dir="in"/>',
  wipe: '<p:wipe dir="l"/>', cover: '<p:cover dir="l"/>', split: '<p:split orient="vert" dir="out"/>',
  'slide-left': '<p:push dir="l"/>', 'slide-right': '<p:push dir="r"/>', 'slide-up': '<p:push dir="u"/>', 'slide-down': '<p:push dir="d"/>',
}

/** The transition into a slide, and the seconds after which it moves on by itself. */
export const transitionXml = (name: SlideTransition, advance = 0): string => TRANSITIONS[name] || advance
  ? `<p:transition spd="fast"${advance ? ` advTm="${Math.round(advance * 1_000)}"` : ''}>${TRANSITIONS[name]}</p:transition>` : ''

/** Something a click reveals: a whole shape, or one paragraph of a text shape. */
export type StepTarget = { step: number; shapeId: number; paragraph?: number; chart?: boolean; picture?: boolean; effect?: SlideStepEffect }
export type VideoTarget = { shapeId: number; autoplay: boolean; loop: boolean; muted: boolean }

/** PowerPoint's own number and variant for each entrance, so its animation pane names them correctly. */
export const STEP_PRESETS: Record<SlideStepEffect, readonly [id: number, subtype: number]> = { appear: [1, 0], fade: [10, 0], 'fly-in': [2, 4], wipe: [22, 8], zoom: [23, 16] }
const EFFECT_MILLISECONDS = 500

/** Reveal targets on click, in step order, with the effects the on-screen viewer plays. */
export const timingXml = (steps: readonly StepTarget[], videos: readonly VideoTarget[]): string => {
  if (steps.length === 0 && videos.length === 0) return ''
  let id = 2
  const next = (): number => { id += 1; return id }
  const start = (delay: string): string => `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>`
  const targetXml = (target: StepTarget): string => target.paragraph === undefined
    ? `<p:spTgt spid="${target.shapeId}"/>`
    : `<p:spTgt spid="${target.shapeId}"><p:txEl><p:pRg st="${target.paragraph}" end="${target.paragraph}"/></p:txEl></p:spTgt>`
  /** What moves while the target enters; `appear` only becomes visible. */
  const motion = (target: StepTarget): string => {
    const behaviour = (attributes = '', names = ''): string => `<p:cBhvr${attributes}><p:cTn id="${next()}" dur="${EFFECT_MILLISECONDS}" fill="hold"/><p:tgtEl>${targetXml(target)}</p:tgtEl>${names}</p:cBhvr>`
    const filter = (name: string): string => `<p:animEffect transition="in" filter="${name}">${behaviour()}</p:animEffect>`
    const change = (name: string, from: string, to: string): string => `<p:anim calcmode="lin" valueType="num">${behaviour(' additive="base"', `<p:attrNameLst><p:attrName>${name}</p:attrName></p:attrNameLst>`)}<p:tavLst><p:tav tm="0"><p:val>${from}</p:val></p:tav><p:tav tm="100000"><p:val>${to}</p:val></p:tav></p:tavLst></p:anim>`
    const word = (value: string): string => `<p:strVal val="${value}"/>`
    switch (target.effect) {
      case 'fade': return filter('fade')
      case 'wipe': return filter('wipe(left)')
      case 'fly-in': return change('ppt_x', word('#ppt_x'), word('#ppt_x')) + change('ppt_y', word('1+#ppt_h/2'), word('#ppt_y'))
      case 'zoom': return change('ppt_w', '<p:fltVal val="0"/>', word('#ppt_w')) + change('ppt_h', '<p:fltVal val="0"/>', word('#ppt_h'))
      default: return ''
    }
  }
  const presetXml = (target: StepTarget): string => { const [preset, subtype] = STEP_PRESETS[target.effect ?? 'appear']; return `presetID="${preset}" presetClass="entr" presetSubtype="${subtype}"` }
  const reveal = (target: StepTarget, first: boolean): string =>
    `<p:par><p:cTn id="${next()}" ${presetXml(target)} fill="hold"${target.picture ? '' : ' grpId="0"'} nodeType="${first ? 'clickEffect' : 'withEffect'}">${start('0')}<p:childTnLst><p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold">${start('0')}</p:cTn><p:tgtEl>${targetXml(target)}</p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>${motion(target)}</p:childTnLst></p:cTn></p:par>`
  const group = (startXml: string, content: () => string): string =>
    `<p:par><p:cTn id="${next()}" fill="hold">${startXml}<p:childTnLst><p:par><p:cTn id="${next()}" fill="hold">${start('0')}<p:childTnLst>${content()}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`
  const autoplay = videos.filter(video => video.autoplay)
  const play = autoplay.length === 0 ? '' : group('<p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst>', () => autoplay.map((video, index) =>
    `<p:par><p:cTn id="${next()}" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="${index === 0 ? 'afterEffect' : 'withEffect'}">${start('0')}<p:childTnLst><p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${next()}" fill="hold"/><p:tgtEl><p:spTgt spid="${video.shapeId}"/></p:tgtEl></p:cBhvr></p:cmd></p:childTnLst></p:cTn></p:par>`).join(''))
  const clicks = [...new Set(steps.map(target => target.step))].sort((a, b) => a - b).map(step =>
    group(start('indefinite'), () => steps.filter(target => target.step === step).map((target, index) => reveal(target, index === 0)).join(''))).join('')
  const condition = (event: string): string => `<p:cond evt="${event}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond>`
  const sequence = play || clicks
    ? `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${play}${clicks}</p:childTnLst></p:cTn><p:prevCondLst>${condition('onPrev')}</p:prevCondLst><p:nextCondLst>${condition('onNext')}</p:nextCondLst></p:seq>`
    : ''
  const media = videos.map(video =>
    `<p:video><p:cMediaNode vol="80000"${video.muted ? ' mute="1"' : ''}><p:cTn id="${next()}"${video.loop ? ' repeatCount="indefinite"' : ''} fill="hold" display="0">${start('indefinite')}</p:cTn><p:tgtEl><p:spTgt spid="${video.shapeId}"/></p:tgtEl></p:cMediaNode></p:video>`).join('')
  const builds = [...new Map(steps.filter(target => !target.picture).map(target => [target.shapeId, target])).values()].map(target =>
    target.chart ? `<p:bldGraphic spid="${target.shapeId}" grpId="0"><p:bldAsOne/></p:bldGraphic>`
      : `<p:bldP spid="${target.shapeId}" grpId="0"${target.paragraph === undefined ? ' animBg="1"' : ' build="p"'}/>`).join('')
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>${sequence}${media}</p:childTnLst></p:cTn></p:par></p:tnLst>${builds ? `<p:bldLst>${builds}</p:bldLst>` : ''}</p:timing>`
}
