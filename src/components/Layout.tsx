import { ConnectKitButton } from 'connectkit'
import { useAccount, useSwitchChain } from 'wagmi'
import { toast } from 'sonner'
import { ArrowLeft } from 'lucide-react'
import PayFlowLogo from './PayFlowLogo'
import { explorerAddress, formatAddress } from '../utils'
import { PAYFLOW_ESCROW, TARGET_CHAIN_ID } from '../contract'
import { NETWORK } from '../network'
import NetworkSwitch from './NetworkSwitch'
import { ARC_DOCS_URL, REPO_URL } from '../links'
import { TokenUSDC } from '@web3icons/react'

interface LayoutProps {
  children: React.ReactNode
  title?: string
  onBack?: () => void
}

export default function Layout({ children, title, onBack }: LayoutProps) {
  const { address, chainId, isConnected } = useAccount()
  const wrongChain = isConnected && chainId !== TARGET_CHAIN_ID
  const { switchChain, isPending: switching } = useSwitchChain()

  /** Ask the wallet to move to the network this page uses. The wallet adds the network first if it does not know it. */
  function switchWallet() {
    switchChain(
      { chainId: TARGET_CHAIN_ID },
      {
        onError: (error) => {
          const text = error.message.toLowerCase().includes('rejected')
            ? 'You cancelled the network switch.'
            : `Could not switch the network. Open your wallet and choose ${NETWORK.label} yourself.`
          toast.error(text)
        },
      },
    )
  }

  return (
    <div className="min-h-dvh flex flex-col">
      <a href="#main-content" className="skip-link no-print">
        Skip to content
      </a>

      {/* Noise grain overlay */}
      <div className="bg-noise" aria-hidden="true" />

      {/* Nav */}
      <header
        className="sticky top-0 z-40 border-b px-4 py-3"
        style={{
          background: 'rgba(7,17,31,0.82)',
          backdropFilter: 'blur(24px) saturate(200%)',
          WebkitBackdropFilter: 'blur(24px) saturate(200%)',
          borderColor: 'var(--border)',
          position: 'relative',
        }}
      >
        <div className="nav-glow" aria-hidden="true" />
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {onBack && (
              <button
                onClick={onBack}
                className="flex size-8 items-center justify-center rounded-xl transition-colors hover:bg-white/8"
                style={{ color: 'var(--muted)' }}
              >
                <ArrowLeft className="size-4" />
              </button>
            )}
            <div className="flex items-center gap-2">
              <PayFlowLogo size={28} />
              <span className="display text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                PayFlow
              </span>
              {title && (
                <>
                  <span style={{ color: 'var(--subtle)' }}>/</span>
                  <span className="text-sm" style={{ color: 'var(--muted)' }}>
                    {title}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <NetworkSwitch />
            {wrongChain && (
              <button
                onClick={switchWallet}
                disabled={switching}
                className="rounded-full px-3 py-1 text-xs font-medium disabled:opacity-60"
                style={{ background: 'rgba(232,105,122,0.15)', color: 'var(--danger)' }}
                title={`Switch your wallet to ${NETWORK.label}`}
              >
                Wrong network
              </button>
            )}
            {isConnected && address && (
              <div
                className="hidden items-center gap-1.5 rounded-xl px-3 py-1.5 sm:flex"
                style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}
              >
                <TokenUSDC variant="branded" size={14} />
                <span className="mono text-xs" style={{ color: 'var(--ink-2)' }}>
                  {formatAddress(address)}
                </span>
              </div>
            )}
            <ConnectKitButton.Custom>
              {({ isConnected, show }) => (
                <button
                  onClick={show}
                  className="rounded-xl px-4 py-2 text-xs font-semibold transition-all hover:scale-[1.02] active:scale-[0.98]"
                  style={
                    isConnected
                      ? {
                          background: 'var(--surface-strong)',
                          border: '1px solid var(--border)',
                          color: 'var(--ink-2)',
                        }
                      : {
                          background: 'var(--accent)',
                          color: '#0a1628',
                        }
                  }
                >
                  {isConnected ? 'Connected' : 'Connect Wallet'}
                </button>
              )}
            </ConnectKitButton.Custom>
          </div>
        </div>
      </header>

      {/* Wrong chain banner */}
      {wrongChain && (
        <div
          className="border-b px-4 py-2 text-center text-xs font-medium"
          style={{
            background: 'rgba(232,105,122,0.1)',
            borderColor: 'rgba(232,105,122,0.2)',
            color: 'var(--danger)',
          }}
        >
          <span>Your wallet is on a different network. PayFlow is showing {NETWORK.label}.</span>
          <button
            onClick={switchWallet}
            disabled={switching}
            className="ml-3 rounded-lg px-3 py-1 text-xs font-semibold disabled:opacity-60"
            style={{ background: 'var(--danger)', color: '#fff' }}
          >
            {switching ? 'Check your wallet...' : `Switch wallet to ${NETWORK.label}`}
          </button>
        </div>
      )}

      {NETWORK.realMoney ? (
        <div
          className="no-print px-4 py-2 text-center text-xs"
          style={{
            background: 'rgba(245,158,11,0.09)',
            borderBottom: '1px solid rgba(245,158,11,0.2)',
            color: 'var(--muted)',
          }}
        >
          Arc Mainnet: real USDC. This contract has not had an independent security audit, so use small
          amounts.
        </div>
      ) : (
        <div
          className="no-print px-4 py-2 text-center text-xs"
          style={{
            background: 'rgba(139,124,248,0.1)',
            borderBottom: '1px solid rgba(139,124,248,0.25)',
            color: 'var(--muted)',
          }}
        >
          Arc Testnet: practice mode with test USDC that has no real value. Get test USDC at{' '}
          <a
            href="https://faucet.circle.com"
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
            style={{ color: 'var(--accent)' }}
          >
            faucet.circle.com
          </a>
          .
        </div>
      )}

      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 outline-none">
        {children}
      </main>

      <footer
        className="no-print border-t px-4 pb-20 pt-6 text-xs"
        style={{ borderColor: 'var(--border)', color: 'var(--subtle)' }}
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <span>PayFlow on {NETWORK.label}. Not independently audited.</span>
          <nav className="flex flex-wrap items-center gap-x-5 gap-y-1" aria-label="Project links">
            <a href="#/docs" className="hover:underline">
              Docs
            </a>
            <a
              href={explorerAddress(PAYFLOW_ESCROW.address)}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              Contract
            </a>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:underline">
              Source code
            </a>
            <a href={ARC_DOCS_URL} target="_blank" rel="noopener noreferrer" className="hover:underline">
              Arc docs
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
