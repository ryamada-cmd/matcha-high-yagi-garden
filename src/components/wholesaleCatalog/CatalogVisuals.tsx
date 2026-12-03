import { useEffect, useState } from 'react'
import { readCatalogPhoto } from '../../lib/wholesaleCatalog'
import { tasteAxes, tastePoint, type Language } from '../../lib/wholesaleCatalogModel'

export function CatalogPhoto({ path, name }: { path: string; name: string }) {
  const [image, setImage] = useState<{ path: string; url: string } | null>(null)
  const [failedPath, setFailedPath] = useState('')
  useEffect(() => {
    let cancelled = false
    let url: string | undefined
    void readCatalogPhoto(path).then(blob => {
      if (cancelled) return
      url = URL.createObjectURL(blob)
      setImage({ path, url })
    }).catch(() => { if (!cancelled) setFailedPath(path) })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])
  if (failedPath === path) return <p className="catalog-muted" role="status">写真を読み込めませんでした</p>
  return image?.path === path ? <img className="catalog-photo" src={image.url} alt={name} /> : null
}

export function TasteRadar({ scores, language = 'ja' }: { scores: (number | null)[]; language?: Language }) {
  const labelIndex = language === 'ja' ? 0 : 1
  if (scores.every(score => score === null)) return null
  const points = (values: number[]) => values.map((value, index) => tastePoint(index, value, 35).join(',')).join(' ')
  const label = tasteAxes.map((axis, index) => `${axis[labelIndex]} ${scores[index] ?? (language === 'ja' ? '未評価' : 'Unrated')}`).join(' / ')
  return <svg className="catalog-radar" role="img" aria-label={label} viewBox="-120 -60 240 120">
    {[1, 2, 3, 4, 5].map(score => <polygon className="catalog-radar-grid" key={score} points={points(Array<number>(6).fill(score))} />)}
    {scores.every((score): score is number => score !== null) && <polygon className="catalog-radar-value" points={points(scores)}/>}
    {tasteAxes.map((axis, index) => {
      const [x,y] = tastePoint(index, 5, 49)
      const score = scores[index]
      const [px,py] = tastePoint(index, score ?? 0, 35)
      return <g key={axis[0]}>
        {score !== null && <circle cx={px} cy={py} r="2.5" />}
        <text x={x} y={y} textAnchor={x > 2 ? 'start' : x < -2 ? 'end' : 'middle'} dominantBaseline="central">{axis[labelIndex]} {score ?? '–'}</text>
      </g>
    })}
  </svg>
}
