import { useEffect, useMemo, useRef, useState } from 'react'

type BgMode = 'black' | 'image' | 'video'
interface Provider { id: string; anonymous: boolean; creditsPerMinute: number }
interface Voice { id: string; name: string; description: string }
interface Project { id: string; duration: number; bgType: 'image' | 'video' }
interface Job { status: 'queued' | 'running' | 'done' | 'error'; progress: number; step: string; error?: string; result?: Record<string, unknown> }
interface Last { provider: string; voiceId: string; voiceName: string; bgMode: BgMode; projectId: string }

const PROVIDER_LABEL: Record<string, string> = { elevenlabs: 'ElevenLabs', dsp: 'Simple effects', seedvc: 'Seed-VC' }
const PREVIEW_SECONDS = 20
const LAST_KEY = 'avs:last'

// localStorage can throw (private mode, blocked storage); the app works without it.
function loadLast(): Last | null {
  try { return JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') } catch { return null }
}
function saveLast(l: Last) {
  try { localStorage.setItem(LAST_KEY, JSON.stringify(l)) } catch { /* not persisted */ }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init)
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`)
  return body as T
}
const post = <T,>(path: string, body: unknown) =>
  api<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** Follow a job over SSE until it finishes. */
function watchJob(jobId: string, onUpdate: (j: Job) => void): Promise<Job> {
  return new Promise((resolve) => {
    const es = new EventSource(`/api/jobs/${jobId}/events`)
    es.onmessage = (e) => {
      const j = JSON.parse(e.data) as Job
      onUpdate(j)
      if (j.status === 'done' || j.status === 'error') { es.close(); resolve(j) }
    }
    es.onerror = () => { // dropped connection (phone slept): fall back to one status read
      es.close()
      api<Job>(`/jobs/${jobId}`).then((j) => { onUpdate(j); if (j.status === 'done' || j.status === 'error') resolve(j); else resolve(watchJob(jobId, onUpdate)) })
        .catch(() => resolve({ status: 'error', progress: 0, step: '', error: 'Lost contact with the server.' }))
    }
  })
}

/** multipart upload with progress (fetch has no upload progress). */
function upload(form: FormData, onProgress: (pct: number) => void): Promise<Project> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/projects')
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((100 * e.loaded) / e.total)) }
    xhr.onload = () => {
      let body: { error?: string } & Partial<Project> = {}
      try { body = JSON.parse(xhr.responseText) } catch { /* empty */ }
      if (xhr.status === 201) resolve(body as Project)
      else reject(new Error(body.error ?? `Upload failed (${xhr.status})`))
    }
    xhr.onerror = () => reject(new Error('Upload failed: lost contact with the server.'))
    xhr.send(form)
  })
}

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const fmtCredits = (n: number) => (n === 0 ? 'free' : `≈ ${n.toLocaleString()} credits`)

function PlayIcon({ playing }: { playing: boolean }) {
  return playing
    ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></svg>
    : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" /></svg>
}

function DspWarning() {
  return <p className="note" role="note"><strong>Light disguise, not anonymous.</strong> Simple effects keep your accent, rhythm and habits, and can be partly reversed. Use an AI voice to stay unrecognizable.</p>
}

export default function App() {
  const [last, setLast] = useState(loadLast)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [error, setError] = useState('')

  // Step 1
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const [bgMode, setBgMode] = useState<BgMode>(last?.bgMode ?? 'black')
  const [bgFile, setBgFile] = useState<File | null>(null)
  const [uploadPct, setUploadPct] = useState<number | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const bgPreview = useMemo(() => (bgFile ? URL.createObjectURL(bgFile) : ''), [bgFile])
  useEffect(() => () => { if (bgPreview) URL.revokeObjectURL(bgPreview) }, [bgPreview])

  // Step 2
  const [providers, setProviders] = useState<Provider[]>([])
  const [provider, setProvider] = useState(last?.provider ?? '')
  const [voices, setVoices] = useState<Voice[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [previewJob, setPreviewJob] = useState<Job | null>(null)
  const [voiceId, setVoiceId] = useState('')
  const [playing, setPlaying] = useState('')
  const audioRef = useRef<HTMLAudioElement | null>(null)

  // Step 3
  const [roomTone, setRoomTone] = useState(false)
  const [cleanup, setCleanup] = useState(true)
  const [keepOriginals, setKeepOriginals] = useState(false)
  const [estimate, setEstimate] = useState<{ minutes: number; credits: number } | null>(null)
  const [renderJob, setRenderJob] = useState<Job | null>(null)
  const [originalsDeleted, setOriginalsDeleted] = useState(false)

  const prov = providers.find((p) => p.id === provider)

  useEffect(() => {
    api<{ default: string; providers: Provider[] }>('/providers').then((r) => {
      setProviders(r.providers)
      setProvider((cur) => (cur && r.providers.some((p) => p.id === cur) ? cur : r.default))
    }).catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    if (!provider) return
    api<{ voices: Voice[] }>(`/voices?provider=${provider}`).then((r) => {
      setVoices(r.voices)
      // Default preview set: last-used voice first, then fill to 3 (previews cost credits on paid providers).
      const ids = r.voices.map((v) => v.id)
      const first = last && last.provider === provider && ids.includes(last.voiceId) ? [last.voiceId] : []
      setPicked([...first, ...ids.filter((i) => !first.includes(i))].slice(0, 3))
    }).catch((e) => setError(e.message))
  }, [provider, last])

  useEffect(() => {
    if (step !== 3 || !project || !provider) return
    api<{ minutes: number; credits: number }>(`/projects/${project.id}/estimate?provider=${provider}`).then(setEstimate).catch(() => setEstimate(null))
  }, [step, project, provider])

  const stopAudio = () => { audioRef.current?.pause(); setPlaying('') }
  function togglePlay(key: string, url: string) {
    if (playing === key) return stopAudio()
    audioRef.current?.pause()
    const a = new Audio(url)
    a.onended = () => setPlaying('')
    audioRef.current = a
    a.play().then(() => setPlaying(key)).catch(() => setError('This browser could not play the clip.'))
  }

  async function doUpload(sameAsLast: boolean) {
    if (!audioFile) return
    setError(''); setUploadPct(0)
    const form = new FormData()
    form.append('audio', audioFile)
    if (sameAsLast && last && last.bgMode !== 'black') form.append('bgFrom', last.projectId)
    else {
      form.append('bgType', sameAsLast && last ? last.bgMode : bgMode)
      if (!sameAsLast && bgMode !== 'black' && bgFile) form.append('background', bgFile)
    }
    try {
      const p = await upload(form, setUploadPct)
      setProject(p)
      if (sameAsLast && last) {
        setProvider(last.provider); setVoiceId(last.voiceId); setBgMode(last.bgMode)
        setStep(3)
      } else setStep(2)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setUploadPct(null)
    }
  }

  async function makePreviews() {
    if (!project) return
    setError(''); setVoiceId(''); stopAudio()
    try {
      const { jobId } = await post<{ jobId: string }>(`/projects/${project.id}/previews`, { provider, voiceIds: picked })
      setPreviewJob({ status: 'queued', progress: 0, step: 'Queued' })
      const j = await watchJob(jobId, setPreviewJob)
      if (j.status === 'error') setError(j.error ?? 'Previews failed.')
    } catch (e) { setError((e as Error).message) }
  }

  async function render() {
    if (!project) return
    setError(''); stopAudio()
    try {
      const { jobId } = await post<{ jobId: string }>(`/projects/${project.id}/render`, { provider, voiceId, roomTone, cleanup, keepOriginals })
      setRenderJob({ status: 'queued', progress: 0, step: 'Queued' })
      const j = await watchJob(jobId, setRenderJob)
      if (j.status === 'error') setError(j.error ?? 'Render failed.')
      else {
        setOriginalsDeleted(!keepOriginals)
        const name = voices.find((v) => v.id === voiceId)?.name ?? voiceId
        // Each project holds its own copy of the background, so the newest one is what "same as last time" reuses.
        const next = { provider, voiceId, voiceName: name, bgMode, projectId: project.id }
        saveLast(next)
        setLast(next)
      }
    } catch (e) { setError((e as Error).message) }
  }

  async function deleteOriginals() {
    if (!project) return
    try { await api(`/projects/${project.id}/originals`, { method: 'DELETE' }); setOriginalsDeleted(true) } catch (e) { setError((e as Error).message) }
  }

  function startOver() {
    stopAudio()
    setStep(1); setProject(null); setAudioFile(null); setBgFile(null); setPreviewJob(null); setVoiceId('')
    setRenderJob(null); setEstimate(null); setOriginalsDeleted(false); setError('')
  }

  const previews = (previewJob?.status === 'done' ? previewJob.result : undefined) as
    { original: string; files: Record<string, string>; errors: Record<string, string> } | undefined
  const previewBusy = previewJob?.status === 'queued' || previewJob?.status === 'running'
  const rendering = renderJob?.status === 'queued' || renderJob?.status === 'running'
  const rendered = renderJob?.status === 'done' ? (renderJob.result as { file: string }) : undefined
  const previewCredits = prov ? Math.ceil((Math.min(PREVIEW_SECONDS, project?.duration ?? PREVIEW_SECONDS) / 60) * prov.creditsPerMinute * picked.length) : 0
  const voiceName = voices.find((v) => v.id === voiceId)?.name ?? (last?.voiceId === voiceId ? last.voiceName : voiceId)
  const needsBgFile = bgMode !== 'black' && !bgFile
  const fileUrl = (name: string) => `/api/files/${project?.id}/${name}`

  // The one primary action for the current step, pinned in the thumb zone on phones.
  let action: { label: string; onClick: () => void; disabled?: boolean; hint?: string } | null = null
  if (step === 1) action = { label: uploadPct !== null ? `Uploading… ${uploadPct}%` : 'Continue', onClick: () => doUpload(false), disabled: !audioFile || needsBgFile || uploadPct !== null, hint: !audioFile ? 'Choose a recording first' : needsBgFile ? 'Choose a background file, or use a black screen' : undefined }
  else if (step === 2 && !previews) action = { label: previewBusy ? previewJob!.step : `Generate ${picked.length} preview${picked.length === 1 ? '' : 's'}`, onClick: makePreviews, disabled: previewBusy || picked.length === 0, hint: prov ? `20-second clips · ${fmtCredits(previewCredits)}` : undefined }
  else if (step === 2) action = { label: voiceId ? `Use ${voiceName}` : 'Pick a voice', onClick: () => setStep(3), disabled: !voiceId }
  else if (step === 3 && !rendered) action = { label: rendering ? 'Rendering…' : 'Render video', onClick: render, disabled: rendering || !voiceId, hint: estimate ? `${fmtTime(project?.duration ?? 0)} of audio · ${fmtCredits(estimate.credits)}` : undefined }

  return (
    <main>
      <header>
        <h1>Anon Voice Studio</h1>
        <p>Your words, in a voice that isn't yours.</p>
      </header>

      {error && <p className="note error" role="alert">{error}</p>}

      <section className={`step ${step > 1 ? 'done' : ''}`} aria-labelledby="s1">
        <div className="step-head">
          <span className="step-num">01</span><h2 id="s1">Recording</h2>
          {step > 1 && !rendering && <button className="edit" onClick={startOver}>Change</button>}
        </div>
        {step > 1 && <p className="summary">{audioFile?.name} · <span className="mono">{fmtTime(project?.duration ?? 0)}</span> · {bgMode === 'black' ? 'black screen' : bgMode === 'image' ? 'still image' : 'gameplay video'}</p>}
        <div className="step-body">
          <label className={`drop ${audioFile ? 'filled' : ''}`}>
            <input type="file" accept="audio/*,video/webm,video/mp4,video/3gpp,.m4a,.mp3,.wav,.webm,.aac,.amr,.ogg,.opus,.flac,.3gp,.mp4" onChange={(e) => setAudioFile(e.target.files?.[0] ?? null)} aria-label="Voice recording" />
            <strong>{audioFile ? audioFile.name : 'Choose a voice recording'}</strong>
            <span>{audioFile ? `${(audioFile.size / 1048576).toFixed(1)} MB · tap to change` : 'm4a, mp3, wav or webm, from your phone or computer'}</span>
          </label>

          {last && audioFile && (
            <div className="stack">
              <button className="btn quiet" onClick={() => doUpload(true)} disabled={uploadPct !== null}>
                Same as last time: {last.voiceName}, {last.bgMode === 'black' ? 'black screen' : last.bgMode === 'image' ? 'same image' : 'same gameplay'}
              </button>
            </div>
          )}

          <span className="label">Background</span>
          <div className="seg" role="group" aria-label="Background type">
            {(['black', 'image', 'video'] as const).map((m) => (
              <button key={m} aria-pressed={bgMode === m} onClick={() => { setBgMode(m); setBgFile(null) }}>
                {m === 'black' ? 'Black screen' : m === 'image' ? 'Still image' : 'Gameplay'}
              </button>
            ))}
          </div>
          {bgMode !== 'black' && (
            <>
              <label className={`drop ${bgFile ? 'filled' : ''}`} style={{ marginTop: 12, minHeight: 88 }}>
                <input key={bgMode} type="file" accept={bgMode === 'image' ? 'image/*' : 'video/*'} onChange={(e) => setBgFile(e.target.files?.[0] ?? null)} aria-label={bgMode === 'image' ? 'Background image' : 'Gameplay video'} />
                <strong>{bgFile ? bgFile.name : bgMode === 'image' ? 'Choose an image' : 'Choose a gameplay clip'}</strong>
                <span>{bgMode === 'video' ? 'Loops for the whole video; its sound is dropped' : 'Fitted to 1920×1080'}</span>
              </label>
              {bgFile && (bgMode === 'image'
                ? <img className="thumb" src={bgPreview} alt="Background preview" />
                : <video className="thumb" src={bgPreview} muted playsInline loop autoPlay aria-label="Gameplay preview" />)}
            </>
          )}
        </div>
      </section>

      <section className={`step ${step < 2 ? 'locked' : step > 2 ? 'done' : ''}`} aria-labelledby="s2">
        <div className="step-head">
          <span className="step-num">02</span><h2 id="s2">Voice</h2>
          {step > 2 && !rendering && !rendered && <button className="edit" onClick={() => setStep(2)}>Change</button>}
        </div>
        {step > 2 && <p className="summary">{voiceName} · {PROVIDER_LABEL[provider] ?? provider}</p>}
        {step === 2 && (
          <div className="step-body">
            <div className="seg" role="group" aria-label="Voice engine">
              {providers.map((p) => (
                <button key={p.id} aria-pressed={provider === p.id} disabled={previewBusy} onClick={() => { setProvider(p.id); setVoices([]); setPicked([]); setPreviewJob(null); setVoiceId('') }}>{PROVIDER_LABEL[p.id] ?? p.id}</button>
              ))}
            </div>
            {prov && !prov.anonymous && <DspWarning />}

            {!previews && (
              <>
                <span className="label">Voices to preview</span>
                <div className="chips">
                  {voices.map((v) => (
                    <button key={v.id} className="chip" aria-pressed={picked.includes(v.id)} disabled={previewBusy}
                      onClick={() => setPicked((cur) => (cur.includes(v.id) ? cur.filter((x) => x !== v.id) : [...cur, v.id]))}>{v.name}</button>
                  ))}
                </div>
              </>
            )}

            {previewBusy && <Progress job={previewJob!} />}

            {previews && (
              <div className="cards" role="radiogroup" aria-label="Choose a voice">
                <div className="card original">
                  <button className="play" aria-label="Play your original voice" onClick={() => togglePlay('original', fileUrl(previews.original))}><PlayIcon playing={playing === 'original'} /></button>
                  <div className="text"><div className="name">Original</div><div className="desc">Your real voice, for comparison only</div></div>
                </div>
                {voices.filter((v) => previews.files[v.id] || previews.errors[v.id]).map((v) => {
                  const ok = Boolean(previews.files[v.id])
                  return (
                    <div key={v.id} className={`card ${ok ? '' : 'failed'}`} role="radio" aria-checked={voiceId === v.id} tabIndex={ok ? 0 : -1}
                      onClick={() => ok && setVoiceId(v.id)} onKeyDown={(e) => { if (ok && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setVoiceId(v.id) } }}>
                      {ok && <button className="play" aria-label={`Play ${v.name}`} onClick={(e) => { e.stopPropagation(); togglePlay(v.id, fileUrl(previews.files[v.id])) }}><PlayIcon playing={playing === v.id} /></button>}
                      <div className="text"><div className="name">{v.name}</div><div className="desc">{ok ? v.description : previews.errors[v.id]}</div></div>
                      {voiceId === v.id && <span className="check" aria-hidden="true">✓</span>}
                    </div>
                  )
                })}
                <button className="btn quiet" onClick={() => { setPreviewJob(null); setVoiceId('') }}>Try other voices</button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className={`step ${step < 3 ? 'locked' : ''}`} aria-labelledby="s3">
        <div className="step-head"><span className="step-num">03</span><h2 id="s3">Video</h2></div>
        {step === 3 && (
          <div className="step-body">
            {prov && !prov.anonymous && <DspWarning />}
            {!rendered && !rendering && (
              <>
                <label className="toggle"><span>Clean up audio<small>Remove hum and hiss, even out the level</small></span><input type="checkbox" checked={cleanup} onChange={(e) => setCleanup(e.target.checked)} /></label>
                <label className="toggle"><span>Room tone<small>A faint background hush so the voice sounds less sterile</small></span><input type="checkbox" checked={roomTone} onChange={(e) => setRoomTone(e.target.checked)} /></label>
                <label className="toggle"><span>Keep my original recording<small>Off: it is deleted as soon as the video is ready</small></span><input type="checkbox" checked={keepOriginals} onChange={(e) => setKeepOriginals(e.target.checked)} /></label>
                {estimate && estimate.credits > 0 && (
                  <p className="note cost">This uses about <span className="mono">{estimate.credits.toLocaleString()}</span> ElevenLabs credits (<span className="mono">{estimate.minutes}</span> min of audio).</p>
                )}
              </>
            )}
            {rendering && <Progress job={renderJob!} />}
            {rendered && project && (
              <>
                <video className="result" src={fileUrl(rendered.file)} controls playsInline />
                <div className="stack">
                  <a className="btn" href={`${fileUrl(rendered.file)}?download=1`} download>Download MP4</a>
                  {originalsDeleted
                    ? <p className="summary">Your original recording has been deleted from this computer.</p>
                    : <button className="btn quiet" onClick={deleteOriginals}>Delete originals</button>}
                  <button className="btn quiet" onClick={startOver}>Make another</button>
                </div>
              </>
            )}
          </div>
        )}
      </section>

      {action && (
        <div className="actionbar">
          <div>
            <button className="btn" onClick={action.onClick} disabled={action.disabled}>{action.label}</button>
            {action.hint && <p className="hint">{action.hint}</p>}
          </div>
        </div>
      )}
    </main>
  )
}

function Progress({ job }: { job: Job }) {
  return (
    <div className="progress" role="status" aria-live="polite">
      <div className="row"><span>{job.step}</span><span className="mono">{Math.round(job.progress)}%</span></div>
      <div className="bar"><div style={{ width: `${job.progress}%` }} /></div>
    </div>
  )
}
