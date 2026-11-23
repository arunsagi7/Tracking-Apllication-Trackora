import { useEffect, useRef, useState } from 'react'
import { ConnectionState, Room, RoomEvent, Track, type RemoteTrack } from 'livekit-client'

export type ViewerConnection = 'connecting' | 'waiting' | 'live' | 'reconnecting' | 'disconnected' | 'failed'

interface Props {
  url: string
  token: string
  onConnectionChange?: (state: ViewerConnection) => void
}

/** Subscribes (view only) to the employee's screen-share track. Nothing is recorded or stored. */
export function LiveViewer({ url, token, onConnectionChange }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [state, setState] = useState<ViewerConnection>('connecting')
  const notify = useRef(onConnectionChange)
  useEffect(() => { notify.current = onConnectionChange })

  useEffect(() => {
    const room = new Room({ adaptiveStream: true })
    let disposed = false
    const set = (s: ViewerConnection) => { if (!disposed) { setState(s); notify.current?.(s) } }

    const attach = (track: RemoteTrack) => {
      if (track.kind === Track.Kind.Video && track.source === Track.Source.ScreenShare && videoRef.current) {
        track.attach(videoRef.current)
        set('live')
      }
    }
    room
      .on(RoomEvent.TrackSubscribed, (track) => attach(track))
      .on(RoomEvent.TrackUnsubscribed, (track) => { track.detach(); set('waiting') })
      .on(RoomEvent.ConnectionStateChanged, (cs) => {
        if (cs === ConnectionState.Reconnecting || cs === ConnectionState.SignalReconnecting) set('reconnecting')
        else if (cs === ConnectionState.Disconnected) set('disconnected')
      })

    set('connecting')
    room.connect(url, token, { autoSubscribe: true })
      .then(() => {
        set('waiting')
        room.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => { if (pub.track) attach(pub.track) }))
      })
      .catch(() => set('failed'))

    return () => {
      disposed = true
      void room.disconnect()
    }
  }, [url, token])

  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-[#0F1F3D]">
      <video ref={videoRef} autoPlay playsInline muted className="aspect-video w-full object-contain" aria-label="Live view of the employee's screen" />
      {state !== 'live' && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-200">
          {state === 'connecting' && 'Connecting…'}
          {state === 'waiting' && "Connected. Waiting for the employee's screen…"}
          {state === 'reconnecting' && 'Connection interrupted. Reconnecting…'}
          {state === 'disconnected' && 'The live view has ended.'}
          {state === 'failed' && 'Could not connect to the live view. Check your network and try again.'}
        </div>
      )}
    </div>
  )
}
