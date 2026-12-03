export function createVirtualCameraStream(userName: string): MediaStream {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 480
  const ctx = canvas.getContext('2d')
  if (!ctx) return new MediaStream()

  let frame = 0
  let animId = 0

  function render() {
    frame++
    if (!ctx) return

    const bgGrad = ctx.createLinearGradient(0, 0, 640, 480)
    bgGrad.addColorStop(0, '#1e2430')
    bgGrad.addColorStop(0.5, '#283142')
    bgGrad.addColorStop(1, '#1a202c')
    ctx.fillStyle = bgGrad
    ctx.fillRect(0, 0, 640, 480)

    const lightGlow = ctx.createRadialGradient(480, 80, 20, 480, 80, 260)
    lightGlow.addColorStop(0, 'rgba(251, 191, 36, 0.18)')
    lightGlow.addColorStop(1, 'rgba(251, 191, 36, 0)')
    ctx.fillStyle = lightGlow
    ctx.beginPath()
    ctx.arc(480, 80, 260, 0, Math.PI * 2)
    ctx.fill()

    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.08)'
      ctx.fillRect(40 + i * 75, 0, 45, 480)
    }

    const bob = Math.sin(frame * 0.04) * 3
    const sway = Math.cos(frame * 0.03) * 1.5

    ctx.fillStyle = '#1e293b'
    ctx.beginPath()
    ctx.ellipse(320 + sway, 470 + bob, 200, 100, 0, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#e2e8f0'
    ctx.beginPath()
    ctx.moveTo(275 + sway, 360 + bob)
    ctx.lineTo(320 + sway, 440 + bob)
    ctx.lineTo(365 + sway, 360 + bob)
    ctx.closePath()
    ctx.fill()

    const neckGrad = ctx.createLinearGradient(290 + sway, 280, 350 + sway, 380)
    neckGrad.addColorStop(0, '#c78358')
    neckGrad.addColorStop(1, '#9e5e36')
    ctx.fillStyle = neckGrad
    ctx.fillRect(296 + sway, 275 + bob, 48, 95)

    const faceGrad = ctx.createRadialGradient(310 + sway, 190 + bob, 25, 320 + sway, 210 + bob, 110)
    faceGrad.addColorStop(0, '#d99468')
    faceGrad.addColorStop(0.7, '#c68156')
    faceGrad.addColorStop(1, '#a6643c')
    ctx.fillStyle = faceGrad
    ctx.beginPath()
    ctx.ellipse(320 + sway, 205 + bob, 78, 98, 0, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#241a15'
    ctx.beginPath()
    ctx.ellipse(320 + sway, 160 + bob, 86, 68, 0, Math.PI * 0.95, Math.PI * 2.05, false)
    ctx.fill()

    const isBlinking = frame % 150 > 144
    if (isBlinking) {
      ctx.strokeStyle = '#3a2318'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(274 + sway, 198 + bob)
      ctx.quadraticCurveTo(288 + sway, 202 + bob, 302 + sway, 198 + bob)
      ctx.moveTo(338 + sway, 198 + bob)
      ctx.quadraticCurveTo(352 + sway, 202 + bob, 366 + sway, 198 + bob)
      ctx.stroke()
    } else {
      ctx.fillStyle = '#f8fafc'
      ctx.beginPath()
      ctx.ellipse(288 + sway, 198 + bob, 14, 9, 0, 0, Math.PI * 2)
      ctx.ellipse(352 + sway, 198 + bob, 14, 9, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#452a1a'
      ctx.beginPath()
      ctx.arc(288 + sway, 198 + bob, 6.5, 0, Math.PI * 2)
      ctx.arc(352 + sway, 198 + bob, 6.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#0f0a07'
      ctx.beginPath()
      ctx.arc(288 + sway, 198 + bob, 3.5, 0, Math.PI * 2)
      ctx.arc(352 + sway, 198 + bob, 3.5, 0, Math.PI * 2)
      ctx.fill()
    }

    const mouthSpeech = Math.abs(Math.sin(frame * 0.1)) * 3
    ctx.fillStyle = '#b4534a'
    ctx.beginPath()
    ctx.ellipse(320 + sway, 256 + bob, 16, 5 + mouthSpeech, 0, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)'
    ctx.fillRect(16, 432, 170, 32)
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 12px sans-serif'
    ctx.fillText(userName || 'Teammate', 28, 452)

    animId = requestAnimationFrame(render)
  }

  render()
  const intervalId = window.setInterval(render, 33)
  const capCanvas = canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }
  const stream = capCanvas.captureStream ? capCanvas.captureStream(30) : new MediaStream()

  const track = stream.getVideoTracks()[0]
  if (track) {
    const origStop = track.stop.bind(track)
    track.stop = () => {
      cancelAnimationFrame(animId)
      window.clearInterval(intervalId)
      origStop()
    }
  }
  return stream
}
