import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, Crown, Lock, Maximize2, MessageSquare, Mic, MicOff, Monitor, PhoneOff, Send, StopCircle, UserX, Users, Video, VideoOff, X,
} from 'lucide-react'
import { LocalParticipant, Participant, Room, RoomEvent, Track } from 'livekit-client'
import { getAvatarUrl } from '@/components/virtualOffice/avatarUtils'
import { useOfficeBase } from '@/hooks/useOfficeBase'
import { roomService } from '@/services/roomService'
import { useAuthStore } from '@/stores/authStore'
import type { ChatMessage, RoomJoinRequest, RoomJoinStatusResponse } from '@/types/room'
import { toUserMessage } from '@/utils/apiError'

type Phase = 'connecting' | 'ask' | 'live' | 'error'

interface ParticipantSnapshot {
  participant: Participant
  isLocal: boolean
}

function ParticipantTile({ participant, isLocal, tick }: { participant: Participant; isLocal: boolean; tick: number }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    const vEl = videoRef.current
    const aEl = audioRef.current
    const cam = participant.getTrackPublication(Track.Source.Camera)?.track
    if (cam && vEl) {
      cam.attach(vEl)
      void vEl.play().catch(() => {})
    }
    const mic = participant.getTrackPublication(Track.Source.Microphone)?.track
    if (mic && aEl && !isLocal) {
      mic.attach(aEl)
      void aEl.play().catch(() => {})
    }
    return () => {
      if (cam && vEl) cam.detach(vEl)
      if (mic && aEl) mic.detach(aEl)
    }
  }, [participant, isLocal, tick])

  const camOn = participant.getTrackPublication(Track.Source.Camera)?.isMuted === false
  const micOn = participant.getTrackPublication(Track.Source.Microphone)?.isMuted === false
  const label = participant.name || participant.identity

  return (
    <div
      style={{
        position: 'relative',
        minHeight: 240,
        borderRadius: 14,
        overflow: 'hidden',
        background: '#161b22',
        border: '1px solid #30363d',
        boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          display: camOn ? 'block' : 'none',
          transform: isLocal ? 'scaleX(-1)' : 'none',
        }}
      />
      {!isLocal && <audio ref={audioRef} autoPlay />}
      {!camOn && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            padding: 24,
            width: '100%',
            height: '100%',
            background: 'radial-gradient(circle at center, #1f293d 0%, #0d1117 100%)',
          }}
        >
          <img
            src={getAvatarUrl({ name: label })}
            alt={label}
            style={{ width: 84, height: 84, borderRadius: '50%', objectFit: 'cover', backgroundColor: '#f1f5f9', border: '3px solid #334155', boxShadow: '0 8px 24px rgba(0,0,0,0.3)' }}
          />
          <span style={{ color: '#f1f5f9', fontSize: 16, fontWeight: 600 }}>
            {label}
            {isLocal ? ' (You)' : ''}
          </span>
        </div>
      )}
      {!micOn && (
        <div style={{ position: 'absolute', top: 12, right: 12, display: 'flex', gap: 6, zIndex: 2 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#ff4d4f', color: '#fff', fontSize: 11, padding: '2px 8px', borderRadius: 6 }}>
            <MicOff size={11} /> Muted
          </span>
        </div>
      )}
      <div
        style={{
          position: 'absolute',
          bottom: 12,
          left: 12,
          background: 'rgba(15,23,42,0.85)',
          backdropFilter: 'blur(8px)',
          padding: '4px 10px',
          borderRadius: 8,
          zIndex: 2,
          border: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <span style={{ color: '#fff', fontSize: 13, fontWeight: 600 }}>
          {label}
          {isLocal ? ' (You)' : ''}
        </span>
      </div>
    </div>
  )
}

function ScreenSpotlight({
  track,
  presenterName,
  isLocal,
  onStop,
}: {
  track: Track
  presenterName: string
  isLocal: boolean
  onStop: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    el.muted = true
    el.defaultMuted = true
    el.playsInline = true
    track.attach(el)
    void el.play().catch(() => {})
    return () => {
      track.detach(el)
    }
  }, [track])

  return (
    <div style={{ position: 'relative', flex: 1, minHeight: 360, background: '#090d16', borderRadius: 14, border: '1px solid #1f293d', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      <div style={{ position: 'absolute', top: 16, left: 16, background: 'rgba(15,23,42,0.85)', border: '1px solid rgba(255,255,255,0.1)', padding: '6px 14px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 12 }}>
        <Monitor size={16} color="#38bdf8" />
        <span style={{ color: '#fff', fontSize: 13, fontWeight: 600 }}>{isLocal ? 'You are sharing your screen' : `${presenterName} is presenting`}</span>
        {isLocal && (
          <button type="button" onClick={onStop} style={{ background: '#ef4444', border: 'none', color: '#fff', fontSize: 12, fontWeight: 600, padding: '3px 10px', borderRadius: 6, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <StopCircle size={13} /> Stop Sharing
          </button>
        )}
        <button type="button" onClick={() => void videoRef.current?.requestFullscreen?.()} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  )
}

const dockBtn = (danger: boolean): React.CSSProperties => ({
  width: 48,
  height: 48,
  borderRadius: '50%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: 'none',
  cursor: 'pointer',
  color: '#fff',
  background: danger ? '#ff4d4f' : '#30363d',
})

export default function MeetingRoomPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const base = useOfficeBase()
  const roomRef = useRef<Room | null>(null)
  const [phase, setPhase] = useState<Phase>('connecting')
  const [error, setError] = useState('')
  const [roomName, setRoomName] = useState('')
  const [tick, setTick] = useState(0)
  const [participants, setParticipants] = useState<ParticipantSnapshot[]>([])
  const [screenInfo, setScreenInfo] = useState<{ track: Track; presenter: string; isLocal: boolean } | null>(null)
  const [micOn, setMicOn] = useState(true)
  const [camOn, setCamOn] = useState(true)
  const [sharingScreen, setSharingScreen] = useState(false)
  const [callSeconds, setCallSeconds] = useState(0)
  const role = useAuthStore((st) => st.user?.role)
  const myId = useAuthStore((st) => st.user?.id)
  const canEnd = role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'MANAGER' || role === 'TEAM_LEAD'
  const [peopleOpen, setPeopleOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [leaveModalOpen, setLeaveModalOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [joinStatus, setJoinStatus] = useState<RoomJoinStatusResponse | null>(null)
  const [requestingJoin, setRequestingJoin] = useState(false)
  const [joinPermitTick, setJoinPermitTick] = useState(0)
  const [incomingJoinRequests, setIncomingJoinRequests] = useState<RoomJoinRequest[]>([])
  const [respondingReqIds, setRespondingReqIds] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const iv = window.setInterval(() => setCallSeconds((s) => s + 1), 1000)
    return () => window.clearInterval(iv)
  }, [])

  const formatDuration = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`

  const moderate = async (identity: string, action: 'mute' | 'remove', trackSid?: string) => {
    try {
      await roomService.moderate(id, identity, action, trackSid)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    let disposed = false
    const room = new Room({ adaptiveStream: true, dynacast: true })
    roomRef.current = room

    const syncFromRoom = () => {
      if (disposed) return
      const list: ParticipantSnapshot[] = [
        { participant: room.localParticipant as LocalParticipant, isLocal: true },
        ...Array.from(room.remoteParticipants.values()).map((p) => ({ participant: p, isLocal: false })),
      ]
      setParticipants(list)
      let activeScreen: { track: Track; presenter: string; isLocal: boolean } | null = null
      for (const item of list) {
        const pub = item.participant.getTrackPublication(Track.Source.ScreenShare)
        if (pub?.track && !pub.isMuted) {
          activeScreen = {
            track: pub.track,
            presenter: item.participant.name || item.participant.identity,
            isLocal: item.isLocal,
          }
          break
        }
      }
      setScreenInfo(activeScreen)
      const localScreenPub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)
      setSharingScreen(Boolean(localScreenPub?.track && !localScreenPub.isMuted))
      setTick((t) => t + 1)
    }

    room
      .on(RoomEvent.ParticipantConnected, syncFromRoom)
      .on(RoomEvent.ParticipantDisconnected, syncFromRoom)
      .on(RoomEvent.TrackSubscribed, syncFromRoom)
      .on(RoomEvent.TrackUnsubscribed, syncFromRoom)
      .on(RoomEvent.TrackMuted, syncFromRoom)
      .on(RoomEvent.TrackUnmuted, syncFromRoom)
      .on(RoomEvent.LocalTrackPublished, syncFromRoom)
      .on(RoomEvent.LocalTrackUnpublished, syncFromRoom)
      .on(RoomEvent.Disconnected, () => {
        if (!disposed) navigate(`${base}/list`)
      })

    ;(async () => {
      try {
        try {
          const st = await roomService.joinStatus(id)
          if (disposed) return
          setJoinStatus(st)
          setRoomName(st.room_name)
          if (!st.can_join) {
            setPhase('ask')
            return
          }
        } catch {
          /* fall through to token check if joinStatus endpoint unavailable */
        }

        const { token, server_url, room_name } = await roomService.token(id)
        if (disposed) return
        setRoomName(room_name)
        await room.connect(server_url, token)
        let camOk = true
        let micOk = true
        try {
          await room.localParticipant.setCameraEnabled(true)
        } catch {
          camOk = false
        }
        try {
          await room.localParticipant.setMicrophoneEnabled(true)
        } catch {
          micOk = false
        }
        if (!disposed) {
          setCamOn(camOk)
          setMicOn(micOk)
          setPhase('live')
          syncFromRoom()
        }
      } catch (e) {
        if (!disposed) {
          setError(toUserMessage(e))
          setPhase('error')
        }
      }
    })()

    return () => {
      disposed = true
      void room.disconnect()
      roomRef.current = null
    }
  }, [id, navigate, base, joinPermitTick])

  useEffect(() => {
    if (phase !== 'ask') return
    let active = true
    const poll = () => {
      roomService
        .joinStatus(id)
        .then((st) => {
          if (!active) return
          setJoinStatus(st)
          if (st.can_join) {
            setPhase('connecting')
            setJoinPermitTick((t) => t + 1)
          }
        })
        .catch(() => {})
    }
    const iv = window.setInterval(poll, 2500)
    return () => {
      active = false
      window.clearInterval(iv)
    }
  }, [phase, id])

  useEffect(() => {
    if (phase !== 'live') return
    let active = true
    const pollIncoming = () => {
      roomService
        .incomingJoinRequests()
        .then((reqs) => {
          if (active) setIncomingJoinRequests(reqs.filter((r) => r.room_id === id))
        })
        .catch(() => {})
    }
    pollIncoming()
    const iv = window.setInterval(pollIncoming, 3000)
    return () => {
      active = false
      window.clearInterval(iv)
    }
  }, [phase, id])

  const sendAskToJoin = async () => {
    if (requestingJoin) return
    setRequestingJoin(true)
    try {
      const req = await roomService.requestJoin(id)
      setJoinStatus((prev) =>
        prev ? { ...prev, request: req } : { room_id: id, room_name: roomName || 'Meeting Room', is_restricted: true, can_join: false, request: req },
      )
    } catch (e) {
      setError(toUserMessage(e))
    } finally {
      setRequestingJoin(false)
    }
  }

  const respondToJoinRequest = async (reqId: string, action: 'approve' | 'decline') => {
    if (respondingReqIds[reqId]) return
    setRespondingReqIds((p) => ({ ...p, [reqId]: true }))
    try {
      await roomService.respondJoinRequest(reqId, action)
      setIncomingJoinRequests((p) => p.filter((r) => r.id !== reqId))
    } finally {
      setRespondingReqIds((p) => {
        const next = { ...p }
        delete next[reqId]
        return next
      })
    }
  }

  useEffect(() => {
    if (phase !== 'live') return
    let active = true
    const load = () => {
      roomService
        .messages(id)
        .then((m) => {
          if (active) setMessages(m)
        })
        .catch(() => {})
    }
    load()
    const t = window.setInterval(load, 3000)
    return () => {
      active = false
      window.clearInterval(t)
    }
  }, [phase, id])

  const sendChat = async () => {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    try {
      const m = await roomService.sendMessage(id, text)
      setMessages((p) => [...p, m])
    } catch {
      /* ignore */
    }
  }

  const toggleMic = async () => {
    const lp = roomRef.current?.localParticipant
    if (!lp) return
    const next = !micOn
    try {
      await lp.setMicrophoneEnabled(next)
      setMicOn(next)
      setTick((t) => t + 1)
    } catch {
      setMicOn(false)
    }
  }

  const toggleCam = async () => {
    const lp = roomRef.current?.localParticipant
    if (!lp) return
    const next = !camOn
    try {
      await lp.setCameraEnabled(next)
      setCamOn(next)
      setTick((t) => t + 1)
    } catch {
      setCamOn(false)
    }
  }

  const toggleScreenShare = async () => {
    const lp = roomRef.current?.localParticipant
    if (!lp) return
    if (screenInfo && !screenInfo.isLocal) return
    const next = !sharingScreen
    try {
      await lp.setScreenShareEnabled(next, { audio: false })
      setSharingScreen(next)
      setTick((t) => t + 1)
    } catch {
      /* user cancelled screen picker */
    }
  }

  const leave = () => {
    void roomRef.current?.disconnect()
    navigate(`${base}/list`)
  }

  const endRoom = async () => {
    try {
      await roomService.end(id)
    } catch {
      /* ignore */
    }
    navigate(`${base}/list`)
  }

  if (phase === 'error') {
    return (
      <div style={{ background: '#0d1117', minHeight: 'calc(100vh - 64px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 48, textAlign: 'center', color: '#e5e7eb' }}>
        <p style={{ fontSize: 16, fontWeight: 600 }}>Could not join the room</p>
        <p style={{ marginTop: 8, fontSize: 14, color: '#94a3b8' }}>{error}</p>
        <p style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>Live video needs LiveKit configured on the server.</p>
        <button
          type="button"
          onClick={() => navigate(`${base}/list`)}
          style={{ marginTop: 20, borderRadius: 8, border: '1px solid #30363d', background: '#161b22', color: '#e5e7eb', padding: '8px 16px', cursor: 'pointer' }}
        >
          Back to rooms
        </button>
      </div>
    )
  }

  if (phase === 'ask') {
    const reqStatus = joinStatus?.request?.status
    const hostLabel = joinStatus?.created_by_name || 'the meeting creator'
    return (
      <div style={{ background: '#0d1117', minHeight: 'calc(100vh - 64px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 32, textAlign: 'center', color: '#e5e7eb' }}>
        <div style={{ maxWidth: 440, width: '100%', background: '#161b22', border: '1px solid #30363d', borderRadius: 16, padding: 28, boxShadow: '0 20px 44px rgba(0,0,0,0.4)' }}>
          <div style={{ width: 52, height: 52, borderRadius: 14, background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.3)', color: '#fbbf24', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>
            <Lock size={24} />
          </div>
          <h2 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700, color: '#f8fafc' }}>
            {joinStatus?.room_name || roomName || 'Private Team Meeting'}
          </h2>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: '#94a3b8', lineHeight: 1.5 }}>
            {reqStatus === 'PENDING'
              ? `Waiting for ${hostLabel} to approve your request. You will join automatically once let in.`
              : reqStatus === 'DECLINED'
                ? `${hostLabel} declined your request to enter this meeting.`
                : `You were not on the assigned invite list for this meeting. Ask ${hostLabel} for permission to join.`}
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
            <button
              type="button"
              onClick={() => navigate(`${base}/list`)}
              style={{ borderRadius: 8, border: '1px solid #30363d', background: '#0d1117', color: '#cbd5e1', padding: '9px 16px', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}
            >
              Back to rooms
            </button>
            {reqStatus !== 'PENDING' && (
              <button
                type="button"
                disabled={requestingJoin}
                onClick={() => void sendAskToJoin()}
                style={{ borderRadius: 8, border: 'none', background: '#1677ff', color: '#ffffff', padding: '9px 18px', cursor: requestingJoin ? 'not-allowed' : 'pointer', fontSize: 13, fontWeight: 600, opacity: requestingJoin ? 0.65 : 1 }}
              >
                {requestingJoin ? 'Sending…' : reqStatus === 'DECLINED' ? 'Ask Again' : 'Ask to Join'}
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const cols =
    participants.length <= 1 ? '1fr' : participants.length === 2 ? 'repeat(auto-fit, minmax(380px, 1fr))' : 'repeat(auto-fit, minmax(320px, 1fr))'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 64px)', minHeight: 560, background: '#0d1117', overflow: 'hidden' }}>
      <div style={{ background: '#161b22', borderBottom: '1px solid #30363d', padding: '0 24px', height: 64, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" onClick={leave} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 13 }}>
            <ArrowLeft size={16} /> Back
          </button>
          <span style={{ color: '#f1f5f9', fontSize: 16, fontWeight: 700 }}>{roomName || 'MEETING ROOM'}</span>
          <span style={{ background: 'rgba(6, 182, 212, 0.14)', border: '1px solid rgba(6, 182, 212, 0.3)', color: '#67e8f9', borderRadius: 6, padding: '2px 8px', fontSize: 12, fontWeight: 600 }}>
            <span style={{ color: '#22c55e' }}>● </span>
            {formatDuration(callSeconds)}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" onClick={() => { setPeopleOpen((v) => !v); setChatOpen(false) }} style={hdrBtn}>
            <Users size={16} /> Participants ({participants.length})
          </button>
          <button type="button" onClick={() => { setChatOpen((v) => !v); setPeopleOpen(false) }} style={{ ...hdrBtn, color: chatOpen ? '#38bdf8' : '#e5e7eb' }}>
            <MessageSquare size={16} /> Chat
          </button>
          <button
            type="button"
            onClick={() => setLeaveModalOpen(true)}
            style={{ background: '#ef4444', border: 'none', borderRadius: 8, color: '#fff', padding: '6px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            Leave Call
          </button>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', minHeight: 0, overflow: 'hidden', position: 'relative' }}>
        {incomingJoinRequests.length > 0 && (
          <div style={{ position: 'absolute', top: 16, right: 20, zIndex: 30, display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 360 }}>
            {incomingJoinRequests.map((req) => {
              const busy = Boolean(respondingReqIds[req.id])
              return (
                <div
                  key={req.id}
                  role="dialog"
                  aria-label="Someone Wants to Join Meeting"
                  style={{ background: '#1e293b', border: '1px solid #f59e0b', borderRadius: 12, padding: '12px 14px', boxShadow: '0 12px 30px rgba(0,0,0,0.45)', color: '#f8fafc' }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
                    Someone wants to join
                  </div>
                  <div style={{ fontSize: 12, color: '#cbd5e1', marginBottom: 10 }}>
                    <strong>{req.requester_name}</strong>
                    {req.requester_department ? ` (${req.requester_department})` : ''} is asking to join {req.room_name}.
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void respondToJoinRequest(req.id, 'approve')}
                      style={{ background: '#1677ff', border: 'none', color: '#fff', borderRadius: 7, padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer' }}
                    >
                      Let In
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void respondToJoinRequest(req.id, 'decline')}
                      style={{ background: '#334155', border: '1px solid #475569', color: '#e2e8f0', borderRadius: 7, padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer' }}
                    >
                      Decline
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        <div style={{ flex: 1, overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 16, justifyContent: 'center' }}>
          {phase === 'connecting' ? (
            <p style={{ textAlign: 'center', color: '#94a3b8', fontSize: 14 }}>Joining Cosmos meeting room…</p>
          ) : screenInfo ? (
            <>
              <ScreenSpotlight track={screenInfo.track} presenterName={screenInfo.presenter} isLocal={screenInfo.isLocal} onStop={() => void toggleScreenShare()} />
              <div style={{ display: 'flex', gap: 12, overflowX: 'auto', maxHeight: 160 }}>
                {participants.map(({ participant, isLocal }) => (
                  <div key={participant.identity} style={{ width: 220, flexShrink: 0 }}>
                    <ParticipantTile participant={participant} isLocal={isLocal} tick={tick} />
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div style={{ width: '100%', maxWidth: 1400, margin: '0 auto', display: 'grid', gridTemplateColumns: cols, gap: 20 }}>
              {participants.map(({ participant, isLocal }) => (
                <ParticipantTile key={participant.identity} participant={participant} isLocal={isLocal} tick={tick} />
              ))}
            </div>
          )}
        </div>

        {(peopleOpen || chatOpen) && (
          <div style={{ width: 340, flexShrink: 0, background: '#161b22', borderLeft: '1px solid #30363d', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid #30363d' }}>
              <span style={{ color: '#f1f5f9', fontSize: 14, fontWeight: 600 }}>{peopleOpen ? `Participants (${participants.length})` : 'Meeting Chat'}</span>
              <button type="button" onClick={() => { setPeopleOpen(false); setChatOpen(false) }} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                <X size={16} />
              </button>
            </div>

            {peopleOpen ? (
              <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {participants.map(({ participant, isLocal }) => {
                  const micSid = participant.getTrackPublication(Track.Source.Microphone)?.trackSid
                  return (
                    <div key={participant.identity} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', border: '1px solid #30363d', borderRadius: 8, padding: '8px 12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <img src={getAvatarUrl({ name: participant.name || participant.identity })} alt="" style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }} />
                        <div>
                          <div style={{ color: '#e5e7eb', fontSize: 13, fontWeight: 600 }}>
                            {participant.name || participant.identity}
                            {isLocal ? ' (You)' : ''}
                          </div>
                          {canEnd && isLocal && (
                            <span style={{ fontSize: 10, color: '#c084fc', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <Crown size={10} /> Host
                            </span>
                          )}
                        </div>
                      </div>
                      {canEnd && !isLocal && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" title="Mute" onClick={() => void moderate(participant.identity, 'mute', micSid)} style={modBtn}>
                            <MicOff size={14} />
                          </button>
                          <button type="button" title="Remove" onClick={() => void moderate(participant.identity, 'remove')} style={{ ...modBtn, color: '#ff7875' }}>
                            <UserX size={14} />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <>
                <div style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {messages.length === 0 && <p style={{ textAlign: 'center', color: '#64748b', fontSize: 12, marginTop: 24 }}>No messages yet.</p>}
                  {messages.map((m) => {
                    const isMe = m.sender_user_id === myId
                    return (
                      <div key={m.id} style={{ alignSelf: isMe ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
                        <p style={{ fontSize: 11, color: '#94a3b8', marginBottom: 2 }}>{isMe ? 'You' : m.sender_name}</p>
                        <div style={{ background: isMe ? '#1677ff' : '#1e293b', border: isMe ? 'none' : '1px solid #334155', color: '#fff', fontSize: 13, padding: '8px 12px', borderRadius: 12 }}>
                          {m.text}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div style={{ padding: 12, borderTop: '1px solid #30363d', display: 'flex', gap: 8 }}>
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void sendChat()
                    }}
                    placeholder="Message everyone…"
                    style={{ flex: 1, background: '#1e293b', border: '1px solid #334155', borderRadius: 8, padding: '7px 10px', color: '#fff', fontSize: 13, outline: 'none' }}
                  />
                  <button type="button" onClick={() => void sendChat()} style={{ background: '#1677ff', border: 'none', borderRadius: 8, padding: '0 12px', color: '#fff', cursor: 'pointer' }}>
                    <Send size={15} />
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div style={{ background: '#161b22', borderTop: '1px solid #30363d', height: 76, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        <button type="button" onClick={() => void toggleMic()} style={dockBtn(!micOn)} title={micOn ? 'Mute' : 'Unmute'}>
          {micOn ? <Mic size={20} /> : <MicOff size={20} />}
        </button>
        <button type="button" onClick={() => void toggleCam()} style={dockBtn(!camOn)} title={camOn ? 'Turn off camera' : 'Turn on camera'}>
          {camOn ? <Video size={20} /> : <VideoOff size={20} />}
        </button>
        <button
          type="button"
          disabled={Boolean(screenInfo && !screenInfo.isLocal)}
          onClick={() => void toggleScreenShare()}
          style={{
            ...dockBtn(false),
            background: sharingScreen ? '#1677ff' : '#30363d',
            opacity: screenInfo && !screenInfo.isLocal ? 0.45 : 1,
            cursor: screenInfo && !screenInfo.isLocal ? 'not-allowed' : 'pointer',
          }}
          title={
            sharingScreen
              ? 'Stop sharing'
              : screenInfo && !screenInfo.isLocal
                ? `Only ${screenInfo.presenter} can stop presenting`
                : 'Share screen'
          }
          aria-label={
            sharingScreen
              ? 'Stop sharing'
              : screenInfo && !screenInfo.isLocal
                ? `Only ${screenInfo.presenter} can stop presenting`
                : 'Share screen'
          }
        >
          <Monitor size={20} />
        </button>
        <button type="button" onClick={() => setLeaveModalOpen(true)} style={{ ...dockBtn(true), width: 64, borderRadius: 24 }} title="Leave call">
          <PhoneOff size={20} />
        </button>
      </div>

      {leaveModalOpen && (
        <div onClick={() => setLeaveModalOpen(false)} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.65)', zIndex: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: 400, maxWidth: '100%', backgroundColor: '#ffffff', borderRadius: 14, padding: 24 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700, color: '#0f172a' }}>Leave Meeting</h3>
            <p style={{ margin: '0 0 20px', fontSize: 13, color: '#64748b' }}>
              Do you want to leave the call or end this meeting for everyone?
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={() => setLeaveModalOpen(false)} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: 13 }}>
                Cancel
              </button>
              <button type="button" onClick={leave} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#0f172a', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                Just Leave
              </button>
              {canEnd && (
                <button type="button" onClick={() => void endRoom()} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#ef4444', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
                  End for All
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const hdrBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  borderRadius: 8,
  border: '1px solid #30363d',
  background: '#0d1117',
  color: '#e5e7eb',
  padding: '6px 12px',
  fontSize: 13,
  cursor: 'pointer',
}

const modBtn: React.CSSProperties = {
  background: 'none',
  border: '1px solid #30363d',
  borderRadius: 6,
  padding: 5,
  color: '#94a3b8',
  cursor: 'pointer',
}
