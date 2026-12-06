import { ExternalLink } from 'lucide-react'
import { TARGET_CHAIN_ID } from '../contract'
import { NETWORK } from '../network'
import { requireChain } from '../onchain-facts'
import CopyButton from './CopyButton'

const FAUCET_URL = 'https://faucet.circle.com'
const ARC_DOCS_URL = 'https://docs.arc.io'
const CIRCLE_DOCS_URL = 'https://developers.circle.com'

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-sm">
      <span style={{ color: 'var(--muted)' }}>{label}</span>
      <span className="flex min-w-0 items-center gap-2">
        <span className="mono truncate text-xs" style={{ color: 'var(--ink)' }}>
          {value}
        </span>
        <CopyButton value={value} label={label.toLowerCase()} />
      </span>
    </div>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
        style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)', color: 'var(--accent)' }}
      >
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
          {title}
        </h3>
        <div className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
          {children}
        </div>
      </div>
    </li>
  )
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 font-medium"
      style={{ color: 'var(--accent)' }}
    >
      {children}
      <ExternalLink className="size-3" />
    </a>
  )
}

/** A short setup guide for people who have never used the network. */
export default function GetStarted() {
  const chain = requireChain(TARGET_CHAIN_ID)
  const rpc = chain.rpcUrls[0] ?? ''
  const isTest = !NETWORK.realMoney

  return (
    <section>
      <h2 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
        New here? Get set up in three steps
      </h2>
      <div
        className="mt-4 rounded-2xl p-5 sm:p-6"
        style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
      >
        <ol className="space-y-5">
          <Step n={1} title="Use a wallet">
            Any wallet that works with Ethereum-style networks will do. Keep your recovery phrase private and never share
            it with anyone, including this site.
          </Step>

          <Step n={2} title={`Add ${NETWORK.label} to your wallet`}>
            <p>You can enter these details yourself, or connect your wallet and press the switch button the site shows.</p>
            <div className="mt-2 divide-y rounded-xl px-4" style={{ background: 'var(--surface-strong)', borderColor: 'var(--border)' }}>
              <Row label="Network name" value={NETWORK.label} />
              <Row label="RPC URL" value={rpc} />
              <Row label="Chain ID" value={String(NETWORK.chainId)} />
              <Row label="Currency symbol" value={chain.nativeCurrency.symbol} />
            </div>
          </Step>

          <Step n={3} title={isTest ? 'Get free test USDC' : 'Get USDC on Arc'}>
            {isTest ? (
              <p>
                This is the practice network, so the money has no value. Get free test USDC from the official Circle
                faucet (choose Arc Testnet): <Ext href={FAUCET_URL}>faucet.circle.com</Ext>.
              </p>
            ) : (
              <p>
                Use real USDC on the Arc network. If your USDC is on another network, follow the official guides to move
                it: <Ext href={ARC_DOCS_URL}>Arc docs</Ext> and <Ext href={CIRCLE_DOCS_URL}>Circle developer docs</Ext>.
                Check the web address carefully and start with a small amount.
              </p>
            )}
            <p className="mt-2">
              On Arc the network fee is paid in USDC too, so keep a little extra in your wallet beyond the payment amount.
            </p>
          </Step>
        </ol>
      </div>
    </section>
  )
}
