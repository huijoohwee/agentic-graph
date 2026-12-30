import type { SlideTransition } from './slideSettings.js'

const TRANSITIONS: Record<SlideTransition, string> = {
  none: '', fade: '<p:fade/>', zoom: '<p:zoom dir="in"/>',
  'slide-left': '<p:push dir="l"/>', 'slide-right': '<p:push dir="r"/>', 'slide-up': '<p:push dir="u"/>', 'slide-down': '<p:push dir="d"/>',
}

export const transitionXml = (name: SlideTransition): string => TRANSITIONS[name] ? `<p:transition spd="fast">${TRANSITIONS[name]}</p:transition>` : ''

/** Something a click reveals: a whole shape, or one paragraph of a text shape. */
export type StepTarget = { step: number; shapeId: number; paragraph?: number; chart?: boolean; picture?: boolean }
export type VideoTarget = { shapeId: number; autoplay: boolean; loop: boolean; muted: boolean }

/** Reveal targets on click, in step order, with a plain appear effect: the same behaviour as the on-screen viewer. */
export const timingXml = (steps: readonly StepTarget[], videos: readonly VideoTarget[]): string => {
  if (steps.length === 0 && videos.length === 0) return ''
  let id = 2
  const next = (): number => { id += 1; return id }
  const start = (delay: string): string => `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>`
  const targetXml = (target: StepTarget): string => target.paragraph === undefined
    ? `<p:spTgt spid="${target.shapeId}"/>`
    : `<p:spTgt spid="${target.shapeId}"><p:txEl><p:pRg st="${target.paragraph}" end="${target.paragraph}"/></p:txEl></p:spTgt>`
  const reveal = (target: StepTarget, first: boolean): string =>
    `<p:par><p:cTn id="${next()}" presetID="1" presetClass="entr" presetSubtype="0" fill="hold"${target.picture ? '' : ' grpId="0"'} nodeType="${first ? 'clickEffect' : 'withEffect'}">${start('0')}<p:childTnLst><p:set><p:cBhvr><p:cTn id="${next()}" dur="1" fill="hold">${start('0')}</p:cTn><p:tgtEl>${targetXml(target)}</p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst></p:cTn></p:par>`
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
