import { SettingsSectionHeader } from 'agentic-design-system/react/panels'
import { PanelSelect, PanelTextarea } from '@/lib/ui/panelFormControls'
import React from 'react'
import { readVoiceStudioBrowserCapabilities, speakBrowserText, stopBrowserSpeech } from '@/features/voice-studio/voiceStudioBrowserRuntime'
import { requestVoiceStudioLaunch } from '@/features/voice-studio/voiceStudioInvocation'
import { VOICE_STUDIO_COMMAND, VOICE_STUDIO_ROUTES } from '@/features/voice-studio/voiceStudioContract'
import { buildPreviewNarration, localPreviewVoices, PREVIEW_NARRATION_LIMIT } from './previewContext'

export default function PreviewVoicePanel({ documentText, selectionText }: { documentText: string; selectionText: string }) {
  const excerpt = React.useMemo(() => buildPreviewNarration(documentText), [documentText])
  const [text, setText] = React.useState(excerpt.text)
  const [voices, setVoices] = React.useState<SpeechSynthesisVoice[]>([])
  const [voiceId, setVoiceId] = React.useState('')
  const [status, setStatus] = React.useState('Ready to audition the current document excerpt.')
  const [speaking, setSpeaking] = React.useState(false)
  const generation = React.useRef(0), ownsSpeech = React.useRef(false)
  const capable = readVoiceStudioBrowserCapabilities().speechSynthesis
  const language = typeof document === 'undefined' ? '' : (document.documentElement.lang || navigator.language).split('-')[0]
  const selectedVoice = voices.find(voice => voice.voiceURI === voiceId) || voices.find(voice => voice.lang.split('-')[0] === language) || voices[0]
  React.useEffect(() => {
    generation.current += 1
    if (ownsSpeech.current) stopBrowserSpeech()
    ownsSpeech.current = false
    setSpeaking(false)
    setText(excerpt.text)
    setStatus('Ready to audition the current document excerpt.')
  }, [excerpt])
  React.useEffect(() => {
    const synthesis = window.speechSynthesis
    if (!synthesis) return
    const update = () => setVoices(localPreviewVoices(synthesis.getVoices()))
    update()
    synthesis.addEventListener('voiceschanged', update)
    return () => { synthesis.removeEventListener('voiceschanged', update); generation.current += 1; if (ownsSpeech.current) stopBrowserSpeech() }
  }, [])
  const stop = () => {
    generation.current += 1
    if (ownsSpeech.current) stopBrowserSpeech()
    ownsSpeech.current = false
    setSpeaking(false)
    setStatus('Preview stopped.')
  }
  const play = () => {
    const voice = selectedVoice
    if (!voice || !text.trim()) return
    const id = ++generation.current
    const finish = (message: string) => { if (generation.current === id) { ownsSpeech.current = false; setSpeaking(false); setStatus(message) } }
    ownsSpeech.current = true
    setSpeaking(true)
    setStatus('Playing local voice preview…')
    if (!speakBrowserText({ text, language: voice.lang, voice, onEnd: () => finish('Preview complete.'), onError: () => finish('Voice preview failed. Try another local voice.') })) finish('Voice preview is unavailable.')
  }
  return <section className="grid min-w-0 gap-[var(--agentic-menu-gap)]" aria-label="AI Voice Studio preview">
    <SettingsSectionHeader headingAs="h3" title="AI Voice Studio" />
    <p className="agentic-panel-section-description">Audition text from this document with an installed local voice.</p>
    <nav className="agentic-panel-section-content flex flex-wrap gap-[var(--agentic-menu-gap)]" aria-label="Voice preview source">
      <button type="button" className="agentic-toolbar-item" onClick={() => { stop(); setText(excerpt.text) }}>Use document excerpt</button>
      <button type="button" className="agentic-toolbar-item" disabled={!selectionText.trim()} onClick={() => { stop(); setText(selectionText.slice(0, PREVIEW_NARRATION_LIMIT)) }}>Use selected item text</button>
    </nav>
    <label className="agentic-panel-section-content grid gap-[var(--agentic-menu-gap)]">Preview text<PanelTextarea className="min-h-32 w-full" maxLength={PREVIEW_NARRATION_LIMIT} value={text} onChange={event => { stop(); setText(event.target.value) }} /></label>
    <p className="agentic-panel-section-description">{text.length}/{PREVIEW_NARRATION_LIMIT} characters{excerpt.truncated ? ' · Document excerpt is shortened.' : '.'} Edits stay in this preview.</p>
    <label className="agentic-panel-section-content grid gap-[var(--agentic-menu-gap)]">Local preview voice<PanelSelect className="w-full" value={selectedVoice?.voiceURI || ''} disabled={!voices.length} onValueChange={value => { stop(); setVoiceId(value) }}>
      {!voices.length ? <option value="">No installed local voice available</option> : voices.map(voice => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>)}
    </PanelSelect></label>
    {!capable || !voices.length ? <p className="agentic-panel-section-description" role="status">Local voice playback is unavailable in this browser. You can still prepare the preview text.</p> : null}
    <nav className="agentic-panel-section-content flex flex-wrap gap-[var(--agentic-menu-gap)]" aria-label="Voice preview controls">
      <button type="button" className="agentic-toolbar-item" disabled={!capable || !voices.length || !text.trim() || speaking} onClick={play}>Play preview</button>
      <button type="button" className="agentic-toolbar-item" disabled={!speaking} onClick={stop}>Stop preview</button>
      <button type="button" className="agentic-toolbar-item" onClick={() => { stop(); requestVoiceStudioLaunch({ command: VOICE_STUDIO_COMMAND, ...VOICE_STUDIO_ROUTES.create, prompt: text }) }}>Open full AI Voice Studio</button>
    </nav>
    <p className="agentic-panel-section-description" role="status">{status}</p>
  </section>
}
