import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  BarChart3, ChevronDown, ChevronLeft, ChevronRight, Clock, Crosshair, DoorOpen, ExternalLink, FileText, HelpCircle, Home,
  LayoutGrid, Lock, LogOut, Maximize2, MessageSquare, MicOff, Minus, MoreHorizontal, Plus, Search,
  Settings, Shield, Unlock, UserPlus, Users, Video, Wrench, X,
} from 'lucide-react'
import {
  Room as LiveKitRoom,
  RoomEvent,
  Track,
  VideoPresets,
  type AudioTrack,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type VideoTrack,
} from 'livekit-client'
import {
  displayNameFromEmail,
  getAvatarUrl,
  loadVoProfile,
  saveVoProfile,
  type VoProfilePrefs,
} from '@/components/virtualOffice/avatarUtils'
import { pickOfficeRoomId } from '@/components/virtualOffice/officeRoom'
import { CosmosCallSection, EmptyOfficeChairView, type CallParticipant } from '@/components/virtualOffice/CosmosCallSection'
import { CamActiveIcon, CamSlashIcon, HandSvgIcon, MicActiveIcon, MicSlashIcon, ScreenIcon } from '@/components/virtualOffice/CosmosIcons'
import { CosmosModals } from '@/components/virtualOffice/CosmosModals'
import { CosmosPipCard } from '@/components/virtualOffice/CosmosPipCard'
import { CosmosProfileStatusModal } from '@/components/virtualOffice/CosmosProfileStatusModal'
import { DirectChatDrawer } from '@/components/virtualOffice/DirectChatDrawer'
import { OfficeZoneItem } from '@/components/virtualOffice/OfficeFloorZones'
import { FLOOR_HEIGHT, FLOOR_WIDTH, OFFICE_ZONES, SIDEBAR_ROOMS, type OfficeZone } from '@/components/virtualOffice/officeZonesData'
import { RoomChatSidebar, type LightboxImageItem } from '@/components/virtualOffice/RoomChatSidebar'
import { createVirtualCameraStream } from '@/components/virtualOffice/VirtualCamera'
import { useOfficeBase } from '@/hooks/useOfficeBase'
import { presenceService } from '@/services/presenceService'
import { notificationService, type AppNotification } from '@/services/notificationService'
import { roomService } from '@/services/roomService'
import { tokenStore } from '@/services/tokenStore'
import { useAuthStore } from '@/stores/authStore'
import type { ChatMessage, Contact, GuestRoomAccessRequest, Presence, PresenceStatus, Room, RoomJoinRequest, RoomKnockRequest, RoomLockState } from '@/types/room'
import { env } from '@/utils/env'

const VISIT_TOPIC = 'office-visit'
const VISIT_TITLE = 'Coming to you'
/** Colleagues within this distance of where you click (or in the zone you walk to) are told you're coming. */
const VISIT_RADIUS = 80

function isLockableZone(zoneName: string | null | undefined): zoneName is string {
  return Boolean(zoneName && zoneName !== 'Reception Area' && !zoneName.startsWith('Desk '))
}

function stripHtmlPreview(raw: string): string {
  if (raw.includes('__cosmos_file__')) return 'Shared an attachment'
  const text = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return text || 'Sent a message'
}

interface RemoteMediaEntry {
  videoTrack?: VideoTrack | null
  audioTrack?: AudioTrack | null
  screenTrack?: VideoTrack | null
}

function CallViewVideoTile({
  track,
  stream,
  isScreenShare,
  isLocal,
}: {
  track?: VideoTrack | MediaStreamTrack | Track | null
  stream?: MediaStream | null
  isScreenShare?: boolean
  isLocal?: boolean
}) {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    el.muted = true
    el.defaultMuted = true
    el.playsInline = true

    if (track && 'attach' in track && typeof track.attach === 'function') {
      try {
        track.attach(el)
        void el.play().catch(() => {})
      } catch {
        /* ignore attach error */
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
    if (track instanceof MediaStreamTrack) {
      el.srcObject = new MediaStream([track])
      void el.play().catch(() => {})
      return () => {
        el.srcObject = null
      }
    }
    el.srcObject = null
  }, [track, stream])

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      onLoadedMetadata={(e) => {
        void e.currentTarget.play().catch(() => {})
      }}
      style={{
        width: '100%',
        height: '100%',
        objectFit: isScreenShare ? 'contain' : 'cover',
        backgroundColor: '#000000',
        transform: isLocal && !isScreenShare ? 'scaleX(-1)' : 'none',
      }}
    />
  )
}

/** Plays one colleague's voice. If the browser blocks autoplay, it plays again on the next click or key press. */
function CallViewAudioPlayer({ track, onBlocked }: { track?: AudioTrack | MediaStreamTrack | Track | null; onBlocked?: () => void }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const onBlockedRef = useRef(onBlocked)
  useEffect(() => {
    onBlockedRef.current = onBlocked
  })

  useEffect(() => {
    const el = audioRef.current
    if (!el || !track) return
    const retryOnGesture = () => {
      onBlockedRef.current?.()
      const retry = () => { void el.play().catch(() => {}) }
      document.addEventListener('pointerdown', retry, { once: true })
      document.addEventListener('keydown', retry, { once: true })
    }
    if ('attach' in track && typeof track.attach === 'function') {
      try {
        track.attach(el)
        void el.play().catch(retryOnGesture)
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
    if (track instanceof MediaStreamTrack) {
      el.srcObject = new MediaStream([track])
      void el.play().catch(retryOnGesture)
      return () => {
        el.srcObject = null
      }
    }
  }, [track])

  return <audio ref={audioRef} autoPlay playsInline />
}

export default function OfficePage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const base = useOfficeBase()
  const me = useAuthStore((s) => s.user)
  const org = useAuthStore((s) => s.organization)
  const canvasRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const manualZoomRef = useRef(false)

  const [profile, setProfile] = useState<VoProfilePrefs>(() => loadVoProfile(me?.id))
  const myDisplayName = profile.name || displayNameFromEmail(me?.email, 'You')
  const isGuestUser = me?.role === 'GUEST'
  const isAdminOrOwner = me?.role === 'SUPER_ADMIN' || me?.role === 'ADMIN' || me?.role === 'MANAGER' || me?.role === 'TEAM_LEAD'
  const canManageRoomLocks = !isGuestUser && isAdminOrOwner

  const [toastText, setToastText] = useState<string | null>(null)
  const notify = useCallback((msg: string) => {
    setToastText(msg)
    window.setTimeout(() => setToastText((cur) => (cur === msg ? null : cur)), 3200)
  }, [])

  // View & UI states
  const [viewMode, setViewMode] = useState<'space' | 'call'>(() => (searchParams.get('gallery') === 'true' ? 'call' : 'space'))
  const [isSidebarOpen, setIsSidebarOpen] = useState(true)
  const [isSpaceMenuOpen, setIsSpaceMenuOpen] = useState(false)
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false)
  const [isProfilePopoverOpen, setIsProfilePopoverOpen] = useState(false)
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false)
  const [isCustomStatusOpen, setIsCustomStatusOpen] = useState(false)
  const [isUserPrefOpen, setIsUserPrefOpen] = useState(false)
  const [isInviteOpen, setIsInviteOpen] = useState(false)
  const [isOfficeHoursOpen, setIsOfficeHoursOpen] = useState(false)
  const [isSpaceSettingsOpen, setIsSpaceSettingsOpen] = useState(false)
  const [isAnalyticsOpen, setIsAnalyticsOpen] = useState(false)
  const [isActivitiesOpen, setIsActivitiesOpen] = useState(false)
  const [isMeetingChatsOpen, setIsMeetingChatsOpen] = useState(false)
  const [isCalendarOpen, setIsCalendarOpen] = useState(false)
  const [isQuickSearchOpen, setIsQuickSearchOpen] = useState(false)
  const [officeNotifications, setOfficeNotifications] = useState<AppNotification[]>([])

  // Chat & Notification states
  const [isDirectChatOpen, setIsDirectChatOpen] = useState(false)
  const [isCallChatOpen, setIsCallChatOpen] = useState(false)
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null)
  const [activeChannelName, setActiveChannelName] = useState<string | null>(null)
  const [previewLightbox, setPreviewLightbox] = useState<{ images: LightboxImageItem[]; index: number } | null>(null)
  const [showNotificationBanner, setShowNotificationBanner] = useState<boolean>(() => {
    try {
      if (localStorage.getItem('cosmos_notif_banner_dismissed') === 'true') return false
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') return false
      return true
    } catch {
      return false
    }
  })

  // Media & LiveKit states
  const [isMuted, setIsMuted] = useState(true)
  const [isCameraOff, setIsCameraOff] = useState(true)
  const [isHandRaised, setIsHandRaised] = useState(false)
  const [isPipVisible, setIsPipVisible] = useState(true)
  const [isDocPipOpen, setIsDocPipOpen] = useState(false)
  const [docPipContainer, setDocPipContainer] = useState<HTMLElement | null>(null)
  const [localVideoTrack, setLocalVideoTrack] = useState<VideoTrack | MediaStreamTrack | null>(null)
  const [localAudioTrack, setLocalAudioTrack] = useState<AudioTrack | MediaStreamTrack | null>(null)
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null)
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null)
  const [localScreenTrack, setLocalScreenTrack] = useState<Track | MediaStreamTrack | MediaStream | null>(null)
  const [isLocalScreenSharing, setIsLocalScreenSharing] = useState(false)
  const [showCallScreenPreview, setShowCallScreenPreview] = useState(false)
  const [remoteTracks, setRemoteTracks] = useState<Record<string, RemoteMediaEntry>>({})

  const roomRef = useRef<LiveKitRoom | null>(null)
  const localVideoStreamRef = useRef<MediaStream | null>(null)
  const localAudioStreamRef = useRef<MediaStream | null>(null)
  const localScreenStreamRef = useRef<MediaStream | null>(null)
  const docPipWindowRef = useRef<Window | null>(null)
  const isTogglingCameraRef = useRef(false)
  const isMutedRef = useRef(isMuted)
  const isCameraOffRef = useRef(isCameraOff)
  const isLocalScreenSharingRef = useRef(isLocalScreenSharing)

  useEffect(() => {
    isMutedRef.current = isMuted
    isCameraOffRef.current = isCameraOff
    isLocalScreenSharingRef.current = isLocalScreenSharing
  }, [isMuted, isCameraOff, isLocalScreenSharing])

  // Backend data: rooms, contacts, presence, locks & knocks
  const [backendRooms, setBackendRooms] = useState<Room[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [presences, setPresences] = useState<Presence[]>([])
  const [roomMessagesByKey, setRoomMessagesByKey] = useState<Record<string, ChatMessage[]>>({})
  const [isSendingRoomMsg, setIsSendingRoomMsg] = useState(false)
  const [floatingRoomToast, setFloatingRoomToast] = useState<{ roomName: string; senderName: string; text: string } | null>(null)
  const prevMsgCountRef = useRef(0)

  const [roomLocks, setRoomLocks] = useState<Record<string, RoomLockState>>({})
  const [incomingKnocks, setIncomingKnocks] = useState<RoomKnockRequest[]>([])
  const [incomingMeetingJoinReqs, setIncomingMeetingJoinReqs] = useState<RoomJoinRequest[]>([])
  const [respondingMeetingReqIds, setRespondingMeetingReqIds] = useState<Record<string, boolean>>({})
  const [knockModalRoom, setKnockModalRoom] = useState<string | null>(null)
  const [pendingKnockRoom, setPendingKnockRoom] = useState<string | null>(null)
  const [isTogglingLock, setIsTogglingLock] = useState(false)
  const [isSendingKnock, setIsSendingKnock] = useState(false)
  const [respondingKnockIds, setRespondingKnockIds] = useState<Record<string, boolean>>({})
  const roomLocksRef = useRef<Record<string, RoomLockState>>({})
  const handledKnockOutcomesRef = useRef<Set<string>>(new Set())
  const seenIncomingKnockIdsRef = useRef<Set<string>>(new Set())
  const approvedEntryRoomsRef = useRef<Set<string>>(new Set())
  const leavingTimerRef = useRef<number | null>(null)

  // Option A Guest access control states (Cosmos port)
  const [guestAccessMode, setGuestAccessMode] = useState<'specific_room' | 'all_offices'>('specific_room')
  const [allowedRooms, setAllowedRooms] = useState<string[]>(() => {
    const r = searchParams.get('room')
    return r ? [r] : ['reception']
  })
  const [pendingGuestRequests, setPendingGuestRequests] = useState<GuestRoomAccessRequest[]>([])
  const [guestRequestModalZone, setGuestRequestModalZone] = useState<OfficeZone | null>(null)
  const [guestRequestStatus, setGuestRequestStatus] = useState<'pending' | 'approved_room' | 'approved_all' | 'rejected'>('pending')
  const [respondingGuestIds, setRespondingGuestIds] = useState<Record<string, boolean>>({})
  const guestAccessRef = useRef<{ mode: 'specific_room' | 'all_offices'; allowed: string[] }>({
    mode: 'specific_room',
    allowed: searchParams.get('room') ? [searchParams.get('room')!] : ['reception'],
  })
  useEffect(() => {
    guestAccessRef.current = { mode: guestAccessMode, allowed: allowedRooms }
  }, [guestAccessMode, allowedRooms])

  // Map walking states
  const initialRoomParam = searchParams.get('room')
  const initialZoneObj = initialRoomParam ? OFFICE_ZONES.find((z) => z.id === initialRoomParam) : null
  const [myPos, setMyPos] = useState<{ x: number; y: number }>(() =>
    initialZoneObj
      ? { x: Math.round(initialZoneObj.x + initialZoneObj.width / 2), y: Math.round(initialZoneObj.y + initialZoneObj.height / 2) }
      : { x: 270, y: 725 },
  )
  const [targetPos, setTargetPos] = useState<{ x: number; y: number } | null>(null)
  const [isWalking, setIsWalking] = useState(false)
  const [facingDirection, setFacingDirection] = useState<'left' | 'right'>('right')
  const [activeZone, setActiveZone] = useState<string | null>(() => initialZoneObj?.name ?? 'Reception Area')
  const activeZoneRef = useRef<string | null>(activeZone)
  const moveToZoneRef = useRef<(zone: OfficeZone, bypassLock?: boolean) => void>(() => {})
  useEffect(() => {
    activeZoneRef.current = activeZone
  }, [activeZone])
  const [zoom, setZoom] = useState<number>(0.78)

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const updateFit = () => {
      if (manualZoomRef.current) return
      const w = el.clientWidth
      const h = el.clientHeight
      if (w <= 0 || h <= 0) return
      const ideal = Math.min((w - 92) / FLOOR_WIDTH, (h - 24) / FLOOR_HEIGHT)
      setZoom(Math.max(0.45, Math.min(1.05, +ideal.toFixed(2))))
    }
    updateFit()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(updateFit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [viewMode])

  const playNotificationChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      const osc1 = ctx.createOscillator()
      const osc2 = ctx.createOscillator()
      const gain = ctx.createGain()
      osc1.type = 'sine'
      osc2.type = 'sine'
      osc1.frequency.setValueAtTime(587.33, ctx.currentTime)
      osc2.frequency.setValueAtTime(880, ctx.currentTime + 0.12)
      gain.gain.setValueAtTime(0.15, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42)
      osc1.connect(gain)
      osc2.connect(gain)
      gain.connect(ctx.destination)
      osc1.start(ctx.currentTime)
      osc2.start(ctx.currentTime + 0.12)
      osc1.stop(ctx.currentTime + 0.12)
      osc2.stop(ctx.currentTime + 0.42)
    } catch {
      /* audio blocked before interaction */
    }
  }, [])

  const triggerDesktopNotification = useCallback(
    (title: string, body: string) => {
      playNotificationChime()
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(title, { body, icon: getAvatarUrl({ name: myDisplayName, avatar_seed: profile.avatar_seed }) })
        } catch {
          /* ignore */
        }
      }
    },
    [playNotificationChime, myDisplayName, profile.avatar_seed],
  )

  const handleEnableNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setShowNotificationBanner(false)
      return
    }
    try {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (perm === 'granted') {
        playNotificationChime()
        notify('Desktop notifications enabled!')
        localStorage.setItem('cosmos_notif_banner_dismissed', 'true')
      }
    } catch {
      /* ignore */
    }
    setShowNotificationBanner(false)
  }

  const syncPresence = useCallback(
    (x: number, y: number, desk?: string, statusOverride?: PresenceStatus) => {
      const status: PresenceStatus =
        statusOverride ?? (profile.status_mode === 'Away' ? 'OFFLINE' : profile.status_mode === 'Listening' ? 'BUSY' : 'ONLINE')
      presenceService
        .update({
          x: Math.round(x),
          y: Math.round(y),
          desk,
          status,
          is_muted: isMutedRef.current,
          is_camera_on: !isCameraOffRef.current,
        })
        .catch(() => {})
    },
    [profile.status_mode],
  )

  // Initial rooms + contacts + presence fetch & polling
  useEffect(() => {
    let alive = true
    roomService
      .list({ page: 1, page_size: 100 })
      .then((res) => {
        if (!alive) return
        if (res.items.length > 0) {
          setBackendRooms(res.items)
          return
        }
        roomService
          .create({
            name: 'Main Office',
            type: 'TEMPORARY',
            capacity: 50,
            description: 'Virtual office shared space',
          })
          .then((created) => {
            if (alive && created) setBackendRooms([created])
          })
          .catch(() => {
            if (alive) setBackendRooms([])
          })
      })
      .catch(() => {})
    const refreshContacts = () => {
      roomService
        .contacts()
        .then((list) => {
          if (alive) setContacts(list.filter((c) => c.user_id !== me?.id))
        })
        .catch(() => {})
    }
    refreshContacts()
    const contactsIv = window.setInterval(refreshContacts, 5000)
    return () => {
      alive = false
      window.clearInterval(contactsIv)
    }
  }, [me?.id, isDirectChatOpen])

  useEffect(() => {
    roomLocksRef.current = roomLocks
  }, [roomLocks])

  const isZoneBlockedByLock = useCallback((zoneName: string | null | undefined): boolean => {
    if (!zoneName) return false
    const lock = roomLocksRef.current[zoneName]
    if (!lock?.is_locked) return false
    if (activeZoneRef.current === zoneName) return false
    if (approvedEntryRoomsRef.current.has(zoneName)) return false
    return true
  }, [])

  const refreshRoomLocks = useCallback(async () => {
    try {
      const snapshot = await roomService.locks()
      const lockMap: Record<string, RoomLockState> = {}
      snapshot.locks.forEach((l) => {
        lockMap[l.room_name] = l
      })
      roomLocksRef.current = lockMap
      setRoomLocks(lockMap)
      const visibleIncoming = canManageRoomLocks ? snapshot.incoming_knocks : []
      setIncomingKnocks(visibleIncoming)

      visibleIncoming.forEach((k) => {
        if (!seenIncomingKnockIdsRef.current.has(k.id)) {
          seenIncomingKnockIdsRef.current.add(k.id)
          triggerDesktopNotification('Someone is Knocking', `${k.requester_name} wants to enter ${k.room_name}`)
        }
      })

      snapshot.my_knocks.forEach((k) => {
        const outcomeKey = `${k.id}:${k.status}`
        if (k.status === 'APPROVED' && !handledKnockOutcomesRef.current.has(outcomeKey)) {
          handledKnockOutcomesRef.current.add(outcomeKey)
          setPendingKnockRoom((cur) => (cur === k.room_name ? null : cur))
          approvedEntryRoomsRef.current.add(k.room_name)
          notify(`🚪 Entry approved for ${k.room_name}!`)
          const targetZone = OFFICE_ZONES.find((z) => z.name === k.room_name)
          if (targetZone) {
            setViewMode('space')
            moveToZoneRef.current(targetZone, true)
          }
        } else if (k.status === 'DECLINED' && !handledKnockOutcomesRef.current.has(outcomeKey)) {
          handledKnockOutcomesRef.current.add(outcomeKey)
          setPendingKnockRoom((cur) => (cur === k.room_name ? null : cur))
          notify(`🚫 Your knock for ${k.room_name} was declined.`)
        } else if (k.status === 'CANCELLED' && !handledKnockOutcomesRef.current.has(outcomeKey)) {
          handledKnockOutcomesRef.current.add(outcomeKey)
          setPendingKnockRoom((cur) => (cur === k.room_name ? null : cur))
        }
      })
    } catch {
      /* ignore polling error */
    }
  }, [canManageRoomLocks, notify, triggerDesktopNotification])

  const handleToggleRoomLock = useCallback(
    async (nextLocked: boolean) => {
      if (!canManageRoomLocks || !isLockableZone(activeZone) || isTogglingLock) return
      setIsTogglingLock(true)
      try {
        const updated = await roomService.toggleLock(activeZone, nextLocked)
        setRoomLocks((prev) => {
          const next = { ...prev }
          if (updated.is_locked) next[activeZone] = updated
          else delete next[activeZone]
          roomLocksRef.current = next
          return next
        })
        notify(updated.is_locked ? `🔒 Locked ${activeZone}.` : `🔓 Unlocked ${activeZone}.`)
        void refreshRoomLocks()
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          `Could not ${nextLocked ? 'lock' : 'unlock'} ${activeZone}.`
        notify(detail)
      } finally {
        setIsTogglingLock(false)
      }
    },
    [activeZone, canManageRoomLocks, isTogglingLock, notify, refreshRoomLocks],
  )

  const handleSendKnock = useCallback(
    async (roomName: string) => {
      if (isSendingKnock) return
      setIsSendingKnock(true)
      try {
        await roomService.knock(roomName)
        setPendingKnockRoom(roomName)
        setKnockModalRoom(null)
        notify(`🚪 Knocked on ${roomName}. Waiting for the lock owner...`)
        void refreshRoomLocks()
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          `Could not knock on ${roomName}.`
        notify(detail)
        setKnockModalRoom(null)
        void refreshRoomLocks()
      } finally {
        setIsSendingKnock(false)
      }
    },
    [isSendingKnock, notify, refreshRoomLocks],
  )

  const handleRespondKnock = useCallback(
    async (knockId: string, roomName: string, action: 'approve' | 'decline') => {
      if (respondingKnockIds[knockId]) return
      setRespondingKnockIds((prev) => ({ ...prev, [knockId]: true }))
      try {
        await roomService.respondKnock(knockId, action)
        setIncomingKnocks((prev) => prev.filter((k) => k.id !== knockId))
        notify(action === 'approve' ? `✅ Let colleague into ${roomName}.` : `🚫 Declined knock for ${roomName}.`)
        void refreshRoomLocks()
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          'Only the current lock owner can respond.'
        notify(detail)
        void refreshRoomLocks()
      } finally {
        setRespondingKnockIds((prev) => {
          const next = { ...prev }
          delete next[knockId]
          return next
        })
      }
    },
    [respondingKnockIds, notify, refreshRoomLocks],
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial room-lock snapshot; the interval below keeps it fresh
    void refreshRoomLocks()
    const iv = window.setInterval(() => {
      void refreshRoomLocks()
    }, 1500)
    return () => window.clearInterval(iv)
  }, [refreshRoomLocks])

  useEffect(() => {
    if (isGuestUser) return
    let alive = true
    const loadJoinReqs = () => {
      roomService
        .incomingJoinRequests()
        .then((reqs) => {
          if (alive) setIncomingMeetingJoinReqs(reqs)
        })
        .catch(() => {})
    }
    loadJoinReqs()
    const iv = window.setInterval(loadJoinReqs, 3500)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [isGuestUser])

  const handleRespondMeetingJoin = useCallback(
    async (req: RoomJoinRequest, action: 'approve' | 'decline') => {
      if (respondingMeetingReqIds[req.id]) return
      setRespondingMeetingReqIds((p) => ({ ...p, [req.id]: true }))
      try {
        await roomService.respondJoinRequest(req.id, action)
        setIncomingMeetingJoinReqs((p) => p.filter((r) => r.id !== req.id))
        notify(
          action === 'approve'
            ? `✅ Let ${req.requester_name} into ${req.room_name}.`
            : `🚫 Declined ${req.requester_name} for ${req.room_name}.`,
        )
      } catch {
        notify('Could not respond to meeting request.')
      } finally {
        setRespondingMeetingReqIds((p) => {
          const next = { ...p }
          delete next[req.id]
          return next
        })
      }
    },
    [respondingMeetingReqIds, notify],
  )

  const isZoneRestrictedForGuest = useCallback(
    (zone: OfficeZone | null | undefined): boolean => {
      if (!isGuestUser || !zone) return false
      const { mode, allowed } = guestAccessRef.current
      if (mode === 'all_offices') return false
      if (zone.id === 'reception' || zone.name === 'Reception Area') return false
      return !allowed.includes(zone.id) && !allowed.includes(zone.name)
    },
    [isGuestUser],
  )

  const triggerGuestAccessRequest = useCallback(
    async (zone: OfficeZone) => {
      setGuestRequestModalZone(zone)
      setGuestRequestStatus('pending')
      try {
        const res = await roomService.requestGuestAccess(zone.id, zone.name)
        if (res.status === 'approved_room' || res.status === 'approved_all') {
          setGuestRequestStatus(res.status)
          if (res.status === 'approved_all') {
            setGuestAccessMode('all_offices')
            guestAccessRef.current.mode = 'all_offices'
          } else {
            setAllowedRooms((prev) => {
              const next = prev.includes(zone.id) ? prev : [...prev, zone.id]
              guestAccessRef.current.allowed = next
              return next
            })
          }
          moveToZoneRef.current(zone)
          window.setTimeout(() => setGuestRequestModalZone(null), 1000)
          return
        }
        notify(`Permission request for ${zone.name} sent to Admin / Team Lead.`)
      } catch {
        /* ignore request send error */
      }
    },
    [notify],
  )

  const handleRespondGuestRequest = useCallback(
    async (requestId: string, action: 'approve_room' | 'approve_all' | 'reject') => {
      if (respondingGuestIds[requestId]) return
      setRespondingGuestIds((prev) => ({ ...prev, [requestId]: true }))
      try {
        const res = await roomService.respondGuestAccess(requestId, action)
        setPendingGuestRequests((prev) => prev.filter((r) => r.id !== requestId))
        if (action === 'approve_room') {
          notify(`Allowed ${res.guest_name} into ${res.requested_room_name} only.`)
        } else if (action === 'approve_all') {
          notify(`Granted full office access to ${res.guest_name}!`)
        } else {
          notify(`Declined access request for ${res.guest_name}.`)
        }
      } catch (err: unknown) {
        const detail =
          (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          'Only Admins, Managers, or Team Leads can respond.'
        notify(detail)
      } finally {
        setRespondingGuestIds((prev) => {
          const next = { ...prev }
          delete next[requestId]
          return next
        })
      }
    },
    [respondingGuestIds, notify],
  )

  // Guest: load granted access mode & allowed rooms
  useEffect(() => {
    if (!isGuestUser) return
    let alive = true
    const loadStatus = () => {
      roomService
        .guestAccessStatus()
        .then((res) => {
          if (!alive) return
          setGuestAccessMode(res.access_mode)
          setAllowedRooms(res.allowed_rooms)
          guestAccessRef.current = { mode: res.access_mode, allowed: res.allowed_rooms }
        })
        .catch(() => {})
    }
    loadStatus()
    const iv = window.setInterval(loadStatus, 4000)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [isGuestUser])

  // Guest: fast poll while waiting on permission modal
  useEffect(() => {
    if (!isGuestUser || !guestRequestModalZone || guestRequestStatus !== 'pending') return
    let alive = true
    const pollStatus = async () => {
      try {
        const res = await roomService.guestAccessStatus()
        if (!alive) return
        if (res.access_mode === 'all_offices') {
          setGuestAccessMode('all_offices')
          setAllowedRooms(res.allowed_rooms)
          guestAccessRef.current = { mode: 'all_offices', allowed: res.allowed_rooms }
          setGuestRequestStatus('approved_all')
          notify('🎉 Full office access approved! You can now enter any room.')
          moveToZoneRef.current(guestRequestModalZone)
          window.setTimeout(() => setGuestRequestModalZone(null), 1600)
          return
        }
        const latest = res.latest_request
        if (latest && latest.requested_room === guestRequestModalZone.id) {
          if (latest.status === 'approved_room') {
            setAllowedRooms(res.allowed_rooms)
            guestAccessRef.current = { mode: res.access_mode, allowed: res.allowed_rooms }
            setGuestRequestStatus('approved_room')
            notify(`✅ Entry granted for ${guestRequestModalZone.name}!`)
            moveToZoneRef.current(guestRequestModalZone)
            window.setTimeout(() => setGuestRequestModalZone(null), 1600)
          } else if (latest.status === 'rejected') {
            setGuestRequestStatus('rejected')
            notify(`🚫 Access to ${guestRequestModalZone.name} was declined.`)
          }
        }
      } catch {
        /* ignore poll errors */
      }
    }
    const iv = window.setInterval(() => void pollStatus(), 1500)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [isGuestUser, guestRequestModalZone, guestRequestStatus, notify])

  // Admin / Manager / Team Lead: poll pending Guest access requests
  useEffect(() => {
    if (!isAdminOrOwner) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the list when the viewer is not an approver
      setPendingGuestRequests([])
      return
    }
    let alive = true
    const loadPending = () => {
      roomService
        .pendingGuestAccess()
        .then((rows) => {
          if (alive) setPendingGuestRequests(rows)
        })
        .catch(() => {})
    }
    loadPending()
    const iv = window.setInterval(loadPending, 2000)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [isAdminOrOwner])

  useEffect(() => {
    if (leavingTimerRef.current !== null) {
      window.clearTimeout(leavingTimerRef.current)
      leavingTimerRef.current = null
    }
    let alive = true
    presenceService
      .update({ x: myPos.x, y: myPos.y, desk: activeZone ?? 'Reception Area', is_muted: true, is_camera_on: false, status: 'ONLINE' })
      .catch(() => {})
    const load = () => {
      presenceService
        .list()
        .then((rows) => {
          if (alive) setPresences(rows.filter((r) => r.user_id !== me?.id))
        })
        .catch(() => {})
    }
    load()
    const iv = window.setInterval(load, 1500)
    const heartbeatIv = window.setInterval(() => {
      presenceService.update({}).catch(() => {})
    }, 20000)
    const handlePageHide = () => {
      const token = tokenStore.getAccessToken()
      const baseUrl = (env.apiBaseUrl || '').replace(/\/$/, '')
      if (token && baseUrl && typeof fetch === 'function') {
        void fetch(`${baseUrl}/presence/update`, {
          method: 'POST',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ status: 'OFFLINE', is_camera_on: false, is_muted: true }),
        }).catch(() => {})
      } else {
        presenceService.update({ status: 'OFFLINE', is_camera_on: false, is_muted: true }).catch(() => {})
      }
    }
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      alive = false
      window.clearInterval(iv)
      window.clearInterval(heartbeatIv)
      window.removeEventListener('pagehide', handlePageHide)
      leavingTimerRef.current = window.setTimeout(() => {
        presenceService.update({ status: 'OFFLINE', is_camera_on: false, is_muted: true }).catch(() => {})
      }, 150)
    }
    // Initial mount presence seed + poll
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id])

  // LiveKit connection to the organization's shared office room. EVERYONE must join the same LiveKit room or
  // colleagues cannot see each other's camera. The rooms list is newest-first and grows when someone opens a
  // zone's chat, so "the first room" differed between people. Pick it deterministically instead: the room named
  // "Main Office", else the oldest room (ties broken by id). Adding rooms never changes this choice.
  const primaryRoomId = useMemo(() => pickOfficeRoomId(backendRooms), [backendRooms])
  // "Coming to you" alerts: who announced themselves recently (so the saved notification is not shown twice).
  const recentVisitorsRef = useRef<Map<string, number>>(new Map())
  const republishRef = useRef<() => void>(() => {})
  const videoErrorRef = useRef<(message: string) => void>(() => {})
  const visitAlertRef = useRef<(from: string) => void>(() => {})
  useEffect(() => {
    if (!primaryRoomId) { console.warn('[Trackora LiveKit] no office room available - video disabled'); return }
    let alive = true
    let connectedRoom: LiveKitRoom | null = null

    const connectOffice = async () => {
      try {
        const tokenRes = await roomService.token(primaryRoomId)
        if (!tokenRes?.token || !tokenRes?.server_url) console.warn('[Trackora LiveKit] missing token/server_url', tokenRes)
        if (!alive || !tokenRes.token || !tokenRes.server_url) return

        const room = new LiveKitRoom({
          adaptiveStream: false,
          dynacast: false,
          videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
        })
        connectedRoom = room
        roomRef.current = room

        const setTrackForParticipant = (
          p: RemoteParticipant,
          kind: 'video' | 'audio' | 'screen',
          val: VideoTrack | AudioTrack | null,
        ) => {
          const field = kind === 'video' ? 'videoTrack' : kind === 'audio' ? 'audioTrack' : 'screenTrack'
          setRemoteTracks((prev) => {
            const next = { ...prev }
            const keys = [p.identity, p.identity.toLowerCase(), p.name, p.name?.toLowerCase()].filter((k): k is string => Boolean(k))
            for (const k of keys) {
              next[k] = { ...next[k], [field]: val }
            }
            return next
          })
        }

        room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (pub.source === Track.Source.ScreenShare) {
            setTrackForParticipant(participant, 'screen', track as VideoTrack)
          } else if (pub.source === Track.Source.Camera) {
            console.info('[Trackora LiveKit] remote CAMERA subscribed from', participant.identity)
            setTrackForParticipant(participant, 'video', track as VideoTrack)
          } else if (pub.source === Track.Source.Microphone) {
            setTrackForParticipant(participant, 'audio', track as AudioTrack)
          }
        })

        room.on(RoomEvent.TrackUnsubscribed, (_track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (pub.source === Track.Source.ScreenShare) {
            setTrackForParticipant(participant, 'screen', null)
          } else if (pub.source === Track.Source.Camera) {
            setTrackForParticipant(participant, 'video', null)
          } else if (pub.source === Track.Source.Microphone) {
            setTrackForParticipant(participant, 'audio', null)
          }
        })

        room.on(RoomEvent.TrackUnpublished, (pub: RemoteTrackPublication, participant: RemoteParticipant) => {
          if (pub.source === Track.Source.ScreenShare) {
            setTrackForParticipant(participant, 'screen', null)
          } else if (pub.source === Track.Source.Camera) {
            setTrackForParticipant(participant, 'video', null)
          } else if (pub.source === Track.Source.Microphone) {
            setTrackForParticipant(participant, 'audio', null)
          }
        })

        room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
          setTrackForParticipant(participant, 'video', null)
          setTrackForParticipant(participant, 'audio', null)
          setTrackForParticipant(participant, 'screen', null)
        })

        room.on(RoomEvent.DataReceived, (payload: Uint8Array, _participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
          if (topic !== VISIT_TOPIC) return
          try {
            const msg = JSON.parse(new TextDecoder().decode(payload)) as { type?: string; from?: string }
            if (msg.type === 'visit' && msg.from) visitAlertRef.current(String(msg.from).slice(0, 120))
          } catch {
            /* ignore malformed data */
          }
        })

        // Publish whatever camera / microphone is already on, every time the room (re)connects. A camera or mic
        // turned on while the room was still connecting was otherwise never sent, so colleagues saw and heard
        // nothing while you saw yourself. Runs one at a time, so a track is never published twice.
        const publishLocalMedia = async () => {
          if (!alive || room.state !== 'connected') return
          const lp = room.localParticipant
          const cam = localVideoStreamRef.current?.getVideoTracks()[0]
          if (cam && cam.readyState === 'live' && !lp.getTrackPublication(Track.Source.Camera)) {
            await lp.publishTrack(cam, { name: 'camera', source: Track.Source.Camera })
              .then(() => console.info('[Trackora LiveKit] camera PUBLISHED to room'))
              .catch((e) => console.error('[Trackora LiveKit] camera publish FAILED', e))
          }
          const mic = localAudioStreamRef.current?.getAudioTracks()[0]
          if (mic && mic.readyState === 'live' && !lp.getTrackPublication(Track.Source.Microphone)) {
            await lp.publishTrack(mic, { name: 'microphone', source: Track.Source.Microphone }).catch(() => {})
          }
          const scr = localScreenStreamRef.current?.getVideoTracks()[0]
          if (scr && scr.readyState === 'live' && !lp.getTrackPublication(Track.Source.ScreenShare)) {
            await lp.publishTrack(scr, { name: 'screen-share', source: Track.Source.ScreenShare }).catch(() => {})
          }
        }
        let publishing: Promise<void> = Promise.resolve()
        const queuePublish = () => { publishing = publishing.then(publishLocalMedia).catch(() => {}) }
        republishRef.current = queuePublish
        room.on(RoomEvent.Connected, queuePublish)
        room.on(RoomEvent.Reconnected, queuePublish)
        room.on(RoomEvent.Disconnected, (reason) => console.warn('[Trackora LiveKit] DISCONNECTED', reason))

        // No artificial time limit: LiveKit has its own. The old 6-second race gave up on slower networks while
        // the room still connected in the background, and then nothing was ever published.
        await room.connect(tokenRes.server_url, tokenRes.token)
        if (!alive) return
        queuePublish()
        // Sync any already-subscribed remote tracks (e.g. a presenter who started sharing before we joined).
        room.remoteParticipants.forEach((rp) => {
          rp.trackPublications.forEach((pub) => {
            if (!pub.isSubscribed || !pub.track || pub.isMuted) return
            if (pub.source === Track.Source.ScreenShare) {
              setTrackForParticipant(rp, 'screen', pub.track as VideoTrack)
            } else if (pub.source === Track.Source.Camera) {
              setTrackForParticipant(rp, 'video', pub.track as VideoTrack)
            } else if (pub.source === Track.Source.Microphone) {
              setTrackForParticipant(rp, 'audio', pub.track as AudioTrack)
            }
          })
        })
        console.info('[Trackora LiveKit] CONNECTED to room', primaryRoomId, '- existing remotes:', Array.from(room.remoteParticipants.values()).map((rp) => rp.identity))
        room.on(RoomEvent.ParticipantConnected, (rp: RemoteParticipant) => console.info('[Trackora LiveKit] participant JOINED:', rp.identity, rp.name))
      } catch (e) {
        console.error('[Trackora LiveKit] office connect FAILED - falling back to avatars', e)
        if (alive) {
          const reason = e instanceof Error ? e.message : String(e)
          videoErrorRef.current(`Video and audio could not connect, so colleagues cannot see or hear you (${reason.slice(0, 120)}). Reload the page to try again.`)
        }
      }
    }

    void connectOffice()
    return () => {
      alive = false
      if (connectedRoom) void connectedRoom.disconnect()
      roomRef.current = null
    }
  }, [primaryRoomId])

  const closeDocumentPip = useCallback(() => {
    if (docPipWindowRef.current && !docPipWindowRef.current.closed) docPipWindowRef.current.close()
    setIsDocPipOpen(false)
    setDocPipContainer(null)
    docPipWindowRef.current = null
  }, [])

  const cleanupMedia = useCallback(() => {
    closeDocumentPip()
    if (roomRef.current) {
      void roomRef.current.disconnect()
      roomRef.current = null
    }
    localVideoStreamRef.current?.getTracks().forEach((t) => t.stop())
    localVideoStreamRef.current = null
    localAudioStreamRef.current?.getTracks().forEach((t) => t.stop())
    localAudioStreamRef.current = null
    localScreenStreamRef.current?.getTracks().forEach((t) => t.stop())
    localScreenStreamRef.current = null
    setLocalVideoTrack(null)
    setLocalAudioTrack(null)
    setCameraStream(null)
    setScreenStream(null)
    setLocalScreenTrack(null)
    setIsLocalScreenSharing(false)
    setShowCallScreenPreview(false)
  }, [closeDocumentPip])

  const leaveOffice = useCallback(() => {
    presenceService.update({ status: 'OFFLINE', is_camera_on: false, is_muted: true }).catch(() => {})
    cleanupMedia()
    if (isGuestUser) {
      void useAuthStore.getState().logout().finally(() => navigate('/login', { replace: true }))
      return
    }
    navigate(base === '/me/rooms' ? '/me' : '/dashboard')
  }, [cleanupMedia, navigate, base, isGuestUser])

  useEffect(() => () => cleanupMedia(), [cleanupMedia])

  const isScreenSharingRef = useRef(false)
  const nearbyRemoteScreenRef = useRef<{ id: string; name: string; track: VideoTrack } | null>(null)

  const openDocumentPip = useCallback(async () => {
    const winObj = window as unknown as { documentPictureInPicture?: { requestWindow: (opts: { width: number; height: number }) => Promise<Window> } }
    if (!winObj.documentPictureInPicture) {
      notify('Picture-in-Picture widget is active inside this tab.')
      return
    }
    try {
      if (docPipWindowRef.current && !docPipWindowRef.current.closed) {
        docPipWindowRef.current.focus()
        return
      }
      const pipWin = await winObj.documentPictureInPicture.requestWindow({ width: isScreenSharingRef.current || !isCameraOff ? 460 : 340, height: 260 })
      docPipWindowRef.current = pipWin
      pipWin.document.body.style.margin = '0'
      pipWin.document.body.style.backgroundColor = '#0c0d19'
      setDocPipContainer(pipWin.document.body)
      setIsDocPipOpen(true)
      pipWin.addEventListener('pagehide', () => {
        setIsDocPipOpen(false)
        setDocPipContainer(null)
        docPipWindowRef.current = null
      })
    } catch {
      /* ignore user/browser denial */
    }
  }, [isCameraOff, notify])

  const toggleMicrophone = async () => {
    const nextMuted = !isMuted
    if (!nextMuted) {
      let activeTrack: MediaStreamTrack | AudioTrack | null = null
      if (roomRef.current?.state === 'connected') {
        try {
          await roomRef.current.localParticipant.setMicrophoneEnabled(true)
          const pub = Array.from(roomRef.current.localParticipant.audioTrackPublications.values())[0]
          if (pub?.track) activeTrack = pub.track as AudioTrack
        } catch {
          /* fallback below */
        }
      }
      if (!activeTrack) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          localAudioStreamRef.current = stream
          activeTrack = stream.getAudioTracks()[0] ?? null
          if (roomRef.current?.state === 'connected' && activeTrack) {
            await roomRef.current.localParticipant
              .publishTrack(activeTrack, { name: 'microphone', source: Track.Source.Microphone })
              .catch(() => {})
          }
        } catch (err) {
          const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
          notify(denied ? 'Microphone permission denied. Allow mic access in browser settings.' : 'Microphone unavailable or busy.')
          return
        }
      }
      setLocalAudioTrack(activeTrack)
      setIsMuted(false)
      presenceService.update({ is_muted: false }).catch(() => {})
    } else {
      if (roomRef.current?.state === 'connected') {
        const lp = roomRef.current.localParticipant
        try {
          const ownMic = localAudioStreamRef.current?.getAudioTracks()[0]
          const pub = lp.getTrackPublication(Track.Source.Microphone)
          if (ownMic && pub?.track && pub.track.mediaStreamTrack === ownMic) {
            await lp.unpublishTrack(pub.track)   // a raw mic we published: remove it, so unmuting creates a new one
          } else {
            await lp.setMicrophoneEnabled(false)
          }
        } catch {
          /* ignore */
        }
      }
      localAudioStreamRef.current?.getAudioTracks().forEach((t) => t.stop())
      localAudioStreamRef.current = null
      setLocalAudioTrack(null)
      setIsMuted(true)
      presenceService.update({ is_muted: true }).catch(() => {})
    }
  }

  const toggleCamera = async () => {
    if (isTogglingCameraRef.current) return
    isTogglingCameraRef.current = true
    const nextOff = !isCameraOff
    if (!nextOff) {
      try {
        let stream: MediaStream | null = null
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } })
        } catch (primaryErr) {
          const primaryDenied =
            primaryErr instanceof DOMException &&
            (primaryErr.name === 'NotAllowedError' || primaryErr.name === 'PermissionDeniedError')
          if (primaryDenied) throw primaryErr
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: true })
          } catch (fallbackErr) {
            const fallbackDenied =
              fallbackErr instanceof DOMException &&
              (fallbackErr.name === 'NotAllowedError' || fallbackErr.name === 'PermissionDeniedError')
            if (fallbackDenied) throw fallbackErr
            stream = createVirtualCameraStream(myDisplayName)
            notify('Physical camera busy or missing — virtual camera active.')
          }
        }
        if (stream) {
          localVideoStreamRef.current = stream
          setCameraStream(stream)
          const track = stream.getVideoTracks()[0] ?? null
          setLocalVideoTrack(track)
          setIsCameraOff(false)
          presenceService.update({ is_camera_on: true }).catch(() => {})
          // Published now if the room is connected, otherwise as soon as it connects.
          if (roomRef.current?.state === 'connected') republishRef.current()
          else console.warn('[Trackora LiveKit] camera will be published when the room connects - state:', roomRef.current?.state ?? 'not connected')
        }
      } catch {
        setIsCameraOff(true)
        notify('Camera permission denied.')
      } finally {
        isTogglingCameraRef.current = false
      }
    } else {
      setIsCameraOff(true)
      setCameraStream(null)
      setLocalVideoTrack(null)
      localVideoStreamRef.current?.getTracks().forEach((t) => t.stop())
      localVideoStreamRef.current = null
      if (roomRef.current?.localParticipant) {
        roomRef.current.localParticipant.videoTrackPublications.forEach((pub) => {
          if (pub.source === Track.Source.Camera && pub.track) {
            void roomRef.current?.localParticipant.unpublishTrack(pub.track).catch(() => {})
          }
        })
      }
      presenceService.update({ is_camera_on: false }).catch(() => {})
      isTogglingCameraRef.current = false
    }
  }

  const stopScreenShare = useCallback(() => {
    const lp = roomRef.current?.localParticipant
    if (lp) {
      lp.videoTrackPublications.forEach((pub) => {
        if (pub.source === Track.Source.ScreenShare && pub.track) {
          void lp.unpublishTrack(pub.track).catch(() => {})
        }
      })
      void lp.setScreenShareEnabled(false).catch(() => {})
    }
    localScreenStreamRef.current?.getTracks().forEach((t) => t.stop())
    localScreenStreamRef.current = null
    setScreenStream(null)
    setLocalScreenTrack(null)
    setIsLocalScreenSharing(false)
    setShowCallScreenPreview(false)
  }, [])

  const toggleScreenShare = async () => {
    if (isLocalScreenSharing) {
      stopScreenShare()
      return
    }
    const activeNearbyPresenter = nearbyRemoteScreenRef.current
    if (activeNearbyPresenter) {
      notify(`Only ${activeNearbyPresenter.name} can stop the current screen share.`)
      return
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      localScreenStreamRef.current = displayStream
      const track = displayStream.getVideoTracks()[0] ?? null
      setScreenStream(displayStream)
      setLocalScreenTrack(track || displayStream)
      setShowCallScreenPreview(false)
      setIsLocalScreenSharing(true)
      if (track) {
        track.onended = () => stopScreenShare()
        if (roomRef.current?.state === 'connected') {
          await roomRef.current.localParticipant
            .publishTrack(track, { name: 'screen-share', source: Track.Source.ScreenShare })
            .catch(() => {})
        } else {
          republishRef.current()
        }
      }
      notify('Screen sharing started.')
      void openDocumentPip()
    } catch {
      /* cancelled */
    }
  }

  // Smooth walk animation
  useEffect(() => {
    if (!targetPos) return
    const iv = window.setInterval(() => {
      setMyPos((prev) => {
        const dx = targetPos.x - prev.x
        const dy = targetPos.y - prev.y
        const dist = Math.hypot(dx, dy)
        if (dist < 8) {
          window.clearInterval(iv)
          setTargetPos(null)
          setIsWalking(false)
          syncPresence(targetPos.x, targetPos.y)
          return targetPos
        }
        const speed = 14
        return { x: Math.round(prev.x + (dx / dist) * speed), y: Math.round(prev.y + (dy / dist) * speed) }
      })
    }, 16)
    return () => window.clearInterval(iv)
  }, [targetPos, syncPresence])

  // Keyboard navigation + Cmd/Ctrl+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setIsQuickSearchOpen((v) => !v)
        return
      }
      const tag = (e.target as HTMLElement)?.tagName
      const isEditable = (e.target as HTMLElement)?.isContentEditable
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || isEditable) return

      const step = 24
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'A', 'S', 'D'].includes(e.key)) return
      e.preventDefault()
      setTargetPos(null)
      setIsWalking(false)
      setMyPos((prev) => {
        let nx = prev.x
        let ny = prev.y
        if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'w') ny -= step
        if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') ny += step
        if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') {
          nx -= step
          setFacingDirection('left')
        }
        if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') {
          nx += step
          setFacingDirection('right')
        }
        nx = Math.max(50, Math.min(FLOOR_WIDTH - 50, nx))
        ny = Math.max(50, Math.min(FLOOR_HEIGHT - 50, ny))
        const hitZone = OFFICE_ZONES.find((z) => nx >= z.x - 15 && nx <= z.x + z.width + 15 && ny >= z.y - 15 && ny <= z.y + z.height + 15)
        if (hitZone && isZoneRestrictedForGuest(hitZone)) {
          void triggerGuestAccessRequest(hitZone)
          return prev
        }
        if (hitZone && isZoneBlockedByLock(hitZone.name)) {
          setKnockModalRoom(hitZone.name)
          return prev
        }
        setActiveZone(hitZone?.name ?? null)
        syncPresence(nx, ny, hitZone?.name)
        return { x: nx, y: ny }
      })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [syncPresence, isZoneBlockedByLock, isZoneRestrictedForGuest, triggerGuestAccessRequest])

  const announceVisitRef = useRef<(x: number, y: number, zone?: string | null) => void>(() => {})

  const moveToZone = useCallback(
    (zone: OfficeZone, bypassLock = false) => {
      if (isZoneRestrictedForGuest(zone)) {
        void triggerGuestAccessRequest(zone)
        return
      }
      if (!bypassLock && isZoneBlockedByLock(zone.name)) {
        setKnockModalRoom(zone.name)
        return
      }
      if (bypassLock) {
        approvedEntryRoomsRef.current.delete(zone.name)
      }
      const seatX = Math.round(zone.x + zone.width / 2)
      const seatY = Math.round(zone.y + zone.height / 2)
      setFacingDirection(seatX < myPos.x ? 'left' : 'right')
      setIsWalking(true)
      setTargetPos({ x: seatX, y: seatY })
      setActiveZone(zone.name)
      setActiveChannelName(null)
      syncPresence(seatX, seatY, zone.name)
      announceVisitRef.current(seatX, seatY, zone.name)
      void refreshRoomLocks()
    },
    [myPos.x, syncPresence, isZoneBlockedByLock, isZoneRestrictedForGuest, triggerGuestAccessRequest, refreshRoomLocks],
  )

  useEffect(() => {
    moveToZoneRef.current = moveToZone
  }, [moveToZone])

  const handleFloorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canvasRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const scaleX = rect.width / FLOOR_WIDTH
    const scaleY = rect.height / FLOOR_HEIGHT
    const cx = (e.clientX - rect.left) / scaleX
    const cy = (e.clientY - rect.top) / scaleY
    if (cx < 0 || cx > FLOOR_WIDTH || cy < 0 || cy > FLOOR_HEIGHT) return
    const tx = Math.max(40, Math.min(FLOOR_WIDTH - 40, Math.round(cx)))
    const ty = Math.max(40, Math.min(FLOOR_HEIGHT - 40, Math.round(cy)))
    const hitZone = OFFICE_ZONES.find((z) => tx >= z.x - 10 && tx <= z.x + z.width + 10 && ty >= z.y - 10 && ty <= z.y + z.height + 10)
    if (hitZone && isZoneRestrictedForGuest(hitZone)) {
      void triggerGuestAccessRequest(hitZone)
      return
    }
    if (hitZone && isZoneBlockedByLock(hitZone.name)) {
      setKnockModalRoom(hitZone.name)
      return
    }
    setFacingDirection(tx < myPos.x ? 'left' : 'right')
    setIsWalking(true)
    setTargetPos({ x: tx, y: ty })
    setActiveZone(hitZone?.name ?? null)
    syncPresence(tx, ty, hitZone?.name)
    announceVisitRef.current(tx, ty, hitZone?.name ?? null)
  }

  const activeFloorPresences = useMemo(
    () => presences.filter((p) => p.status !== 'OFFLINE'),
    [presences],
  )

  // Proximity detection with Lock privacy barrier (outsiders cannot hear/see locked cabins)
  const nearbyPresences = useMemo(() => {
    const myLock = activeZone ? roomLocks[activeZone] : undefined
    return activeFloorPresences.filter((p) => {
      const pLock = p.current_desk ? roomLocks[p.current_desk] : undefined
      if (p.current_desk && pLock?.is_locked && activeZone !== p.current_desk) {
        return false
      }
      if (activeZone && myLock?.is_locked && p.current_desk !== activeZone) {
        return false
      }
      const dist = Math.hypot((p.x || 0) - myPos.x, (p.y || 0) - myPos.y)
      const sameZone = Boolean(activeZone && p.current_desk && activeZone === p.current_desk)
      return dist <= 50 || sameZone
    })
  }, [activeFloorPresences, myPos.x, myPos.y, activeZone, roomLocks])

  // Proximity: when a teammate newly comes near you, ASK before the camera goes on. The camera never switches on by
  // itself; you choose "Turn on camera" (the browser also asks for camera permission the first time).
  const [cameraPrompt, setCameraPrompt] = useState<string | null>(null)
  const prevNearbyIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const currentIds = new Set(nearbyPresences.map((p) => p.user_id))
    const newcomers = nearbyPresences.filter((p) => !prevNearbyIdsRef.current.has(p.user_id))
    prevNearbyIdsRef.current = currentIds
    if (newcomers.length === 0) return
    const names = newcomers.map((p) => p.user_name || 'Teammate')
    const label = names.length === 1 ? names[0] : `${names[0]} +${names.length - 1} more`
    if (isCameraOffRef.current) {
      setCameraPrompt(`${label} ${names.length === 1 ? 'is' : 'are'} near you. Turn on your camera to start a video call?`)
      triggerDesktopNotification('Colleague nearby', `${label} ${names.length === 1 ? 'is' : 'are'} near you in the virtual office`)
    } else {
      notify(`\ud83d\udcf9 ${label} joined your call`)
    }
  }, [nearbyPresences, notify, triggerDesktopNotification])
  // Shown only while it still applies: someone is near and your camera is still off.
  const showCameraPrompt = Boolean(cameraPrompt) && isCameraOff && nearbyPresences.length > 0
  const [videoError, setVideoError] = useState<string | null>(null)
  useEffect(() => {
    videoErrorRef.current = (message) => setVideoError(message)
  })

  // "Coming to you": when you click to walk somewhere, tell the colleagues at that spot. Instantly through the
  // office LiveKit room, and as a saved notification (bell + fallback when their video connection is down).
  useEffect(() => {
    announceVisitRef.current = (x, y, zone) => {
      const already = new Set(nearbyPresences.map((p) => p.user_id))
      const targets = activeFloorPresences.filter((p) =>
        !already.has(p.user_id) &&
        (Math.hypot((p.x || 0) - x, (p.y || 0) - y) <= VISIT_RADIUS || Boolean(zone && p.current_desk === zone)))
      if (targets.length === 0) return
      const ids = targets.map((p) => p.user_id).slice(0, 10)
      const room = roomRef.current
      if (room?.state === 'connected') {
        const payload = new TextEncoder().encode(JSON.stringify({ type: 'visit', from: myDisplayName }))
        void room.localParticipant.publishData(payload, { reliable: true, topic: VISIT_TOPIC, destinationIdentities: ids }).catch(() => {})
      }
      void presenceService.visit(ids).catch(() => {})
      const names = targets.map((p) => p.user_name || 'your colleague')
      notify(`Letting ${names.length === 1 ? names[0] : `${names[0]} +${names.length - 1} more`} know you're coming`)
    }
    visitAlertRef.current = (from) => {
      recentVisitorsRef.current.set(from, Date.now())
      notify(`\ud83d\udc4b ${from} is coming to you`)
      triggerDesktopNotification('Coming to you', `${from} is coming to you in the virtual office`)
    }
  })

  // Surface new in-app notifications (incl. new chat messages) as a toast while in the office.
  const seenNotifIdsRef = useRef<Set<string>>(new Set())
  const notifPrimedRef = useRef(false)
  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const items = await notificationService.list(true)
        if (cancelled) return
        if (!notifPrimedRef.current) {
          items.forEach((n) => seenNotifIdsRef.current.add(n.id))
          notifPrimedRef.current = true
          return
        }
        const fresh = items.filter((n) => !seenNotifIdsRef.current.has(n.id))
        fresh.forEach((n) => seenNotifIdsRef.current.add(n.id))
        // A "coming to you" already shown instantly over LiveKit is not shown again from the saved notification.
        const now = Date.now()
        const visible = fresh.filter((n) => {
          if (n.title !== VISIT_TITLE) return true
          const shownAt = recentVisitorsRef.current.get(n.sender_name)
          return !(shownAt && now - shownAt < 90_000)
        })
        if (visible.length > 0) {
          const n = visible[0]
          if (n.title === VISIT_TITLE) visitAlertRef.current(n.sender_name || 'A colleague')
          else notify(`${n.sender_name || 'Trackora'}: ${n.title}${n.message ? ' - ' + n.message : ''}`)
        }
      } catch {
        /* ignore polling errors */
      }
    }
    void poll()
    const iv = window.setInterval(() => { void poll() }, 8000)
    return () => { cancelled = true; clearInterval(iv) }
  }, [notify])

  const audioBlockedToldRef = useRef(false)
  const announceAudioBlocked = useCallback(() => {
    if (audioBlockedToldRef.current) return
    audioBlockedToldRef.current = true
    notify('Click anywhere to hear your colleagues (your browser paused the sound).')
  }, [notify])

  const isProximityCallActive = nearbyPresences.length > 0
  const isLocalAway = profile.status_mode === 'Away'

  const localCallParticipant: CallParticipant = {
    id: me?.id || 'local',
    name: myDisplayName,
    isLocal: true,
    isCameraOn: !isLocalAway && !isCameraOff,
    isMuted: isLocalAway || isMuted,
    isAway: isLocalAway,
    customStatus: profile.custom_status,
    videoStream: cameraStream,
    videoTrack: localVideoTrack,
    statusDotColor: isLocalAway ? '#ef4444' : '#22c55e',
    bgColor: '#ec4899',
    avatarSeed: profile.avatar_seed || myDisplayName,
  }

  const remoteCallParticipants: CallParticipant[] = useMemo(() => {
    const bgColors = ['#3b82f6', '#10b981', '#8b5cf6', '#f59e0b', '#06b6d4']
    return nearbyPresences.map((p, idx) => {
      const away = p.status === 'OFFLINE'
      const media = remoteTracks[p.user_id] || remoteTracks[p.user_name] || remoteTracks[p.user_email]
      // The LiveKit track itself is the truth: it is removed when they turn the camera off. Waiting for the presence
      // flag (polled every few seconds) left the tile blank after the camera was already on.
      const videoTrack = !away ? media?.videoTrack ?? null : null
      return {
        id: p.user_id,
        name: p.user_name || 'Teammate',
        isLocal: false,
        isCameraOn: Boolean(videoTrack),
        isMuted: away || p.is_muted,
        isAway: away,
        videoTrack,
        audioTrack: media?.audioTrack ?? null,
        statusDotColor: away ? '#ef4444' : '#22c55e',
        bgColor: bgColors[idx % bgColors.length],
        avatarSeed: p.user_name || p.user_id,
      }
    })
  }, [nearbyPresences, remoteTracks])

  const activeCallParticipants = [localCallParticipant, ...remoteCallParticipants]
  const shouldRenderCallSection = isProximityCallActive || !isCameraOff

  // Room chat key & backend room UUID matching
  const currentRoomDisplayName = activeChannelName || (activeZone && activeZone !== 'Reception Area' ? activeZone : 'Meeting Room 1')
  const isAnnouncementsChannel = currentRoomDisplayName.trim().toLowerCase() === '# announcements'
  const canPostInCurrentRoom =
    !isAnnouncementsChannel ||
    ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'TEAM_LEAD'].includes((me?.role || '').toUpperCase())
  const matchedBackendRoom = useMemo(
    () => backendRooms.find((r) => r.name.toLowerCase() === currentRoomDisplayName.toLowerCase()) ?? null,
    [backendRooms, currentRoomDisplayName],
  )
  const roomChatKey = matchedBackendRoom?.id ?? currentRoomDisplayName.toLowerCase().replace(/\s+/g, '-')

  const ensureBackendRoom = useCallback(
    async (roomName: string): Promise<Room | null> => {
      const normalized = roomName.trim().toLowerCase()
      const existing = backendRooms.find((r) => r.name.toLowerCase() === normalized)
      if (existing) return existing
      try {
        const listRes = await roomService.list({ page: 1, page_size: 100 })
        if (listRes?.items) {
          setBackendRooms(listRes.items)
          const fromServer = listRes.items.find((r) => r.name.toLowerCase() === normalized)
          if (fromServer) return fromServer
        }
        const created = await roomService.create({
          name: roomName,
          type: 'TEMPORARY',
          capacity: 50,
          description: 'Virtual office space',
        })
        if (created) {
          setBackendRooms((prev) => (prev.some((r) => r.id === created.id) ? prev : [...prev, created]))
          return created
        }
      } catch {
        /* fallback cleanly */
      }
      return null
    },
    [backendRooms],
  )

  useEffect(() => {
    if (!isCallChatOpen || matchedBackendRoom?.id) return
    let alive = true
    const targetName = currentRoomDisplayName
    const normalized = targetName.trim().toLowerCase()
    roomService
      .list({ page: 1, page_size: 100 })
      .then(async (listRes) => {
        if (!alive) return
        if (listRes?.items) {
          setBackendRooms(listRes.items)
          if (listRes.items.some((r) => r.name.toLowerCase() === normalized)) return
        }
        const created = await roomService.create({
          name: targetName,
          type: 'TEMPORARY',
          capacity: 50,
          description: 'Virtual office space',
        })
        if (alive && created) {
          setBackendRooms((prev) => (prev.some((r) => r.id === created.id) ? prev : [...prev, created]))
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [isCallChatOpen, matchedBackendRoom?.id, currentRoomDisplayName])

  useEffect(() => {
    if (!matchedBackendRoom?.id) return
    prevMsgCountRef.current = 0
    let alive = true
    const loadMsgs = () => {
      roomService
        .messages(matchedBackendRoom.id)
        .then((msgs) => {
          if (!alive) return
          setRoomMessagesByKey((prev) => ({ ...prev, [matchedBackendRoom.id]: msgs }))
          if (msgs.length > prevMsgCountRef.current && prevMsgCountRef.current > 0) {
            const last = msgs[msgs.length - 1]
            if (last && last.sender_user_id !== me?.id) {
              const previewText = stripHtmlPreview(last.text)
              setFloatingRoomToast({ roomName: currentRoomDisplayName, senderName: last.sender_name, text: previewText })
              triggerDesktopNotification(currentRoomDisplayName, `${last.sender_name}: ${previewText}`)
            }
          }
          prevMsgCountRef.current = msgs.length
        })
        .catch(() => {})
    }
    loadMsgs()
    const iv = window.setInterval(loadMsgs, 2000)
    return () => {
      alive = false
      window.clearInterval(iv)
    }
  }, [matchedBackendRoom?.id, me?.id, currentRoomDisplayName, triggerDesktopNotification])

  useEffect(() => {
    if (!floatingRoomToast) return
    const t = window.setTimeout(() => setFloatingRoomToast(null), 6000)
    return () => window.clearTimeout(t)
  }, [floatingRoomToast])

  const handleSendRoomMessage = async (payload: string) => {
    const optimisticRoomKey = roomChatKey
    const tempMsg: ChatMessage = {
      id: `local-${Date.now()}`,
      room_id: matchedBackendRoom?.id ?? null,
      sender_user_id: me?.id ?? 'me',
      sender_name: myDisplayName,
      recipient_user_id: null,
      text: payload,
      is_direct: false,
      created_at: new Date().toISOString(),
    }
    setRoomMessagesByKey((prev) => ({ ...prev, [optimisticRoomKey]: [...(prev[optimisticRoomKey] ?? []), tempMsg] }))
    setIsSendingRoomMsg(true)
    try {
      const targetRoom = matchedBackendRoom ?? (await ensureBackendRoom(currentRoomDisplayName))
      if (!targetRoom?.id) return
      const saved = await roomService.sendMessage(targetRoom.id, payload)
      setRoomMessagesByKey((prev) => {
        const current = prev[targetRoom.id] ?? prev[optimisticRoomKey] ?? []
        const replaced = current.some((m) => m.id === tempMsg.id)
          ? current.map((m) => (m.id === tempMsg.id ? saved : m))
          : [...current, saved]
        return { ...prev, [targetRoom.id]: replaced }
      })
    } catch {
      notify('Could not send message. Please try again.')
    } finally {
      setIsSendingRoomMsg(false)
    }
  }

  const handleUpdateProfile = (patch: Partial<VoProfilePrefs>) => {
    const next = saveVoProfile(me?.id, patch)
    setProfile(next)
    notify('Profile updated!')
  }

  const handleChangeStatusMode = (mode: 'Available' | 'Listening' | 'Away') => {
    const next = saveVoProfile(me?.id, { status_mode: mode })
    setProfile(next)
    if (mode === 'Away') {
      setIsMuted(true)
      setIsCameraOff(true)
      localVideoStreamRef.current?.getTracks().forEach((t) => t.stop())
      setCameraStream(null)
      setLocalVideoTrack(null)
      syncPresence(myPos.x, myPos.y, activeZone ?? undefined, 'OFFLINE')
    } else {
      syncPresence(myPos.x, myPos.y, activeZone ?? undefined, mode === 'Listening' ? 'BUSY' : 'ONLINE')
      notify(`Status updated to ${mode}`)
    }
  }

  const presenceStatusMap: Record<string, PresenceStatus> = useMemo(
    () => Object.fromEntries(presences.map((p) => [p.user_id, p.status])),
    [presences],
  )
  const zoneOccupantCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    if (activeZone && !isLocalAway) counts[activeZone] = (counts[activeZone] || 0) + 1
    activeFloorPresences.forEach((p) => {
      if (p.current_desk) counts[p.current_desk] = (counts[p.current_desk] || 0) + 1
    })
    return counts
  }, [activeZone, isLocalAway, activeFloorPresences])

  useEffect(() => {
    if (!isActivitiesOpen) return
    let alive = true
    notificationService
      .list(false)
      .then((rows) => {
        if (alive) setOfficeNotifications(rows)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [isActivitiesOpen])
  // Scope remote screen shares strictly to colleagues currently in the caller's nearby proximity/cabin call.
  const nearbyRemoteScreen = (() => {
    for (const p of nearbyPresences) {
      if (p.status === 'OFFLINE') continue
      const media = remoteTracks[p.user_id] || remoteTracks[p.user_name] || remoteTracks[p.user_email]
      if (media?.screenTrack) {
        return {
          id: p.user_id,
          name: p.user_name || 'Teammate',
          track: media.screenTrack,
        }
      }
    }
    return null
  })()
  const activeScreenTrack = isLocalScreenSharing ? localScreenTrack : nearbyRemoteScreen?.track ?? null
  const isScreenSharing = isLocalScreenSharing || Boolean(nearbyRemoteScreen)
  const remoteScreenSharer = !isLocalScreenSharing && nearbyRemoteScreen
    ? { id: nearbyRemoteScreen.id, name: nearbyRemoteScreen.name }
    : null
  useEffect(() => {
    isScreenSharingRef.current = isScreenSharing
    nearbyRemoteScreenRef.current = nearbyRemoteScreen
  }, [isScreenSharing, nearbyRemoteScreen])
  const screenPresenterName = isLocalScreenSharing ? myDisplayName : remoteScreenSharer?.name || 'Teammate'
  const viewerShareLocked = Boolean(remoteScreenSharer) && !isLocalScreenSharing
  const currentRoomMessages = roomMessagesByKey[roomChatKey] ?? []

  return (
    <div
      style={{
        width: '100%',
        height: 'calc(100vh - 64px)',
        minHeight: 520,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: '#f8fafc',
        color: '#0f172a',
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* 1. TOP OFFICE CONTROL HEADER (Trackora-integrated light surface) */}
      <header
        style={{
          height: 52,
          backgroundColor: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 20px',
          zIndex: 30,
          flexShrink: 0,
        }}
      >
        {/* Left: Space Dropdown */}
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            onClick={() => setIsSpaceMenuOpen((v) => !v)}
            style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 700, fontSize: 14, color: '#0f172a', padding: '5px 8px', borderRadius: 8, background: 'none', border: 'none' }}
          >
            <div style={{ width: 22, height: 22, borderRadius: '50%', background: 'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)' }} />
            <span>{org?.name || 'Virtual Office'}</span>
            <ChevronDown size={14} color="#64748b" />
          </button>

          {isSpaceMenuOpen && (
            <>
              <div onClick={() => setIsSpaceMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 990 }} />
              <div
                style={{
                  position: 'absolute',
                  top: 44,
                  left: 0,
                  width: 240,
                  backgroundColor: '#ffffff',
                  borderRadius: 12,
                  padding: '6px 0',
                  boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
                  zIndex: 995,
                  color: '#1e293b',
                }}
              >
                <SpaceMenuItem icon={<Settings size={15} />} label="User Preferences" onClick={() => { setIsSpaceMenuOpen(false); setIsUserPrefOpen(true) }} />
                {!isGuestUser && (
                  <>
                    <div style={{ height: 1, backgroundColor: '#f1f5f9', margin: '4px 0' }} />
                    <SpaceMenuItem icon={<UserPlus size={15} />} label="Invite" onClick={() => { setIsSpaceMenuOpen(false); setIsInviteOpen(true) }} />
                    <SpaceMenuItem icon={<DoorOpen size={15} />} label="Rooms Directory" external onClick={() => { setIsSpaceMenuOpen(false); navigate(`${base}/list`) }} />
                    <SpaceMenuItem icon={<Users size={15} />} label="Space Members" external onClick={() => { setIsSpaceMenuOpen(false); navigate(`${base}/members`) }} />
                  </>
                )}
                <div style={{ height: 1, backgroundColor: '#f1f5f9', margin: '4px 0' }} />
                <SpaceMenuItem
                  icon={<LayoutGrid size={15} />}
                  label="Floor Plan"
                  onClick={() => {
                    setIsSpaceMenuOpen(false)
                    setViewMode('space')
                    if (isGuestUser) {
                      const rec = OFFICE_ZONES.find((z) => z.id === 'reception')
                      if (rec) moveToZone(rec)
                    } else {
                      setTargetPos({ x: 705, y: 450 })
                      syncPresence(705, 450)
                    }
                  }}
                />
                <SpaceMenuItem icon={<Clock size={15} />} label="Office hours" onClick={() => { setIsSpaceMenuOpen(false); setIsOfficeHoursOpen(true) }} />
                {isAdminOrOwner && (
                  <>
                    <div style={{ height: 1, backgroundColor: '#f1f5f9', margin: '4px 0' }} />
                    <SpaceMenuItem icon={<Wrench size={15} />} label="Space Settings" onClick={() => { setIsSpaceMenuOpen(false); setIsSpaceSettingsOpen(true) }} />
                    <SpaceMenuItem icon={<BarChart3 size={15} />} label="Analytics & Insights" onClick={() => { setIsSpaceMenuOpen(false); setIsAnalyticsOpen(true) }} />
                  </>
                )}
                <div style={{ height: 1, backgroundColor: '#f1f5f9', margin: '4px 0' }} />
                {!isGuestUser && (
                  <SpaceMenuItem icon={<Home size={15} />} label="Dashboard" external onClick={() => { setIsSpaceMenuOpen(false); navigate('/dashboard') }} />
                )}
                <SpaceMenuItem icon={<LogOut size={15} />} label="Exit Space" danger onClick={leaveOffice} />
              </div>
            </>
          )}
        </div>

        {/* Center: Space vs Call Mode Switcher */}
        <div style={{ backgroundColor: '#f1f5f9', border: '1px solid #e2e8f0', borderRadius: 24, padding: '3px 4px', display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            onClick={() => setViewMode('space')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 16px',
              borderRadius: 20,
              backgroundColor: viewMode === 'space' ? '#ffffff' : 'transparent',
              color: viewMode === 'space' ? '#0f172a' : '#64748b',
              boxShadow: viewMode === 'space' ? '0 1px 4px rgba(15, 23, 42, 0.1)' : 'none',
              border: 'none',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: 13,
            }}
          >
            <span>🪐</span>
            <span>Space</span>
            <span>🎧</span>
            <span>📢</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'call' ? 'space' : 'call'))}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              padding: '5px 16px',
              borderRadius: 20,
              backgroundColor: isProximityCallActive ? '#ecfdf5' : viewMode === 'call' ? '#ffffff' : 'transparent',
              color: isProximityCallActive ? '#059669' : viewMode === 'call' ? '#0f172a' : '#64748b',
              boxShadow: viewMode === 'call' && !isProximityCallActive ? '0 1px 4px rgba(15, 23, 42, 0.1)' : 'none',
              border: isProximityCallActive ? '1px solid #a7f3d0' : 'none',
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: 13,
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: isProximityCallActive ? '#10b981' : '#94a3b8', boxShadow: isProximityCallActive ? '0 0 8px #10b981' : 'none' }} />
            <span>Call</span>
            {isProximityCallActive && <span style={{ fontSize: 11, fontWeight: 700, color: '#059669' }}>({nearbyPresences.length + 1})</span>}
          </button>
        </div>

        {/* Right: Cabin Lock + Rooms / Members quick access + Window Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {isGuestUser ? (
            <span
              style={{
                ...topPillBtn,
                backgroundColor: guestAccessMode === 'all_offices' ? '#ecfdf5' : '#fffbeb',
                borderColor: guestAccessMode === 'all_offices' ? '#a7f3d0' : '#fde68a',
                color: guestAccessMode === 'all_offices' ? '#047857' : '#b45309',
                cursor: 'default',
              }}
            >
              <Shield size={14} />{' '}
              {guestAccessMode === 'all_offices'
                ? 'Guest: Full Office Access'
                : `Guest: ${activeZone || 'Reception Area'}`}
            </span>
          ) : (
            <>
              {isLockableZone(activeZone) && (() => {
                const zoneLock = roomLocks[activeZone]
                const isLockedHere = Boolean(zoneLock?.is_locked)
                const isMyLock = Boolean(canManageRoomLocks && isLockedHere && zoneLock?.locked_by_user_id === me?.id)
                if (isMyLock) {
                  return (
                    <button
                      type="button"
                      disabled={isTogglingLock}
                      onClick={() => void handleToggleRoomLock(false)}
                      title={`You own the lock on ${activeZone}. Click to unlock.`}
                      style={{
                        ...topPillBtn,
                        backgroundColor: '#fef3c7',
                        borderColor: '#f59e0b',
                        color: '#92400e',
                      }}
                    >
                      <Lock size={14} /> {activeZone} Locked (You)
                    </button>
                  )
                }
                if (isLockedHere) {
                  return (
                    <span
                      title={`Only ${zoneLock?.locked_by_name || 'the lock owner'} can unlock or answer knocks`}
                      style={{
                        ...topPillBtn,
                        backgroundColor: '#fffbeb',
                        borderColor: '#fde68a',
                        color: '#b45309',
                        cursor: 'default',
                      }}
                    >
                      <Lock size={14} /> Locked by {zoneLock?.locked_by_name || 'Owner'}
                    </span>
                  )
                }
                if (!canManageRoomLocks) {
                  return null
                }
                return (
                  <button
                    type="button"
                    disabled={isTogglingLock}
                    onClick={() => void handleToggleRoomLock(true)}
                    title={`Lock ${activeZone} so others must knock to enter`}
                    style={topPillBtn}
                  >
                    <Unlock size={14} /> Lock {activeZone}
                  </button>
                )
              })()}
              <button type="button" onClick={() => navigate(`${base}/list`)} style={topPillBtn}>
                <DoorOpen size={14} /> Rooms
              </button>
              <button type="button" onClick={() => navigate(`${base}/members`)} style={topPillBtn}>
                <Users size={14} /> Members
              </button>
            </>
          )}
          <button type="button" title="Pop out window" onClick={() => window.open(window.location.href, '_blank')} style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', display: 'flex', padding: 4 }}>
            <ExternalLink size={15} />
          </button>
          <button
            type="button"
            title="Fullscreen"
            onClick={() => {
              if (!document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => {})
              else void document.exitFullscreen().catch(() => {})
            }}
            style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', display: 'flex', padding: 4 }}
          >
            <Maximize2 size={15} />
          </button>
        </div>
      </header>

      {/* 2. BODY: LEFT SIDEBAR + MAIN STAGE */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>
        {isSidebarOpen && (
          <aside
            style={{
              width: 244,
              backgroundColor: '#ffffff',
              color: '#1e293b',
              borderRight: '1px solid #e2e8f0',
              display: 'flex',
              flexDirection: 'column',
              overflowY: 'auto',
              padding: '16px 12px',
              fontSize: 13,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 16 }}>
              <button
                type="button"
                onClick={() => setIsQuickSearchOpen(true)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#94a3b8', fontSize: 12 }}>
                  <Search size={14} /> Search
                </span>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>⌘ K</span>
              </button>
              <button
                type="button"
                aria-label="Close office sidebar"
                title="Close sidebar"
                onClick={() => setIsSidebarOpen(false)}
                style={{
                  width: 34,
                  height: 34,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 8,
                  border: '1px solid #e2e8f0',
                  backgroundColor: '#f8fafc',
                  color: '#64748b',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <X size={15} />
              </button>
            </div>

          {!isGuestUser && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
              <button type="button" onClick={() => setIsActivitiesOpen(true)} style={sideLinkBtn}>🔔 Activities</button>
              <button type="button" onClick={() => setIsMeetingChatsOpen(true)} style={sideLinkBtn}>💬 Meeting Chats</button>
              <button type="button" onClick={() => navigate(`${base}/list`)} style={sideLinkBtn}>📹 Rooms Directory</button>
              <button type="button" onClick={() => setIsCalendarOpen(true)} style={sideLinkBtn}>📅 Today&apos;s Schedule</button>
            </div>
          )}

          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>Rooms</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
              {SIDEBAR_ROOMS.map((r) => {
                const z = OFFICE_ZONES.find((oz) => oz.id === r.id)
                const isCurrent = activeZone === r.name
                const isLockedRoom = Boolean(roomLocks[r.name]?.is_locked)
                const zoneCount = zoneOccupantCounts[r.name] || 0
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      if (z) {
                        setViewMode('space')
                        moveToZone(z)
                      }
                    }}
                    style={{
                      padding: '5px 8px',
                      borderRadius: 5,
                      cursor: 'pointer',
                      fontSize: 12,
                      fontWeight: isCurrent ? 700 : 500,
                      color: isCurrent ? '#2563eb' : isLockedRoom ? '#b45309' : '#475569',
                      backgroundColor: isCurrent ? '#eff6ff' : 'transparent',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      border: 'none',
                      textAlign: 'left',
                    }}
                  >
                    <span>{r.icon}</span>
                    <span style={{ flex: 1 }}>{r.name}</span>
                    {zoneCount > 0 && (
                      <span style={{ fontSize: 10, fontWeight: 700, backgroundColor: isCurrent ? '#dbeafe' : '#f1f5f9', color: isCurrent ? '#1d4ed8' : '#475569', padding: '1px 6px', borderRadius: 99 }}>
                        {zoneCount}
                      </span>
                    )}
                    {isLockedRoom && <Lock size={12} color="#d97706" />}
                  </button>
                )
              })}
            </div>
          </div>

          {!isGuestUser && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase' }}>Channels</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                {['# announcements', '# general', '# introductions'].map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => {
                      setActiveChannelName(ch)
                      setIsCallChatOpen(true)
                    }}
                    style={{
                      ...sideLinkBtn,
                      color: activeChannelName === ch ? '#2563eb' : '#475569',
                      fontWeight: activeChannelName === ch ? 700 : 500,
                    }}
                  >
                    {ch}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
        )}

        {/* MAIN STAGE */}
        <div style={{ flex: 1, position: 'relative', overflow: 'hidden', backgroundColor: '#f8fafc' }}>
          {!isSidebarOpen && (
            <button
              type="button"
              aria-label="Open office sidebar"
              title="Open office menu"
              onClick={() => setIsSidebarOpen(true)}
              style={{
                position: 'absolute',
                top: 14,
                left: 14,
                zIndex: 25,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 12px',
                borderRadius: 10,
                border: '1px solid #cbd5e1',
                backgroundColor: '#ffffff',
                color: '#1e293b',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
              }}
            >
              <ChevronRight size={15} />
              <span>Office Menu</span>
            </button>
          )}
          {viewMode === 'space' ? (
            <div ref={stageRef} style={{ width: '100%', height: '100%', backgroundColor: '#f8fafc', overflow: 'hidden', position: 'relative' }}>
              <div
                ref={canvasRef}
                onClick={handleFloorClick}
                style={{
                  width: FLOOR_WIDTH,
                  height: FLOOR_HEIGHT,
                  transform: `scale(${zoom})`,
                  transformOrigin: 'center center',
                  transition: 'transform 0.15s ease-out',
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  marginLeft: -(FLOOR_WIDTH / 2),
                  marginTop: -(FLOOR_HEIGHT / 2),
                  backgroundImage: 'radial-gradient(#cbd5e1 1.5px, transparent 1.5px)',
                  backgroundSize: '24px 24px',
                  backgroundColor: '#ffffff',
                  cursor: 'crosshair',
                  borderRadius: 16,
                  border: '1px solid #e2e8f0',
                  boxShadow: '0 4px 24px rgba(15, 23, 42, 0.05)',
                }}
              >
                {targetPos && (
                  <div
                    style={{
                      position: 'absolute',
                      left: targetPos.x - 16,
                      top: targetPos.y - 16,
                      width: 32,
                      height: 32,
                      borderRadius: '50%',
                      border: '2px solid #3b82f6',
                      backgroundColor: 'rgba(59, 130, 246, 0.25)',
                      pointerEvents: 'none',
                      zIndex: 10,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#2563eb' }} />
                  </div>
                )}

                {OFFICE_ZONES.map((zone) => (
                  <OfficeZoneItem
                    key={zone.id}
                    zone={zone}
                    isCurrentZone={activeZone === zone.name}
                    isLocked={Boolean(roomLocks[zone.name]?.is_locked)}
                    lockedByName={roomLocks[zone.name]?.locked_by_name}
                    onSelect={moveToZone}
                  />
                ))}

                {activeFloorPresences.map((p) => {
                  const statusColor = p.status === 'BUSY' ? '#f59e0b' : p.status === 'IN_ROOM' ? '#3b82f6' : p.status === 'OFFLINE' ? '#94a3b8' : '#10b981'
                  return (
                    <div
                      key={p.user_id}
                      style={{
                        position: 'absolute',
                        left: (p.x || 300) - 20,
                        top: (p.y || 400) - 20,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        zIndex: 15,
                        transition: 'left 0.4s ease-out, top 0.4s ease-out',
                      }}
                    >
                      <button
                        type="button"
                        title={`Message ${p.user_name}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedContact({ user_id: p.user_id, name: p.user_name, email: p.user_email, role: p.user_role })
                          setIsDirectChatOpen(true)
                        }}
                        style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', position: 'relative' }}
                      >
                        <img
                          src={getAvatarUrl({ name: p.user_name, email: p.user_email })}
                          alt={p.user_name}
                          style={{
                            width: 40,
                            height: 40,
                            borderRadius: '50%',
                            objectFit: 'cover',
                            border: `2.5px solid ${statusColor}`,
                            backgroundColor: '#f1f5f9',
                            boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                          }}
                        />
                        <span
                          style={{
                            position: 'absolute',
                            right: 0,
                            bottom: 0,
                            width: 10,
                            height: 10,
                            borderRadius: '50%',
                            backgroundColor: statusColor,
                            border: '2px solid #fff',
                          }}
                        />
                      </button>
                      <div
                        style={{
                          marginTop: 3,
                          backgroundColor: 'rgba(15, 23, 42, 0.9)',
                          color: '#fff',
                          fontSize: 10,
                          fontWeight: 600,
                          padding: '1px 7px',
                          borderRadius: 8,
                          whiteSpace: 'nowrap',
                          pointerEvents: 'none',
                        }}
                      >
                        {p.user_name}
                      </div>
                    </div>
                  )
                })}

                {/* Local User Avatar */}
                <div
                  style={{
                    position: 'absolute',
                    left: myPos.x - 24,
                    top: myPos.y - 24,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    zIndex: 25,
                    pointerEvents: 'none',
                    transition: 'left 0.05s linear, top 0.05s linear',
                  }}
                >
                  <img
                    src={getAvatarUrl({ name: myDisplayName, email: me?.email, avatar_seed: profile.avatar_seed, avatar_url: profile.avatar_url })}
                    alt={myDisplayName}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: '50%',
                      objectFit: 'cover',
                      border: '3px solid #f59e0b',
                      backgroundColor: '#f1f5f9',
                      boxShadow: '0 4px 14px rgba(245, 158, 11, 0.6)',
                      transform: isWalking
                        ? facingDirection === 'left'
                          ? 'scaleX(-1) rotate(-6deg)'
                          : 'rotate(6deg)'
                        : facingDirection === 'left'
                          ? 'scaleX(-1)'
                          : 'none',
                      transition: 'transform 0.15s ease',
                    }}
                  />
                  <div
                    style={{
                      marginTop: 3,
                      backgroundColor: '#0f172a',
                      color: '#ffffff',
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 10,
                      whiteSpace: 'nowrap',
                      boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
                    }}
                  >
                    {myDisplayName}
                  </div>
                </div>
              </div>

              {/* Zoom & Recenter Vertical Pill */}
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  right: 24,
                  bottom: 24,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                  zIndex: 20,
                  backgroundColor: '#ffffff',
                  padding: '10px 6px',
                  borderRadius: 22,
                  boxShadow: '0 4px 16px rgba(0, 0, 0, 0.12)',
                  border: '1px solid #e2e8f0',
                }}
              >
                <button
                  type="button"
                  title="Recenter Avatar"
                  onClick={() => {
                    manualZoomRef.current = false
                    const el = stageRef.current
                    if (el && el.clientWidth > 0 && el.clientHeight > 0) {
                      const ideal = Math.min((el.clientWidth - 92) / FLOOR_WIDTH, (el.clientHeight - 24) / FLOOR_HEIGHT)
                      setZoom(Math.max(0.45, Math.min(1.05, +ideal.toFixed(2))))
                    }
                    setMyPos({ x: 235, y: 704 })
                    setTargetPos(null)
                    setActiveZone('Reception Area')
                    syncPresence(235, 704, 'Reception Area')
                  }}
                  style={zoomIconBtn}
                >
                  <Crosshair size={16} />
                </button>
                <div style={{ width: 20, height: 1, backgroundColor: '#e2e8f0' }} />
                <button type="button" title="Zoom In" onClick={() => { manualZoomRef.current = true; setZoom((z) => Math.min(1.6, +(z + 0.08).toFixed(2))) }} style={zoomIconBtn}>
                  <Plus size={14} />
                </button>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#475569' }}>{Math.round(zoom * 100)}%</div>
                <button type="button" title="Zoom Out" onClick={() => { manualZoomRef.current = true; setZoom((z) => Math.max(0.3, +(z - 0.08).toFixed(2))) }} style={zoomIconBtn}>
                  <Minus size={14} />
                </button>
                <div style={{ width: 20, height: 1, backgroundColor: '#e2e8f0' }} />
                <button
                  type="button"
                  title="Controls Help"
                  onClick={() => notify('Click any floor spot or desk to walk, use WASD / Arrow keys, or press Cmd/Ctrl+K to jump.')}
                  style={zoomIconBtn}
                >
                  <HelpCircle size={16} />
                </button>
              </div>
            </div>
          ) : (
            /* CALL VIEW */
            <div style={{ width: '100%', height: '100%', backgroundColor: '#ffffff', display: 'flex', position: 'relative', overflow: 'hidden' }}>
              <div style={{ flex: 1, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px 24px', position: 'relative' }}>
                {isScreenSharing ? (
                  <div style={{ display: 'flex', width: '100%', height: '100%', gap: 18, alignItems: 'stretch' }}>
                    <div
                      style={{
                        flex: 1,
                        height: '100%',
                        maxHeight: 'calc(100vh - 200px)',
                        borderRadius: 16,
                        backgroundColor: '#090d16',
                        border: '1px solid #1e293b',
                        overflow: 'hidden',
                        position: 'relative',
                        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.16)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {isLocalScreenSharing && !showCallScreenPreview ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 32, color: '#f8fafc', maxWidth: 440 }}>
                          <div style={{ width: 64, height: 64, borderRadius: '50%', backgroundColor: 'rgba(56, 189, 248, 0.14)', border: '1.5px solid rgba(56, 189, 248, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28, marginBottom: 14 }}>
                            🖥️
                          </div>
                          <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 8px', color: '#f8fafc' }}>You&apos;re presenting to everyone</h2>
                          <p style={{ fontSize: 13, color: '#94a3b8', margin: '0 0 18px', lineHeight: 1.5 }}>
                            Only you can stop this screen share. Other participants can view your screen live.
                          </p>
                          <div style={{ display: 'flex', gap: 10 }}>
                            <button
                              type="button"
                              onClick={stopScreenShare}
                              style={{ backgroundColor: '#ef4444', color: '#ffffff', border: 'none', borderRadius: 8, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                            >
                              Stop presenting
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowCallScreenPreview(true)}
                              style={{ backgroundColor: 'rgba(255,255,255,0.08)', color: '#e2e8f0', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 8, padding: '8px 14px', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}
                            >
                              View feed
                            </button>
                          </div>
                        </div>
                      ) : (
                        <CallViewVideoTile track={activeScreenTrack as VideoTrack | MediaStreamTrack | null} stream={isLocalScreenSharing ? screenStream : null} isScreenShare />
                      )}

                      <div style={{ position: 'absolute', top: 16, left: 16, backgroundColor: 'rgba(15, 23, 42, 0.88)', border: '1px solid rgba(255, 255, 255, 0.14)', padding: '6px 14px', borderRadius: 10, display: 'flex', alignItems: 'center', gap: 10, zIndex: 5 }}>
                        <span style={{ color: '#f8fafc', fontWeight: 700, fontSize: 12 }}>
                          {isLocalScreenSharing ? `${myDisplayName} (You are presenting)` : `${screenPresenterName} is presenting`}
                        </span>
                        {isLocalScreenSharing ? (
                          <>
                            <button
                              type="button"
                              onClick={stopScreenShare}
                              style={{ backgroundColor: '#ef4444', color: '#ffffff', border: 'none', borderRadius: 6, padding: '3px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                            >
                              Stop presenting
                            </button>
                            {showCallScreenPreview && (
                              <button
                                type="button"
                                onClick={() => setShowCallScreenPreview(false)}
                                style={{ backgroundColor: 'rgba(255,255,255,0.1)', color: '#cbd5e1', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '3px 8px', fontSize: 11, cursor: 'pointer' }}
                              >
                                Hide feed
                              </button>
                            )}
                          </>
                        ) : (
                          <span style={{ fontSize: 11, color: '#94a3b8' }}>Viewing presentation</span>
                        )}
                      </div>
                    </div>

                    <div style={{ width: 240, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto', maxHeight: 'calc(100vh - 200px)', flexShrink: 0 }}>
                      {activeCallParticipants.map((p) => (
                        <div
                          key={p.id}
                          style={{
                            height: 165,
                            flexShrink: 0,
                            borderRadius: 14,
                            backgroundColor: p.isAway ? '#06b6d4' : p.isCameraOn ? '#000000' : p.bgColor || '#0ea5e9',
                            overflow: 'hidden',
                            position: 'relative',
                            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.08)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          {p.isAway ? (
                            <EmptyOfficeChairView />
                          ) : p.isCameraOn && (p.videoTrack || p.videoStream) ? (
                            <CallViewVideoTile track={p.videoTrack} stream={p.videoStream} isLocal={p.isLocal} />
                          ) : (
                            <img src={getAvatarUrl({ name: p.name, avatar_seed: p.avatarSeed })} alt={p.name} style={{ width: 78, height: 78, borderRadius: '50%', objectFit: 'cover', border: '3px solid #ffffff' }} />
                          )}
                          <div style={{ position: 'absolute', bottom: 10, left: 10, backgroundColor: 'rgba(255, 255, 255, 0.92)', padding: '3px 10px', borderRadius: 14, display: 'flex', alignItems: 'center', gap: 5 }}>
                            {p.isMuted && <MicOff size={12} color="#ef4444" />}
                            <span style={{ color: '#0f172a', fontWeight: 700, fontSize: 11 }}>{p.name}</span>
                          </div>
                          <div style={{ position: 'absolute', bottom: 12, right: 12, width: 8, height: 8, borderRadius: '50%', backgroundColor: p.isAway ? '#ef4444' : '#22c55e', border: '1.5px solid #ffffff' }} />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', width: '100%', height: '100%', gap: 18, alignItems: 'center', justifyContent: 'center' }}>
                    <div
                      style={{
                        flex: remoteCallParticipants.length > 0 ? 1 : 'none',
                        width: '100%',
                        maxWidth: remoteCallParticipants.length > 0 ? 'none' : isCallChatOpen ? 640 : 780,
                        height: '100%',
                        maxHeight: 'calc(100vh - 200px)',
                        borderRadius: 16,
                        backgroundColor: isCameraOff ? '#ec4899' : '#000000',
                        overflow: 'hidden',
                        position: 'relative',
                        boxShadow: '0 4px 18px rgba(0, 0, 0, 0.08)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {!isCameraOff ? (
                        <CallViewVideoTile track={localVideoTrack} stream={cameraStream} isLocal />
                      ) : (
                        <img src={getAvatarUrl({ name: myDisplayName, avatar_seed: profile.avatar_seed, avatar_url: profile.avatar_url })} alt={myDisplayName} style={{ width: 210, height: 210, borderRadius: '50%', objectFit: 'cover', border: '4px solid #ffffff' }} />
                      )}
                      <div style={{ position: 'absolute', bottom: 16, left: 16, backgroundColor: 'rgba(255, 255, 255, 0.92)', padding: '4px 12px', borderRadius: 16, display: 'flex', alignItems: 'center', gap: 6 }}>
                        {isMuted && <MicOff size={13} color="#ef4444" />}
                        <span style={{ color: '#0f172a', fontWeight: 700, fontSize: 12 }}>{myDisplayName}</span>
                      </div>
                      <div style={{ position: 'absolute', bottom: 18, right: 18, width: 10, height: 10, borderRadius: '50%', backgroundColor: isLocalAway ? '#ef4444' : '#22c55e', border: '2px solid #ffffff' }} />
                    </div>

                    {remoteCallParticipants.map((p) => (
                      <div
                        key={p.id}
                        style={{
                          flex: 1,
                          height: '100%',
                          maxHeight: 'calc(100vh - 200px)',
                          borderRadius: 16,
                          backgroundColor: p.isAway ? '#06b6d4' : p.isCameraOn ? '#000000' : p.bgColor || '#0ea5e9',
                          overflow: 'hidden',
                          position: 'relative',
                          boxShadow: '0 4px 18px rgba(0, 0, 0, 0.08)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        {p.isAway ? (
                          <EmptyOfficeChairView />
                        ) : p.isCameraOn && (p.videoTrack || p.videoStream) ? (
                          <CallViewVideoTile track={p.videoTrack} stream={p.videoStream} />
                        ) : (
                          <img src={getAvatarUrl({ name: p.name, avatar_seed: p.avatarSeed })} alt={p.name} style={{ width: 210, height: 210, borderRadius: '50%', objectFit: 'cover', border: '4px solid #ffffff' }} />
                        )}
                        <div style={{ position: 'absolute', bottom: 16, left: 16, backgroundColor: 'rgba(255, 255, 255, 0.92)', padding: '4px 12px', borderRadius: 16, display: 'flex', alignItems: 'center', gap: 6 }}>
                          {p.isMuted && <MicOff size={13} color="#ef4444" />}
                          <span style={{ color: '#0f172a', fontWeight: 700, fontSize: 12 }}>{p.name}</span>
                        </div>
                        <div style={{ position: 'absolute', bottom: 18, right: 18, width: 10, height: 10, borderRadius: '50%', backgroundColor: p.isAway ? '#ef4444' : '#22c55e', border: '2px solid #ffffff' }} />
                      </div>
                    ))}
                  </div>
                )}

                {floatingRoomToast && (
                  <div style={{ position: 'absolute', bottom: 24, right: 28, backgroundColor: '#ffffff', borderRadius: 12, padding: '12px 16px', boxShadow: '0 12px 30px rgba(0,0,0,0.16)', border: '1px solid #e2e8f0', minWidth: 260, maxWidth: 360, zIndex: 35 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a' }}>{floatingRoomToast.roomName}</span>
                      <button type="button" onClick={() => setFloatingRoomToast(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94a3b8' }}>
                        <X size={13} />
                      </button>
                    </div>
                    <div style={{ fontSize: 13, color: '#475569' }}>
                      <strong style={{ color: '#1e293b' }}>{floatingRoomToast.senderName}: </strong>
                      {floatingRoomToast.text}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {isDocPipOpen && (
            <div style={{ position: 'absolute', top: '38%', left: '50%', transform: 'translate(-50%, -50%)', backgroundColor: '#ffffff', borderRadius: 16, padding: '32px 40px', boxShadow: '0 20px 40px rgba(0,0,0,0.12)', textAlign: 'center', zIndex: 35, border: '1px solid #e2e8f0' }}>
              <h2 style={{ fontSize: 18, fontWeight: 700, color: '#0f172a', marginBottom: 16 }}>Videos moved to picture-in-picture</h2>
              <button type="button" onClick={closeDocumentPip} style={{ backgroundColor: '#ffffff', border: '1.5px solid #cbd5e1', borderRadius: 8, padding: '8px 20px', fontSize: 13, fontWeight: 600, color: '#0f172a', cursor: 'pointer' }}>
                Bring videos back here
              </button>
            </div>
          )}

          {isDocPipOpen &&
            docPipContainer &&
            createPortal(
              <CosmosPipCard
                userName={myDisplayName}
                userAvatarSeed={profile.avatar_seed || myDisplayName}
                isCameraOff={isCameraOff}
                isMuted={isMuted}
                isScreenSharing={isScreenSharing}
                isLocalPresenter={isLocalScreenSharing}
                presenterName={screenPresenterName}
                isHandRaised={isHandRaised}
                cameraStream={cameraStream}
                screenStream={isLocalScreenSharing ? screenStream : null}
                activeScreenTrack={activeScreenTrack}
                videoTrack={localVideoTrack}
                audioTrack={localAudioTrack}
                participants={activeCallParticipants}
                onToggleMute={() => void toggleMicrophone()}
                onToggleCamera={() => void toggleCamera()}
                onToggleScreenShare={() => void toggleScreenShare()}
                onToggleHand={() => setIsHandRaised((h) => !h)}
                onExpandToCall={() => {
                  closeDocumentPip()
                  setViewMode('call')
                }}
                onClose={closeDocumentPip}
                onPopOutPip={closeDocumentPip}
                isPoppedOut
                onLeave={() => {
                  cleanupMedia()
                  navigate('/dashboard')
                }}
                spaceName={org?.name || 'Virtual Office'}
              />,
              docPipContainer,
            )}

          {viewMode === 'space' && !isDocPipOpen && isPipVisible && !isScreenSharing && shouldRenderCallSection && (
            <CosmosCallSection participants={activeCallParticipants} onToggleMyMic={() => void toggleMicrophone()} onToggleMyCam={() => void toggleCamera()} />
          )}

          {viewMode === 'space' && !isDocPipOpen && isPipVisible && isScreenSharing && (
            <CosmosPipCard
              userName={myDisplayName}
              userAvatarSeed={profile.avatar_seed || myDisplayName}
              isCameraOff={isCameraOff}
              isMuted={isMuted}
              isScreenSharing={isScreenSharing}
              isLocalPresenter={isLocalScreenSharing}
              presenterName={screenPresenterName}
              isHandRaised={isHandRaised}
              cameraStream={cameraStream}
              screenStream={isLocalScreenSharing ? screenStream : null}
              activeScreenTrack={activeScreenTrack}
              videoTrack={localVideoTrack}
              audioTrack={localAudioTrack}
              participants={activeCallParticipants}
              onToggleMute={() => void toggleMicrophone()}
              onToggleCamera={() => void toggleCamera()}
              onToggleScreenShare={() => void toggleScreenShare()}
              onToggleHand={() => setIsHandRaised((h) => !h)}
              onExpandToCall={() => setViewMode('call')}
              onClose={() => setIsPipVisible(false)}
              onPopOutPip={() => void openDocumentPip()}
              onLeave={leaveOffice}
              spaceName={org?.name || 'Virtual Office'}
            />
          )}
        </div>
        {isCallChatOpen && (
          <RoomChatSidebar
            roomName={currentRoomDisplayName}
            messages={currentRoomMessages}
            sending={isSendingRoomMsg}
            canSendMessage={canPostInCurrentRoom}
            readOnlyNotice="Only Admins, Managers, and Team Leads can post in # announcements."
            onSendMessage={handleSendRoomMessage}
            onClose={() => {
              setIsCallChatOpen(false)
              setActiveChannelName(null)
            }}
            onEnableNotifications={() => void handleEnableNotifications()}
            onPreviewImage={(url, gallery, idx = 0) =>
              setPreviewLightbox({
                images: gallery && gallery.length > 0 ? gallery : [{ url }],
                index: gallery && gallery.length > 0 ? Math.max(0, Math.min(idx, gallery.length - 1)) : 0,
              })
            }
          />
        )}
      </div>

      {/* 3. BOTTOM CALL CONTROLS DOCK (Cohesive light surface) */}
      <footer
        style={{
          height: 64,
          backgroundColor: '#ffffff',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 28px',
          zIndex: 30,
          flexShrink: 0,
        }}
      >
        {/* Left: Avatar + Mic + Camera + Share */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
          <button
            type="button"
            onClick={() => setIsProfilePopoverOpen((v) => !v)}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', cursor: 'pointer', minWidth: 46, background: 'none', border: 'none', padding: 0 }}
          >
            <div style={{ position: 'relative', width: 28, height: 28 }}>
              <img
                src={getAvatarUrl({ name: myDisplayName, email: me?.email, avatar_seed: profile.avatar_seed, avatar_url: profile.avatar_url })}
                alt=""
                style={{ width: 28, height: 28, borderRadius: '50%', backgroundColor: '#f1f5f9', objectFit: 'cover', border: isProfilePopoverOpen ? '2px solid #2563eb' : '1.5px solid #cbd5e1' }}
              />
              <span
                style={{
                  position: 'absolute',
                  bottom: -1,
                  right: -1,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  backgroundColor: profile.status_mode === 'Away' ? '#ef4444' : profile.status_mode === 'Listening' ? '#f59e0b' : '#22c55e',
                  border: '1.5px solid #ffffff',
                }}
              />
            </div>
            <span style={{ fontSize: 11, fontWeight: 600, marginTop: 2, color: '#0f172a', maxWidth: 64, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {myDisplayName.split(' ')[0]}
            </span>
          </button>

          <button type="button" onClick={() => void toggleMicrophone()} style={{ ...dockItemBtn, color: isMuted ? '#ef4444' : '#334155' }}>
            {isMuted ? <MicSlashIcon size={20} color="#ef4444" /> : <MicActiveIcon size={20} color="#0f172a" />}
            <span style={dockLabel}>{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          <button type="button" onClick={() => void toggleCamera()} style={{ ...dockItemBtn, color: isCameraOff ? '#ef4444' : '#334155' }}>
            {isCameraOff ? <CamSlashIcon size={20} color="#ef4444" /> : <CamActiveIcon size={20} color="#0f172a" />}
            <span style={dockLabel}>Camera</span>
          </button>

          <button
            type="button"
            disabled={viewerShareLocked}
            onClick={() => void toggleScreenShare()}
            title={
              isLocalScreenSharing
                ? 'Stop sharing'
                : viewerShareLocked
                  ? `Only ${screenPresenterName} can stop presenting`
                  : 'Share screen'
            }
            aria-label={
              isLocalScreenSharing
                ? 'Stop sharing'
                : viewerShareLocked
                  ? `Only ${screenPresenterName} can stop presenting`
                  : 'Share screen'
            }
            style={{
              ...dockItemBtn,
              color: isLocalScreenSharing ? '#2563eb' : viewerShareLocked ? '#94a3b8' : '#334155',
              backgroundColor: isLocalScreenSharing ? '#eff6ff' : 'transparent',
              border: isLocalScreenSharing ? '1.5px solid #3b82f6' : '1.5px solid transparent',
              borderRadius: 8,
              padding: isLocalScreenSharing ? '4px 10px' : '4px 0',
              opacity: viewerShareLocked ? 0.55 : 1,
              cursor: viewerShareLocked ? 'not-allowed' : 'pointer',
            }}
          >
            <ScreenIcon size={20} color={isLocalScreenSharing ? '#2563eb' : viewerShareLocked ? '#94a3b8' : '#0f172a'} />
            <span style={dockLabel}>{isLocalScreenSharing ? 'Stop Share' : viewerShareLocked ? 'Presenting' : 'Share'}</span>
          </button>
        </div>

        {/* Center: Invite + Hand + More */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
          {!isGuestUser && (
            <button type="button" onClick={() => setIsInviteOpen(true)} style={{ ...dockItemBtn, color: '#334155' }}>
              <UserPlus size={20} />
              <span style={dockLabel}>Invite</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !isHandRaised
              setIsHandRaised(next)
              notify(next ? 'Raised your hand ✋' : 'Lowered your hand')
            }}
            style={{ ...dockItemBtn, color: isHandRaised ? '#d97706' : '#334155' }}
          >
            <HandSvgIcon size={20} active={isHandRaised} />
            <span style={dockLabel}>Hand</span>
          </button>

          <div style={{ position: 'relative' }}>
            <button type="button" onClick={() => setIsMoreMenuOpen((v) => !v)} style={{ ...dockItemBtn, color: '#334155' }}>
              <MoreHorizontal size={20} />
              <span style={dockLabel}>More</span>
            </button>
            {isMoreMenuOpen && (
              <>
                <div onClick={() => setIsMoreMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 990 }} />
                <div style={{ position: 'absolute', bottom: 54, left: '50%', transform: 'translateX(-50%)', width: 220, backgroundColor: '#ffffff', borderRadius: 10, padding: '6px 0', boxShadow: '0 12px 32px rgba(0,0,0,0.28)', zIndex: 995, color: '#1e293b' }}>
                  <SpaceMenuItem icon={<Video size={14} />} label={isPipVisible ? 'Hide Mini Video Card' : 'Show Mini Video Card'} onClick={() => { setIsPipVisible((v) => !v); setIsMoreMenuOpen(false) }} />
                  <SpaceMenuItem icon={<Settings size={14} />} label="Audio & Video Settings" onClick={() => { setIsUserPrefOpen(true); setIsMoreMenuOpen(false) }} />
                  <SpaceMenuItem icon={<HelpCircle size={14} />} label="Keyboard Shortcuts" onClick={() => { notify('WASD / Arrows: Walk · Cmd/Ctrl+K: Quick Jump'); setIsMoreMenuOpen(false) }} />
                  <div style={{ height: 1, backgroundColor: '#f1f5f9', margin: '4px 0' }} />
                  <SpaceMenuItem icon={<LogOut size={14} />} label="Leave Office Space" danger onClick={leaveOffice} />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right: Chat + Captions + Apps + Leave */}
        {(() => {
          const totalUnreadDm = contacts.reduce((sum, c) => sum + (c.unread_count ?? 0), 0)
          return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <button
            type="button"
            onClick={() => {
              if (viewMode === 'call') setIsCallChatOpen((v) => !v)
              else setIsDirectChatOpen(true)
            }}
            style={{ ...dockItemBtn, position: 'relative', color: (viewMode === 'call' ? isCallChatOpen : isDirectChatOpen) ? '#2563eb' : '#475569' }}
          >
            <MessageSquare size={20} />
            {totalUnreadDm > 0 && (
              <span
                aria-label={`${totalUnreadDm} unread direct messages`}
                style={{
                  position: 'absolute',
                  top: -2,
                  right: -4,
                  minWidth: 16,
                  height: 16,
                  padding: '0 4px',
                  borderRadius: 99,
                  backgroundColor: '#ef4444',
                  color: '#ffffff',
                  fontSize: 10,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: '1.5px solid #ffffff',
                }}
              >
                {totalUnreadDm > 99 ? '99+' : totalUnreadDm}
              </span>
            )}
            <span style={dockLabel}>Chat</span>
          </button>

          <button type="button" onClick={() => notify('Live captions ready')} style={{ ...dockItemBtn, color: '#475569' }}>
            <FileText size={20} />
            <span style={dockLabel}>Captions</span>
          </button>

          {!isGuestUser && (
            <button type="button" onClick={() => navigate(`${base}/list`)} style={{ ...dockItemBtn, color: '#475569' }}>
              <LayoutGrid size={20} />
              <span style={dockLabel}>Rooms</span>
            </button>
          )}

          <button type="button" onClick={leaveOffice} style={{ ...dockItemBtn, color: '#ef4444' }}>
            <LogOut size={20} />
            <span style={{ ...dockLabel, color: '#ef4444', fontWeight: 600 }}>Leave</span>
          </button>
        </div>
          )
        })()}
      </footer>

      {/* Enable Notifications Floating Card */}
      {showNotificationBanner && (
        <div style={{ position: 'fixed', bottom: 80, right: 28, zIndex: 45, backgroundColor: '#ffffff', borderRadius: 12, padding: '16px 20px', boxShadow: '0 12px 30px rgba(0, 0, 0, 0.15)', border: '1px solid #e2e8f0', width: 320, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 13, color: '#334155', fontWeight: 500, lineHeight: 1.4 }}>
              Enable notifications to keep on top of messages in Virtual Office.
            </span>
            <button
              type="button"
              onClick={() => {
                localStorage.setItem('cosmos_notif_banner_dismissed', 'true')
                setShowNotificationBanner(false)
              }}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}
            >
              <X size={14} />
            </button>
          </div>
          <button
            type="button"
            onClick={() => void handleEnableNotifications()}
            style={{ alignSelf: 'flex-start', backgroundColor: '#1e1e24', color: '#ffffff', border: 'none', borderRadius: 8, padding: '8px 18px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            Enable Notifications
          </button>
        </div>
      )}

      {/* Colleagues' voices. Mounted once, whatever is on screen: hiding the mini video card, switching between
          Space and Call view or opening picture-in-picture must never silence the call. */}
      <div aria-hidden style={{ display: 'none' }}>
        {remoteCallParticipants.filter((p) => !p.isAway && p.audioTrack).map((p) => (
          <CallViewAudioPlayer key={p.id} track={p.audioTrack} onBlocked={announceAudioBlocked} />
        ))}
      </div>
      {showCameraPrompt && (
        <div role="dialog" aria-label="Turn on camera?" style={{ position: 'fixed', bottom: 96, left: '50%', transform: 'translateX(-50%)', zIndex: 60, backgroundColor: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 14, boxShadow: '0 12px 30px rgba(15, 23, 42, 0.18)', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, maxWidth: 520 }}>
          <span style={{ fontSize: 13, color: '#0f172a' }}>{'\ud83d\udcf9'} {cameraPrompt}</span>
          <button type="button" onClick={() => { setCameraPrompt(null); void toggleCamera() }}
            style={{ border: 'none', borderRadius: 8, backgroundColor: '#2563eb', color: '#ffffff', fontSize: 12, fontWeight: 700, padding: '7px 12px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
            Turn on camera
          </button>
          <button type="button" onClick={() => setCameraPrompt(null)}
            style={{ border: 'none', background: 'transparent', color: '#64748b', fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            Not now
          </button>
        </div>
      )}
      {videoError && (
        <div role="alert" style={{ position: 'fixed', top: 72, left: '50%', transform: 'translateX(-50%)', zIndex: 60, backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: 12, padding: '10px 14px', fontSize: 13, maxWidth: 620, display: 'flex', gap: 10, alignItems: 'center' }}>
          <span>{videoError}</span>
          <button type="button" onClick={() => setVideoError(null)} style={{ border: 'none', background: 'transparent', color: '#991b1b', fontWeight: 700, cursor: 'pointer' }}>Dismiss</button>
        </div>
      )}
      {toastText && (
        <div style={{ position: 'fixed', top: 76, left: '50%', transform: 'translateX(-50%)', zIndex: 1100, backgroundColor: '#0f172a', color: '#ffffff', padding: '8px 16px', borderRadius: 10, fontSize: 13, fontWeight: 600, boxShadow: '0 8px 24px rgba(0,0,0,0.28)' }}>
          {toastText}
        </div>
      )}

      {/* Owner-only incoming knock notifications (strictly filtered to current Admin/TL lock owner) */}
      {canManageRoomLocks && incomingKnocks.length > 0 && (
        <div
          role="dialog"
          aria-label="Someone is Knocking"
          style={{
            position: 'fixed',
            top: 76,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1050,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            maxWidth: 460,
            width: 'calc(100vw - 32px)',
          }}
        >
          {incomingKnocks.map((knock) => {
            const busy = Boolean(respondingKnockIds[knock.id])
            return (
              <div
                key={knock.id}
                style={{
                  backgroundColor: '#ffffff',
                  border: '1.5px solid #f59e0b',
                  borderRadius: 14,
                  padding: '12px 16px',
                  boxShadow: '0 14px 32px rgba(15, 23, 42, 0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
                    🚪 Someone is Knocking
                  </div>
                  <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                    <strong>{knock.requester_name}</strong> wants to enter <strong>{knock.room_name}</strong>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespondKnock(knock.id, knock.room_name, 'approve')}
                    style={{
                      border: 'none',
                      borderRadius: 8,
                      backgroundColor: '#16a34a',
                      color: '#ffffff',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '7px 12px',
                      cursor: busy ? 'not-allowed' : 'pointer',
                      opacity: busy ? 0.65 : 1,
                    }}
                  >
                    Let In
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespondKnock(knock.id, knock.room_name, 'decline')}
                    style={{
                      border: '1px solid #fecaca',
                      borderRadius: 8,
                      backgroundColor: '#fef2f2',
                      color: '#b91c1c',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '7px 12px',
                      cursor: busy ? 'not-allowed' : 'pointer',
                      opacity: busy ? 0.65 : 1,
                    }}
                  >
                    Decline
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Room-creator notifications when unassigned members ask to join a scheduled meeting */}
      {incomingMeetingJoinReqs.length > 0 && (
        <div
          role="dialog"
          aria-label="Meeting Join Request"
          style={{
            position: 'fixed',
            top: incomingKnocks.length > 0 ? 156 : 76,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1050,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            maxWidth: 460,
            width: 'calc(100vw - 32px)',
          }}
        >
          {incomingMeetingJoinReqs.map((req) => {
            const busy = Boolean(respondingMeetingReqIds[req.id])
            return (
              <div
                key={req.id}
                style={{
                  backgroundColor: '#ffffff',
                  border: '1.5px solid #2563eb',
                  borderRadius: 14,
                  padding: '12px 16px',
                  boxShadow: '0 14px 32px rgba(15, 23, 42, 0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
                    📹 Meeting Join Request
                  </div>
                  <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                    <strong>{req.requester_name}</strong>
                    {req.requester_department ? ` (${req.requester_department})` : ''} wants to join{' '}
                    <strong>{req.room_name}</strong>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespondMeetingJoin(req, 'approve')}
                    style={{
                      border: 'none',
                      borderRadius: 8,
                      backgroundColor: '#16a34a',
                      color: '#ffffff',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '7px 12px',
                      cursor: busy ? 'not-allowed' : 'pointer',
                      opacity: busy ? 0.65 : 1,
                    }}
                  >
                    Let In
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespondMeetingJoin(req, 'decline')}
                    style={{
                      border: '1px solid #fecaca',
                      borderRadius: 8,
                      backgroundColor: '#fef2f2',
                      color: '#b91c1c',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '7px 12px',
                      cursor: busy ? 'not-allowed' : 'pointer',
                      opacity: busy ? 0.65 : 1,
                    }}
                  >
                    Decline
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Waiting indicator while a colleague outside a locked cabin waits for approval */}
      {pendingKnockRoom && (
        <div
          style={{
            position: 'fixed',
            bottom: 84,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 65,
            backgroundColor: '#fffbeb',
            border: '1px solid #f59e0b',
            color: '#92400e',
            borderRadius: 12,
            padding: '8px 16px',
            fontSize: 12,
            fontWeight: 600,
            boxShadow: '0 8px 20px rgba(0,0,0,0.12)',
          }}
        >
          🚪 Knocking on {pendingKnockRoom}... waiting for the lock owner
        </div>
      )}

      {/* Knock confirmation modal when clicking / walking into a locked cabin */}
      {knockModalRoom && (
        <div
          onClick={() => setKnockModalRoom(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.45)',
            zIndex: 1080,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            role="dialog"
            aria-label={`${knockModalRoom} is locked`}
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#ffffff',
              borderRadius: 16,
              padding: 24,
              maxWidth: 380,
              width: '100%',
              boxShadow: '0 20px 44px rgba(15, 23, 42, 0.28)',
              border: '1px solid #e2e8f0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <div style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: '#fef3c7', color: '#d97706', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Lock size={20} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0f172a' }}>
                  {knockModalRoom} is Locked
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: 12, color: '#64748b' }}>
                  Locked by {roomLocks[knockModalRoom]?.locked_by_name || 'the room lock owner'}
                </p>
              </div>
            </div>
            <p style={{ margin: '0 0 18px', fontSize: 13, color: '#475569', lineHeight: 1.5 }}>
              Send a knock request to the current lock owner so they can let you in.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                onClick={() => setKnockModalRoom(null)}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  backgroundColor: '#ffffff',
                  color: '#475569',
                  fontSize: 13,
                  fontWeight: 600,
                  padding: '8px 14px',
                  cursor: 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSendingKnock}
                onClick={() => void handleSendKnock(knockModalRoom)}
                style={{
                  border: 'none',
                  borderRadius: 8,
                  backgroundColor: '#2563eb',
                  color: '#ffffff',
                  fontSize: 13,
                  fontWeight: 700,
                  padding: '8px 16px',
                  cursor: isSendingKnock ? 'not-allowed' : 'pointer',
                  opacity: isSendingKnock ? 0.7 : 1,
                }}
              >
                {isSendingKnock ? 'Sending...' : 'Knock to Enter'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin / Manager / Team Lead: Floating Guest Room Access Requests */}
      {isAdminOrOwner && pendingGuestRequests.length > 0 && (
        <div
          role="dialog"
          aria-label="Guest Access Request"
          style={{
            position: 'fixed',
            top: 76,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1060,
            width: 500,
            maxWidth: 'calc(100vw - 32px)',
            backgroundColor: '#0f172a',
            border: '2px solid #3b82f6',
            borderRadius: 16,
            boxShadow: '0 16px 36px rgba(0, 0, 0, 0.45)',
            padding: '16px 20px',
            color: '#ffffff',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {pendingGuestRequests.map((req) => {
            const busy = Boolean(respondingGuestIds[req.id])
            return (
              <div key={req.id}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
                    🔔 Guest Access Request
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, backgroundColor: '#fef3c7', color: '#92400e', padding: '2px 8px', borderRadius: 6 }}>
                    Awaiting Decision
                  </span>
                </div>
                <div style={{ fontSize: 13, color: '#cbd5e1', lineHeight: 1.5, marginBottom: 12 }}>
                  <strong style={{ color: '#ffffff' }}>{req.guest_name}</strong> is asking permission to move to{' '}
                  <strong style={{ color: '#38bdf8' }}>{req.requested_room_name}</strong>.
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespondGuestRequest(req.id, 'reject')}
                    style={{
                      border: '1px solid #ef4444',
                      borderRadius: 8,
                      backgroundColor: 'transparent',
                      color: '#fca5a5',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '7px 12px',
                      cursor: busy ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespondGuestRequest(req.id, 'approve_room')}
                    style={{
                      border: 'none',
                      borderRadius: 8,
                      backgroundColor: '#16a34a',
                      color: '#ffffff',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '7px 12px',
                      cursor: busy ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Approve This Room
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRespondGuestRequest(req.id, 'approve_all')}
                    style={{
                      border: 'none',
                      borderRadius: 8,
                      backgroundColor: '#2563eb',
                      color: '#ffffff',
                      fontSize: 12,
                      fontWeight: 700,
                      padding: '7px 12px',
                      cursor: busy ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Approve All (Full Space)
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Guest: Room Permission Waiting / Outcome Modal */}
      {guestRequestModalZone && (
        <div
          onClick={() => {
            if (guestRequestStatus !== 'approved_room' && guestRequestStatus !== 'approved_all') {
              setGuestRequestModalZone(null)
            }
          }}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            zIndex: 1090,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            role="dialog"
            aria-label="Guest Room Access"
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: '#ffffff',
              borderRadius: 16,
              padding: 24,
              maxWidth: 420,
              width: '100%',
              boxShadow: '0 20px 44px rgba(15, 23, 42, 0.28)',
              border: '1px solid #e2e8f0',
              textAlign: 'center',
            }}
          >
            <div style={{ width: 44, height: 44, margin: '0 auto 12px', borderRadius: 12, backgroundColor: guestRequestStatus === 'rejected' ? '#fef2f2' : guestRequestStatus === 'pending' ? '#fffbeb' : '#ecfdf5', color: guestRequestStatus === 'rejected' ? '#dc2626' : guestRequestStatus === 'pending' ? '#d97706' : '#16a34a', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Shield size={22} />
            </div>
            <h3 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: '#0f172a' }}>
              {guestRequestStatus === 'pending'
                ? `Requesting Access to ${guestRequestModalZone.name}`
                : guestRequestStatus === 'rejected'
                  ? `Access to ${guestRequestModalZone.name} Declined`
                  : `Permission Granted!`}
            </h3>
            <p style={{ margin: '0 0 18px', fontSize: 13, color: '#475569', lineHeight: 1.5 }}>
              {guestRequestStatus === 'pending'
                ? 'Waiting for an Admin, Manager, or Team Lead to approve this room or grant full office access.'
                : guestRequestStatus === 'rejected'
                  ? 'Your request was declined. You remain restricted to your permitted room(s).'
                  : `Entering ${guestRequestModalZone.name}...`}
            </p>
            {(guestRequestStatus === 'pending' || guestRequestStatus === 'rejected') && (
              <button
                type="button"
                onClick={() => setGuestRequestModalZone(null)}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  backgroundColor: '#ffffff',
                  color: '#334155',
                  fontSize: 13,
                  fontWeight: 600,
                  padding: '8px 18px',
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            )}
          </div>
        </div>
      )}

      {previewLightbox && previewLightbox.images[previewLightbox.index] && (
        <div
          onClick={() => setPreviewLightbox(null)}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0, 0, 0, 0.9)', zIndex: 9999, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ position: 'absolute', top: 20, left: 28, right: 28, display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: '#ffffff' }}
          >
            <div style={{ fontSize: 13, fontWeight: 600, color: '#e2e8f0' }}>
              {previewLightbox.images.length > 1
                ? `${previewLightbox.index + 1} / ${previewLightbox.images.length}${previewLightbox.images[previewLightbox.index].name ? ` · ${previewLightbox.images[previewLightbox.index].name}` : ''}`
                : previewLightbox.images[previewLightbox.index].name || 'Preview'}
            </div>
            <button
              type="button"
              aria-label="Close image preview"
              onClick={() => setPreviewLightbox(null)}
              style={{ width: 40, height: 40, borderRadius: '50%', backgroundColor: 'rgba(255,255,255,0.22)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} />
            </button>
          </div>

          {previewLightbox.images.length > 1 && (
            <button
              type="button"
              aria-label="Previous image"
              onClick={(e) => {
                e.stopPropagation()
                setPreviewLightbox((cur) =>
                  cur ? { ...cur, index: (cur.index - 1 + cur.images.length) % cur.images.length } : null,
                )
              }}
              style={{ position: 'absolute', left: 20, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, borderRadius: '50%', backgroundColor: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <ChevronLeft size={24} />
            </button>
          )}

          <img
            src={previewLightbox.images[previewLightbox.index].url}
            alt={previewLightbox.images[previewLightbox.index].name || 'Preview'}
            style={{ maxWidth: '84vw', maxHeight: '82vh', objectFit: 'contain', borderRadius: 8 }}
            onClick={(e) => e.stopPropagation()}
          />

          {previewLightbox.images.length > 1 && (
            <button
              type="button"
              aria-label="Next image"
              onClick={(e) => {
                e.stopPropagation()
                setPreviewLightbox((cur) =>
                  cur ? { ...cur, index: (cur.index + 1) % cur.images.length } : null,
                )
              }}
              style={{ position: 'absolute', right: 20, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, borderRadius: '50%', backgroundColor: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <ChevronRight size={24} />
            </button>
          )}
        </div>
      )}

      <DirectChatDrawer
        open={isDirectChatOpen}
        onClose={() => setIsDirectChatOpen(false)}
        selectedContact={selectedContact}
        presenceStatus={presenceStatusMap}
      />

      <CosmosProfileStatusModal
        key={`${profile.name ?? ''}-${profile.avatar_seed ?? ''}-${profile.status_mode ?? ''}`}
        userName={myDisplayName}
        userEmail={me?.email || ''}
        profile={profile}
        onUpdateProfile={handleUpdateProfile}
        onChangeStatusMode={handleChangeStatusMode}
        isPopoverOpen={isProfilePopoverOpen}
        onClosePopover={() => setIsProfilePopoverOpen(false)}
        onOpenEditProfile={() => setIsEditProfileOpen(true)}
        isEditProfileOpen={isEditProfileOpen}
        onCloseEditProfile={() => setIsEditProfileOpen(false)}
        isCustomStatusOpen={isCustomStatusOpen}
        onOpenCustomStatus={() => setIsCustomStatusOpen(true)}
        onCloseCustomStatus={() => setIsCustomStatusOpen(false)}
        onOpenPreferences={() => setIsUserPrefOpen(true)}
      />

      <CosmosModals
        userName={myDisplayName}
        userEmail={me?.email || ''}
        userRole={me?.role || 'ADMIN'}
        orgName={org?.name || 'Virtual Office'}
        orgSlug={org?.slug || 'office'}
        basePath={base}
        contacts={contacts}
        presences={presences}
        rooms={backendRooms}
        roomLocks={roomLocks}
        notifications={officeNotifications}
        activeOnlineCount={presences.filter((p) => p.status !== 'OFFLINE').length + 1}
        isUserPrefOpen={isUserPrefOpen}
        onCloseUserPref={() => setIsUserPrefOpen(false)}
        isInviteOpen={isInviteOpen}
        onCloseInvite={() => setIsInviteOpen(false)}
        isOfficeHoursOpen={isOfficeHoursOpen}
        onCloseOfficeHours={() => setIsOfficeHoursOpen(false)}
        isSpaceSettingsOpen={isSpaceSettingsOpen}
        onCloseSpaceSettings={() => setIsSpaceSettingsOpen(false)}
        isAnalyticsOpen={isAnalyticsOpen}
        onCloseAnalytics={() => setIsAnalyticsOpen(false)}
        isActivitiesOpen={isActivitiesOpen}
        onCloseActivities={() => setIsActivitiesOpen(false)}
        isMeetingChatsOpen={isMeetingChatsOpen}
        onCloseMeetingChats={() => setIsMeetingChatsOpen(false)}
        isCalendarOpen={isCalendarOpen}
        onCloseCalendar={() => setIsCalendarOpen(false)}
        isQuickSearchOpen={isQuickSearchOpen}
        onCloseQuickSearch={() => setIsQuickSearchOpen(false)}
        onSelectZone={(z) => {
          setViewMode('space')
          moveToZone(z)
        }}
        onSelectContact={(c) => {
          setSelectedContact(c)
          setIsDirectChatOpen(true)
        }}
        onSelectRoomChat={(roomName) => {
          setActiveChannelName(roomName)
          setIsCallChatOpen(true)
        }}
        onOpenDirectChat={() => setIsDirectChatOpen(true)}
        onJoinRoom={(roomId) => navigate(`${base}/meet/${roomId}`)}
        onNavigateRooms={() => navigate(`${base}/list`)}
        onMarkNotificationRead={(id) => {
          setOfficeNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)))
          void notificationService.markRead(id).catch(() => {})
        }}
        onNavigateMembers={() => navigate(`${base}/members`)}
        onNotify={notify}
      />
    </div>
  )
}

function SpaceMenuItem({
  icon,
  label,
  external,
  danger,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  external?: boolean
  danger?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 14px',
        fontSize: 13,
        fontWeight: 500,
        color: danger ? '#ef4444' : '#1e293b',
        background: 'none',
        border: 'none',
        cursor: 'pointer',
        textAlign: 'left',
      }}
    >
      <span style={{ color: danger ? '#ef4444' : '#64748b', display: 'flex' }}>{icon}</span>
      <span style={{ flex: 1 }}>{label}</span>
      {external && <ExternalLink size={12} color="#94a3b8" />}
    </button>
  )
}

const topPillBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  borderRadius: 8,
  border: '1px solid #e2e8f0',
  backgroundColor: '#f8fafc',
  color: '#334155',
  padding: '5px 11px',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
}

const sideLinkBtn: React.CSSProperties = {
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: '#475569',
  fontWeight: 500,
  fontSize: 13,
  textAlign: 'left',
  padding: '2px 4px',
}

const zoomIconBtn: React.CSSProperties = {
  width: 30,
  height: 30,
  borderRadius: '50%',
  border: 'none',
  background: 'transparent',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  color: '#334155',
}

const dockItemBtn: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  minWidth: 46,
  background: 'none',
  border: 'none',
}

const dockLabel: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 500,
  marginTop: 4,
  letterSpacing: '0.01em',
}
