import { useEffect, useRef } from 'react'
import type { Track, VideoTrack } from 'livekit-client'
import { getAvatarUrl } from './avatarUtils'
import { CamActiveIcon, CamSlashIcon, MicActiveIcon, MicSlashIcon } from './CosmosIcons'

export interface CallParticipant {
  id: string
  name: string
  isLocal: boolean
  isCameraOn: boolean
  isMuted: boolean
  isAway?: boolean
  customStatus?: string
  videoStream?: MediaStream | null
  videoTrack?: Track | VideoTrack | MediaStreamTrack | null
  audioTrack?: Track | MediaStreamTrack | null
  statusDotColor?: string
  bgColor?: string
  avatarSeed?: string
}

interface AttachableTrack {
  attach: (el: HTMLMediaElement) => HTMLMediaElement
  detach: (el?: HTMLMediaElement) => HTMLMediaElement[]
}

function isAttachable(track: unknown): track is AttachableTrack {
  return Boolean(track && typeof track === 'object' && 'attach' in track && typeof (track as AttachableTrack).attach === 'function')
}

export function EmptyOfficeChairView() {
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: 'linear-gradient(180deg, #3b82f6 0%, #2563eb 64%, #1d4ed8 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: '38%',
          background: 'linear-gradient(180deg, #2563eb 0%, #1e40af 100%)',
          borderTop: '1px solid rgba(255,255,255,0.18)',
        }}
      />
      <svg
        width="104"
        height="120"
        viewBox="0 0 120 140"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{ zIndex: 2, marginBottom: 16, filter: 'drop-shadow(0 14px 22px rgba(15, 23, 42, 0.45))' }}
        aria-hidden
      >
        <rect x="28" y="16" width="64" height="66" rx="14" fill="#94a3b8" />
        <rect x="32" y="20" width="56" height="58" rx="10" fill="#64748b" />
        <rect x="36" y="24" width="48" height="50" rx="8" fill="#718096" />
        <path d="M42 48 Q60 52 78 48" stroke="#4a5568" strokeWidth="2.5" strokeLinecap="round" />
        <rect x="20" y="72" width="80" height="26" rx="8" fill="#94a3b8" />
        <rect x="24" y="74" width="72" height="20" rx="6" fill="#cbd5e1" />
        <path d="M14 44 C14 38 22 38 22 44 L22 76 C22 80 14 80 14 76 Z" fill="#e2e8f0" />
        <rect x="13" y="42" width="10" height="34" rx="4" fill="#cbd5e1" stroke="#94a3b8" strokeWidth="1" />
        <path d="M98 44 C98 38 106 38 106 44 L106 76 C106 80 98 80 98 76 Z" fill="#e2e8f0" />
        <rect x="97" y="42" width="10" height="34" rx="4" fill="#cbd5e1" stroke="#94a3b8" strokeWidth="1" />
        <rect x="56" y="98" width="8" height="18" rx="2" fill="#334155" />
        <ellipse cx="60" cy="120" rx="36" ry="7" fill="#0f172a" opacity="0.4" />
        <path d="M60 114 L28 122 M60 114 L92 122 M60 114 L40 126 M60 114 L80 126 M60 114 L60 128" stroke="#475569" strokeWidth="4.5" strokeLinecap="round" />
        <circle cx="28" cy="122" r="3.5" fill="#0f172a" />
        <circle cx="92" cy="122" r="3.5" fill="#0f172a" />
        <circle cx="40" cy="126" r="3.5" fill="#0f172a" />
        <circle cx="80" cy="126" r="3.5" fill="#0f172a" />
        <circle cx="60" cy="128" r="3.5" fill="#0f172a" />
      </svg>
    </div>
  )
}

function ParticipantCard({
  participant,
  onToggleMic,
  onToggleCam,
}: {
  participant: CallParticipant
  onToggleMic?: () => void
  onToggleCam?: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    if (participant.isLocal) return
    const audioEl = audioRef.current
    const track = participant.audioTrack
    if (!audioEl || !track) return

    if (isAttachable(track)) {
      try {
        track.attach(audioEl)
        void audioEl.play().catch(() => {})
      } catch {
        /* ignore attach error */
      }
      return () => {
        try {
          track.detach(audioEl)
        } catch {
          /* ignore */
        }
      }
    }
    if (track instanceof MediaStreamTrack) {
      audioEl.srcObject = new MediaStream([track])
      void audioEl.play().catch(() => {})
      return () => {
        audioEl.srcObject = null
      }
    }
  }, [participant.audioTrack, participant.isLocal])

  useEffect(() => {
    const videoEl = videoRef.current
    if (!videoEl || !participant.isCameraOn) {
      if (videoEl) videoEl.srcObject = null
      return
    }
    videoEl.muted = true
    videoEl.defaultMuted = true
    videoEl.playsInline = true

    const vTrack = participant.videoTrack
    const vStream = participant.videoStream

    if (isAttachable(vTrack)) {
      try {
        vTrack.attach(videoEl)
        void videoEl.play().catch(() => {})
      } catch {
        /* ignore */
      }
      return () => {
        try {
          vTrack.detach(videoEl)
        } catch {
          /* ignore */
        }
        videoEl.srcObject = null
      }
    }
    if (vStream) {
      videoEl.srcObject = vStream
      void videoEl.play().catch(() => {})
      return () => {
        videoEl.srcObject = null
      }
    }
    if (vTrack instanceof MediaStreamTrack) {
      videoEl.srcObject = new MediaStream([vTrack])
      void videoEl.play().catch(() => {})
      return () => {
        videoEl.srcObject = null
      }
    }
  }, [participant.isCameraOn, participant.videoStream, participant.videoTrack])

  const fallbackBg = participant.bgColor || (participant.isLocal ? '#ec4899' : '#3b82f6')
  const avatarSeed = participant.avatarSeed || participant.name || 'Cosmos'
  const hasMedia = Boolean(participant.videoStream || participant.videoTrack)
  const showVideo = !participant.isAway && participant.isCameraOn && hasMedia

  return (
    <div
      style={{
        width: 172,
        height: 196,
        borderRadius: 16,
        backgroundColor: participant.isAway ? 'transparent' : showVideo ? '#000000' : fallbackBg,
        position: 'relative',
        overflow: 'hidden',
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
        border: participant.isLocal ? '2px solid rgba(255, 255, 255, 0.15)' : '2px solid transparent',
      }}
    >
      {!participant.isLocal && !participant.isAway && <audio ref={audioRef} autoPlay playsInline />}
      {participant.customStatus && (
        <div
          style={{
            position: 'absolute',
            top: 8,
            left: 8,
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(6px)',
            color: '#ffffff',
            fontSize: 10,
            fontWeight: 600,
            padding: '2px 8px',
            borderRadius: 10,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
            zIndex: 4,
            maxWidth: 130,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            border: '0.5px solid rgba(255,255,255,0.15)',
          }}
        >
          <span>💬</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {participant.customStatus}
          </span>
        </div>
      )}

      {participant.isAway ? (
        <EmptyOfficeChairView />
      ) : showVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={{ width: '100%', height: '100%', objectFit: 'cover', backgroundColor: '#000000' }}
        />
      ) : (
        <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', userSelect: 'none', paddingBottom: 24 }}>
          <img
            src={getAvatarUrl({ name: participant.name, avatar_seed: avatarSeed })}
            alt={participant.name}
            style={{ width: 110, height: 110, borderRadius: '50%', objectFit: 'cover', border: '3px solid #ffffff', boxShadow: '0 6px 18px rgba(0,0,0,0.18)', pointerEvents: 'none' }}
          />
        </div>
      )}

      <div style={{ position: 'absolute', left: 10, right: 10, bottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', zIndex: 3 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            type="button"
            title={participant.isAway ? 'Away (Muted)' : participant.isLocal ? (participant.isMuted ? 'Click to Unmute' : 'Click to Mute') : participant.isMuted ? 'Muted' : 'Unmuted'}
            onClick={!participant.isAway && participant.isLocal ? onToggleMic : undefined}
            style={{
              width: 22,
              height: 22,
              borderRadius: '50%',
              border: 'none',
              backgroundColor: participant.isAway || participant.isMuted ? '#ef4444' : 'rgba(15, 23, 42, 0.75)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 5px rgba(0,0,0,0.2)',
              cursor: !participant.isAway && participant.isLocal ? 'pointer' : 'default',
            }}
          >
            {participant.isAway || participant.isMuted ? <MicSlashIcon size={12} color="#ffffff" /> : <MicActiveIcon size={12} color="#22c55e" />}
          </button>

          <button
            type="button"
            title={participant.isAway ? 'Away (Camera Off)' : participant.isLocal ? (participant.isCameraOn ? 'Turn off camera' : 'Turn on camera') : participant.isCameraOn ? 'Camera on' : 'Camera off'}
            onClick={!participant.isAway && participant.isLocal ? onToggleCam : undefined}
            style={{
              width: 22,
              height: 22,
              borderRadius: '50%',
              border: 'none',
              backgroundColor: participant.isAway || !participant.isCameraOn ? '#ef4444' : 'rgba(15, 23, 42, 0.75)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 5px rgba(0,0,0,0.2)',
              cursor: !participant.isAway && participant.isLocal ? 'pointer' : 'default',
            }}
          >
            {participant.isAway || !participant.isCameraOn ? <CamSlashIcon size={12} color="#ffffff" /> : <CamActiveIcon size={12} color="#22c55e" />}
          </button>

          <div
            style={{
              backgroundColor: 'rgba(15, 23, 42, 0.8)',
              backdropFilter: 'blur(6px)',
              color: '#ffffff',
              fontSize: 11,
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: 6,
              maxWidth: 94,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              border: '0.5px solid rgba(255,255,255,0.12)',
            }}
          >
            {participant.name}
          </div>
        </div>

        <div
          style={{
            width: 10,
            height: 10,
            borderRadius: '50%',
            backgroundColor: participant.isAway ? '#ef4444' : participant.statusDotColor || '#22c55e',
            border: '1.5px solid #ffffff',
            boxShadow: '0 0 6px rgba(0,0,0,0.3)',
            flexShrink: 0,
          }}
        />
      </div>
    </div>
  )
}

export function CosmosCallSection({
  participants,
  onToggleMyMic,
  onToggleMyCam,
}: {
  participants: CallParticipant[]
  onToggleMyMic?: () => void
  onToggleMyCam?: () => void
}) {
  if (!participants || participants.length === 0) return null
  return (
    <div
      style={{
        position: 'absolute',
        top: 24,
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        zIndex: 25,
        padding: 6,
        borderRadius: 20,
        backgroundColor: 'rgba(15, 23, 42, 0.25)',
        backdropFilter: 'blur(8px)',
        border: '1px solid rgba(255, 255, 255, 0.1)',
        boxShadow: '0 12px 36px rgba(0, 0, 0, 0.22)',
        maxWidth: '92%',
        overflowX: 'auto',
      }}
    >
      {participants.map((p) => (
        <ParticipantCard
          key={p.id}
          participant={p}
          onToggleMic={p.isLocal ? onToggleMyMic : undefined}
          onToggleCam={p.isLocal ? onToggleMyCam : undefined}
        />
      ))}
    </div>
  )
}
