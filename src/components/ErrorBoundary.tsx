import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  failed: boolean
}

/** Catches a crash while rendering so the visitor sees a message instead of a blank page. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('PayFlow render error', error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <div
          className="max-w-md space-y-3 rounded-2xl p-6 text-center"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        >
          <h1 className="display text-xl font-bold" style={{ color: 'var(--ink)' }}>
            Something went wrong
          </h1>
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            The page hit an unexpected error. Your funds are not affected: nothing is sent unless you confirm
            in your wallet. Reload to try again.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-xl px-5 py-2.5 text-sm font-semibold"
            style={{ background: 'var(--accent)', color: '#0a1628' }}
          >
            Reload
          </button>
        </div>
      </div>
    )
  }
}
