// Runs inside the Trackora desktop app's WebView2. The host (C#) sends:
//   {type:'start', url, token}  -> show the screen picker, then publish ONE screen track (no audio)
//   {type:'stop'}               -> stop capturing and leave the room
//   {type:'selftest'}           -> compatibility check: capture briefly, never connect anywhere
// and receives: ready / started / cancelled / ended / error / selftest.
'use strict';
(function () {
  const LK = window.LivekitClient;
  const host = window.chrome && window.chrome.webview;
  const preview = document.getElementById('preview');
  let room = null;
  let tracks = [];

  function send(type, extra) { if (host) host.postMessage(Object.assign({ type: type }, extra || {})); }
  function text(err) { return String((err && (err.message || err.name)) || err || 'unknown error').slice(0, 300); }

  async function capture() {
    if (!LK) throw new Error('LiveKit client did not load');
    tracks = await LK.createLocalScreenTracks({
      audio: false,
      video: { displaySurface: 'monitor' },
      resolution: LK.ScreenSharePresets.h1080fps15.resolution,
      selfBrowserSurface: 'exclude',
      contentHint: 'detail',
    });
    const video = tracks.find(function (t) { return t.kind === 'video'; });
    if (!video) throw new Error('No screen track was captured');
    preview.srcObject = new MediaStream([video.mediaStreamTrack]);
    return video;
  }

  function cleanup() {
    tracks.forEach(function (t) { try { t.stop(); } catch (e) { /* already stopped */ } });
    tracks = [];
    preview.srcObject = null;
    const r = room;
    room = null;
    if (r) { try { r.disconnect(); } catch (e) { /* already gone */ } }
  }

  async function start(url, token) {
    let video;
    try { video = await capture(); }
    catch (err) {
      cleanup();
      send(err && err.name === 'NotAllowedError' ? 'cancelled' : 'error', { message: text(err) });
      return;
    }
    // The employee can also stop from Chromium's own "Stop sharing" control.
    video.mediaStreamTrack.addEventListener('ended', function () { if (tracks.length) { cleanup(); send('ended', { reason: 'capture_ended' }); } });
    try {
      room = new LK.Room({ adaptiveStream: false, dynacast: false });
      room.on(LK.RoomEvent.Disconnected, function () { if (room) { cleanup(); send('ended', { reason: 'disconnected' }); } });
      await room.connect(url, token, { autoSubscribe: false });
      await room.localParticipant.publishTrack(video, { source: LK.Track.Source.ScreenShare, simulcast: false });
    } catch (err) {
      cleanup();
      send('error', { message: text(err) });
      return;
    }
    const s = video.mediaStreamTrack.getSettings();
    send('started', { width: s.width || 0, height: s.height || 0 });
  }

  async function selftest() {
    const result = {
      livekitVersion: LK ? LK.version : null,
      getDisplayMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia),
      rtcPeerConnection: typeof RTCPeerConnection === 'function',
      secureContext: window.isSecureContext,
      userAgent: navigator.userAgent,
    };
    try {
      const video = await capture();
      const s = video.mediaStreamTrack.getSettings();
      result.captured = true;
      result.width = s.width || 0; result.height = s.height || 0; result.surface = s.displaySurface || null;
      await new Promise(function (r) { setTimeout(r, 2000); });
    } catch (err) {
      result.captured = false; result.error = (err && err.name) + ': ' + text(err);
    }
    cleanup();
    send('selftest', result);
  }

  if (host) {
    host.addEventListener('message', function (e) {
      const m = e.data || {};
      if (m.type === 'start') start(m.url, m.token);
      else if (m.type === 'stop') cleanup();
      else if (m.type === 'selftest') selftest();
    });
  }
  send('ready', { livekitVersion: LK ? LK.version : null });
})();
