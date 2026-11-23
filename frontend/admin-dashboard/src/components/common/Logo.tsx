import pinIcon from '@/assets/trackora-pin.png'

interface LogoProps {
  size?: number
  className?: string
}

export function Logo({ size = 36, className }: LogoProps) {
  return (
    <img
      src={pinIcon}
      alt="TRACKORA logo"
      width={size}
      height={size}
      className={`shrink-0 object-contain ${className ?? ''}`}
      style={{ width: size, height: size }}
    />
  )
}

