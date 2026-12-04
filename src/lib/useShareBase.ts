import { useEffect, useState } from 'react'
import { getShareBase } from './share'

/** Resolves the public address of the app once, so links built from it open the live site. */
export function useShareBase(): string | undefined {
  const [base, setBase] = useState<string>()
  useEffect(() => {
    let cancelled = false
    void getShareBase().then((resolved) => {
      if (!cancelled) setBase(resolved)
    })
    return () => {
      cancelled = true
    }
  }, [])
  return base
}
