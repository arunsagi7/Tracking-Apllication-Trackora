import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Maximize2, Minimize2, Monitor, PhoneOff, X } from 'lucide-react'
import type { AudioTrack, Track, VideoTrack } from 'livekit-client'
import { getAvatarUrl } from './avatarUtils'
import type { CallParticipant } from './CosmosCallSection'
import { CamSlashIcon, HandSvgIcon, MicActiveIcon, MicSlashIcon, ScreenIcon } from './CosmosIcons'

interface AttachableTrack {
  attach: (el: HTMLMediaElement) => HTMLMediaElement
  detach: (el?: HTMLMediaElement) => HTMLMediaElement[]
}

function isAttachable(track: unknown): track is AttachableTrack {
  return Boolean(track && typeof track === 'object' && 'attach' in track && typeof (track as AttachableTrack).attach === 'function')
}

function extractStream(stream?: MediaStream | null, track?: Track | VideoTrack | MediaStreamTrack | MediaStream | null): MediaStream | null {
  if (stream instanceof MediaStream) return stream
  if (track instanceof MediaStream) return track
  if (track instanceof MediaStreamTrack) return new MediaStream([track])
  if (track && typeof track === 'object' && 'mediaStreamTrack' in track) {
    const mst = (track as { mediaStreamTrack?: MediaStreamTrack }).mediaStreamTrack
    if (mst) return new MediaStream([mst])
  }
  return null
}

function CornerParticipantTile({
  participant,
  localCameraStream,
  localCameraTrack,
  isFullScreen,
}: {
  participant: CallParticipant
  localCameraStream?: MediaStream | null
  localCameraTrack?: VideoTrack | MediaStreamTrack | null
  isFullScreen: boolean
}) {
  const vidRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const el = vidRef.current
    if (!el || !participant.isCameraOn) return
    el.muted = true
    el.defaultMuted = true
    el.playsInline = true
    const track = participant.isLocal ? localCameraTrack : participant.videoTrack
    const stream = participant.isLocal ? localCameraStream : participant.videoStream

    if (isAttachable(track)) {
      try {
        track.attach(el)
      } catch {
        /* ignore */
      }
      return () => {
        try {
          track.detach(el)
        } catch {
          /* ignore */
        }
        el.srcObject = null
      }
    }
    if (stream instanceof MediaStream) {
      el.srcObject = stream
      void el.play().catch(() => {})
      return () => {
        el.srcObject = null
      }
    }
  }, [participant.isCameraOn, participant.isLocal, participant.videoStream, participant.videoTrack, localCameraStream, localCameraTrack])

  // Voices are played once by the office page (always mounted), not by each tile: no silence, no echo.
  const showVideo =
    participant.isCameraOn &&
    !participant.isAway &&
    (participant.isLocal ? Boolean(localCameraStream || localCameraTrack) : Boolean(participant.videoStream || participant.videoTrack))

  return (
    <div
      style={{
        width: isFullScreen ? 120 : 84,
        height: isFullScreen ? 96 : 64,
        borderRadius: 10,
        backgroundColor: '#111526',
        border: '1.5px solid rgba(255, 255, 255, 0.25)',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.65)',
        position: 'relative',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {showVideo ? (
        <video
          ref={vidRef}
          autoPlay
          playsInline
          muted
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transform: participant.isLocal ? 'scaleX(-1)' : 'none',
          }}
        />
      ) : (
        <img
          src={getAvatarUrl({ name: participant.name, avatar_seed: participant.avatarSeed })}
          alt={participant.name}
          style={{ width: isFullScreen ? 54 : 38, height: isFullScreen ? 54 : 38, borderRadius: '50%', objectFit: 'cover', backgroundColor: '#f8fafc', border: '2px solid #ffffff' }}
        />
      )}
      <div
        style={{
          position: 'absolute',
          left: 4,
          bottom: 4,
          right: 4,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: 'rgba(15, 23, 42, 0.88)',
          borderRadius: 4,
          padding: '2px 5px',
        }}
      >
        <span style={{ fontSize: isFullScreen ? 11 : 9, fontWeight: 700, color: '#ffffff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: isFullScreen ? 75 : 48 }}>
          {participant.name}
        </span>
        {participant.isMuted ? (
          <MicSlashIcon size={isFullScreen ? 11 : 9} color="#ef4444" />
        ) : (
          <div style={{ width: 5, height: 5, borderRadius: '50%', backgroundColor: '#10b981' }} />
        )}
      </div>
    </div>
  )
}

export interface CosmosPipCardProps {
  userName: string
  userAvatarSeed: string
  isCameraOff: boolean
  isMuted: boolean
  isScreenSharing: boolean
  isLocalPresenter?: boolean
  presenterName?: string
  isHandRaised: boolean
  cameraStream?: MediaStream | null
  screenStream?: MediaStream | null
  activeScreenTrack?: Track | VideoTrack | MediaStreamTrack | MediaStream | null
  videoStream?: MediaStream | null
  videoTrack?: VideoTrack | MediaStreamTrack | null
  audioTrack?: AudioTrack | MediaStreamTrack | null
  participants?: CallParticipant[]
  onToggleMute: () => void
  onToggleCamera: () => void
  onToggleScreenShare: () => void
  onToggleHand: () => void
  onExpandToCall?: () => void
  onClose?: () => void
  onPopOutPip?: () => void
  isPoppedOut?: boolean
  onLeave?: () => void
  spaceName?: string
}

export function CosmosPipCard({
  userName,
  userAvatarSeed,
  isCameraOff,
  isMuted,
  isScreenSharing,
  isLocalPresenter = false,
  presenterName,
  isHandRaised,
  cameraStream,
  screenStream,
  activeScreenTrack,
  videoStream,
  videoTrack,
  participants,
  onToggleMute,
  onToggleCamera,
  onToggleScreenShare,
  onToggleHand,
  onExpandToCall,
  onClose,
  onPopOutPip,
  isPoppedOut = false,
  onLeave,
  spaceName = 'Virtual Office',
}: CosmosPipCardProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [isMinimized, setIsMinimized] = useState(false)
  const [isFullScreen, setIsFullScreen] = useState(false)
  const [showSelfPreview, setShowSelfPreview] = useState(false)

  const effectiveParticipants: CallParticipant[] =
    participants && participants.length > 0
      ? participants
      : [{ id: 'local', name: userName || 'You', isLocal: true, isCameraOn: !isCameraOff, isMuted, avatarSeed: userAvatarSeed, videoStream: cameraStream || videoStream, videoTrack }]

  const toggleFullScreen = async () => {
    const el = containerRef.current || document.documentElement
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen()
        setIsFullScreen(true)
      } else {
        await document.exitFullscreen()
        setIsFullScreen(false)
      }
    } catch {
      setIsFullScreen((prev) => !prev)
    }
  }

  useEffect(() => {
    const handleFsChange = () => setIsFullScreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', handleFsChange)
    return () => document.removeEventListener('fullscreenchange', handleFsChange)
  }, [])

  useEffect(() => {
    const videoEl = videoRef.current
    if (!videoEl) return
    videoEl.muted = true
    videoEl.defaultMuted = true
    videoEl.playsInline = true

    if (isScreenSharing && (screenStream || activeScreenTrack)) {
      if (isAttachable(activeScreenTrack)) {
        try {
          activeScreenTrack.attach(videoEl)
          void videoEl.play().catch(() => {})
        } catch {
          /* ignore */
        }
        return () => {
          try {
            activeScreenTrack.detach(videoEl)
          } catch {
            /* ignore */
          }
          videoEl.srcObject = null
        }
      }
      const stream = extractStream(screenStream, activeScreenTrack)
      if (stream) {
        videoEl.srcObject = stream
        void videoEl.play().catch(() => {})
        return () => {
          videoEl.srcObject = null
        }
      }
    }

    if (!isCameraOff && (cameraStream || videoStream || videoTrack)) {
      if (isAttachable(videoTrack)) {
        try {
          videoTrack.attach(videoEl)
        } catch {
          /* ignore */
        }
        return () => {
          try {
            videoTrack.detach(videoEl)
          } catch {
            /* ignore */
          }
        }
      }
      const stream = extractStream(cameraStream || videoStream, videoTrack)
      if (stream) {
        videoEl.srcObject = stream
        void videoEl.play().catch(() => {})
        return () => {
          videoEl.srcObject = null
        }
      }
    }

    videoEl.srcObject = null
  }, [isScreenSharing, screenStream, activeScreenTrack, isCameraOff, cameraStream, videoStream, videoTrack, showSelfPreview])

  const shouldShowSelfPreview = isScreenSharing ? showSelfPreview : false
  const viewerShareLocked = isScreenSharing && !isLocalPresenter
  const screenBtnTitle = isLocalPresenter
    ? 'Stop sharing'
    : viewerShareLocked
      ? `Only ${presenterName || 'the presenter'} can stop presenting`
      : 'Share screen'

  return (
    <div
      ref={containerRef}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: isFullScreen ? 'fixed' : isPoppedOut ? 'relative' : 'absolute',
        top: isFullScreen ? 0 : 'auto',
        left: isFullScreen ? 0 : 'auto',
        right: isFullScreen ? 0 : isPoppedOut ? 'auto' : 24,
        bottom: isFullScreen ? 0 : isPoppedOut ? 'auto' : 24,
        width: isFullScreen ? '100vw' : isPoppedOut ? '100%' : isScreenSharing ? 460 : 320,
        height: isFullScreen ? '100vh' : isPoppedOut ? '100%' : 'auto',
        backgroundColor: '#0c0d19',
        border: isFullScreen || isPoppedOut ? 'none' : '1.5px solid #22293e',
        borderRadius: isFullScreen || isPoppedOut ? 0 : 14,
        boxShadow: isFullScreen || isPoppedOut ? 'none' : '0 16px 40px rgba(0, 0, 0, 0.45)',
        overflow: 'hidden',
        zIndex: isFullScreen ? 9999 : 40,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        style={{
          height: 34,
          backgroundColor: '#111526',
          borderBottom: '1px solid #1e2438',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 14px',
          userSelect: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#94a3b8', fontSize: 11, fontWeight: 600 }}>
          <span>{isScreenSharing ? '🖥️' : '📺'}</span>
          <span style={{ color: '#e2e8f0' }}>
            {isScreenSharing ? (isLocalPresenter ? 'You are presenting' : `${presenterName || 'Teammate'} is presenting`) : spaceName}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {onPopOutPip && !isFullScreen && (
            <button type="button" onClick={onPopOutPip} title={isPoppedOut ? 'Bring back' : 'Pop out PiP'} style={{ background: 'none', border: 'none', cursor: 'pointer', color: isPoppedOut ? '#38bdf8' : '#94a3b8', display: 'flex' }}>
              <Monitor size={13} />
            </button>
          )}
          <button type="button" onClick={() => void toggleFullScreen()} title={isFullScreen ? 'Exit full view' : 'Full view'} style={{ background: 'none', border: 'none', cursor: 'pointer', color: isFullScreen ? '#38bdf8' : '#94a3b8', display: 'flex' }}>
            {isFullScreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          {!isPoppedOut && !isFullScreen && (
            <button type="button" onClick={() => setIsMinimized((v) => !v)} title="Minimize" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', display: 'flex' }}>
              {isMinimized ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          )}
          {onClose && (
            <button type="button" onClick={onClose} title="Close" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', display: 'flex' }}>
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {!isMinimized && (
        <>
          <div
            style={{
              width: '100%',
              height: isFullScreen ? 'calc(100vh - 84px)' : isPoppedOut ? 'calc(100% - 76px)' : 240,
              minHeight: 180,
              backgroundColor: '#0a0d17',
              position: 'relative',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {isScreenSharing ? (
              <div style={{ flex: 1, position: 'relative', backgroundColor: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {isLocalPresenter && !shouldShowSelfPreview ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 20, color: '#fff' }}>
                    <div style={{ width: 56, height: 56, borderRadius: '50%', backgroundColor: 'rgba(56, 189, 248, 0.12)', border: '1.5px solid rgba(56, 189, 248, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24, marginBottom: 10 }}>
                      🖥️
                    </div>
                    <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px', color: '#f8fafc' }}>You&apos;re presenting to everyone</h2>
                    <p style={{ fontSize: 11, color: '#94a3b8', margin: '0 0 12px', maxWidth: 340 }}>
                      Your screen is being shared with the virtual office.
                    </p>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" onClick={onToggleScreenShare} style={{ backgroundColor: '#ef4444', color: '#fff', border: 'none', borderRadius: 8, padding: '6px 14px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                        Stop presenting
                      </button>
                      <button type="button" onClick={() => setShowSelfPreview(true)} style={{ backgroundColor: 'rgba(255,255,255,0.08)', color: '#cbd5e1', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 8, padding: '6px 12px', fontSize: 11, cursor: 'pointer' }}>
                        View feed
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#000' }} />
                    {isLocalPresenter && (
                      <button
                        type="button"
                        onClick={() => setShowSelfPreview(false)}
                        style={{ position: 'absolute', top: 10, right: 10, backgroundColor: 'rgba(15,23,42,0.88)', color: '#38bdf8', border: '1px solid rgba(56,189,248,0.3)', borderRadius: 6, padding: '4px 10px', fontSize: 11, cursor: 'pointer' }}
                      >
                        Hide feed
                      </button>
                    )}
                  </>
                )}
                <div style={{ position: 'absolute', right: 10, bottom: 10, display: 'flex', gap: 8, alignItems: 'flex-end', zIndex: 10 }}>
                  {effectiveParticipants.slice(0, 2).map((p) => (
                    <CornerParticipantTile key={p.id} participant={p} localCameraStream={cameraStream || videoStream} localCameraTrack={videoTrack} isFullScreen={isFullScreen} />
                  ))}
                </div>
              </div>
            ) : !isCameraOff ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }}
              />
            ) : (
              <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'radial-gradient(circle at center, #1e2640 0%, #0d111d 100%)' }}>
                <img src={getAvatarUrl({ name: userName, avatar_seed: userAvatarSeed })} alt={userName} style={{ width: 92, height: 92, borderRadius: '50%', objectFit: 'cover', border: '2.5px solid #ffffff' }} />
              </div>
            )}
          </div>

          <div style={{ height: 42, backgroundColor: '#111526', borderTop: '1px solid #1e2438', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <button type="button" onClick={onToggleMute} title={isMuted ? 'Unmute' : 'Mute'} style={{ background: 'none', border: 'none', cursor: 'pointer', color: isMuted ? '#ef4444' : '#f8fafc', display: 'flex' }}>
                {isMuted ? <MicSlashIcon size={16} color="#ef4444" /> : <MicActiveIcon size={16} color="#10b981" />}
              </button>
              <button type="button" onClick={onToggleCamera} title={isCameraOff ? 'Camera on' : 'Camera off'} style={{ background: 'none', border: 'none', cursor: 'pointer', color: isCameraOff ? '#ef4444' : '#f8fafc', display: 'flex' }}>
                {isCameraOff ? <CamSlashIcon size={16} color="#ef4444" /> : <span style={{ color: '#10b981', fontSize: 14 }}>📹</span>}
              </button>
              <button
                type="button"
                disabled={viewerShareLocked}
                onClick={() => {
                  if (!viewerShareLocked) onToggleScreenShare()
                }}
                title={screenBtnTitle}
                aria-label={screenBtnTitle}
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: viewerShareLocked ? 'not-allowed' : 'pointer',
                  color: isLocalPresenter ? '#38bdf8' : viewerShareLocked ? '#64748b' : '#f8fafc',
                  opacity: viewerShareLocked ? 0.5 : 1,
                  display: 'flex',
                }}
              >
                <ScreenIcon size={16} color={isLocalPresenter ? '#38bdf8' : viewerShareLocked ? '#64748b' : '#f8fafc'} />
              </button>
              <button type="button" onClick={onToggleHand} title="Raise hand" style={{ background: 'none', border: 'none', cursor: 'pointer', color: isHandRaised ? '#f59e0b' : '#f8fafc', display: 'flex' }}>
                <HandSvgIcon size={16} active={isHandRaised} />
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {onExpandToCall && (
                <button type="button" onClick={onExpandToCall} style={{ background: 'rgba(56,189,248,0.12)', border: '1px solid rgba(56,189,248,0.3)', borderRadius: 6, color: '#38bdf8', fontSize: 11, fontWeight: 600, padding: '3px 8px', cursor: 'pointer' }}>
                  Call View
                </button>
              )}
              {onLeave && (
                <button type="button" onClick={onLeave} title="Leave" style={{ background: '#ef4444', border: 'none', borderRadius: 6, color: '#fff', padding: '4px 8px', cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                  <PhoneOff size={13} />
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
