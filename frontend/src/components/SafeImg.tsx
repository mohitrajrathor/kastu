import { useState, type ImgHTMLAttributes, type ReactNode } from 'react'

/** Remember sources that already failed so we don't re-request them on every render. */
const failedSources = new Set<string>()

interface SafeImgProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> {
  src: string
  /** Rendered instead of the <img> when the file is missing or fails to decode. */
  fallback: ReactNode
}

export function SafeImg({ src, fallback, alt = '', ...rest }: SafeImgProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (failedSrc === src || failedSources.has(src)) return <>{fallback}</>
  return (
    <img
      {...rest}
      src={src}
      alt={alt}
      onError={() => {
        failedSources.add(src)
        setFailedSrc(src)
      }}
    />
  )
}
