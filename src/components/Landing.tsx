import { useState } from 'react'
import { ConnectKitButton } from 'connectkit'
import {
  ArrowRight,
  ChevronDown,
  ExternalLink,
  FileSearch,
  FlaskConical,
  Lock,
  RefreshCw,
  Send,
  ShieldAlert,
  Wallet,
  CheckCircle2,
  KeyRound,
} from 'lucide-react'
import { PAYFLOW_ESCROW } from '../contract'
import { NETWORK } from '../network'
import { V2_ENABLED } from '../contractV2'
import { explorerAddress } from '../utils'
import { REPO_URL } from '../links'
import CopyButton from './CopyButton'
import ProtocolStats from './ProtocolStats'
import GetStarted from './GetStarted'

const STEPS = [
  {
    icon: Send,
    title: 'Create',
    text: 'The payer sets the recipient, the amount, a short description and a deadline.',
  },
  {
    icon: Lock,
    title: 'Deposit',
    text: 'The payer approves and deposits USDC. It stays locked in the contract.',
  },
  {
    icon: CheckCircle2,
    title: 'Release',
    text: 'When the work is done, the payer releases the funds to the recipient.',
  },
  {
    icon: Wallet,
    title: 'Claim',
    text: 'The recipient claims the USDC straight from the contract to their wallet.',
  },
]

const FACTS = [
  {
    icon: KeyRound,
    title: 'No owner, no admin key',
    text: 'The contract cannot be upgraded or paused. Nobody, including the author, can move funds outside its rules.',
  },
  {
    icon: FileSearch,
    title: 'Everything is checkable',
    text: 'Every status comes from the Arc blockchain, and the source code is public.',
  },
  {
    icon: FlaskConical,
    title: 'Tested',
    text: '87 automated tests: unit, fuzz, reentrancy and invariant tests.',
  },
  {
    icon: ShieldAlert,
    title: 'Not independently audited',
    text: 'No third party has reviewed the contract yet. Use small amounts.',
    warn: true,
  },
]

const FAQ = [
  {
    q: 'Who controls the release?',
    a: V2_ENABLED
      ? 'Only the payer can release a funded payment, and only the recipient can claim it afterwards. You can also name an arbiter. If you disagree while the payment is funded, the arbiter decides how to split the money.'
      : 'Only the payer can release a funded payment, and only the recipient can claim it afterwards. PayFlow has no arbiter, so it fits payments between people who already trust each other to some degree.',
  },
  {
    q: 'What if the work is never delivered?',
    a: 'The payer simply does not release. After the deadline passes, the payer can take a refund as long as the funds were not released.',
  },
  {
    q: 'What if the recipient cannot claim?',
    a: 'If funds were released but never claimed, for example because the address cannot receive USDC, the payer can reclaim them 30 days after the release.',
  },
  {
    q: 'Does PayFlow charge a fee?',
    a: 'No. The contract takes no fee. You only pay the network fee, which on Arc is paid in USDC, so you need a little USDC in your wallet besides the payment amount.',
  },
  {
    q: 'Which wallet and network do I need?',
    a: `A wallet connected to ${NETWORK.label} (chain ID ${NETWORK.chainId}) holding ${NETWORK.realMoney ? 'USDC' : 'test USDC'}. The app asks you to switch if you are on another network.`,
  },
  {
    q: 'Can the deadline be very short?',
    a: 'It must be at least 5 minutes away. The contract rejects deposits after the deadline, and after it the payer can refund, so give the recipient a realistic window.',
  },
]

function FaqItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ borderColor: 'var(--border)' }} className="border-b last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-white/[0.03]"
      >
        <span className="text-sm font-medium" style={{ color: 'var(--ink)' }}>
          {q}
        </span>
        <ChevronDown
          className="size-4 shrink-0 transition-transform"
          style={{ color: 'var(--subtle)', transform: open ? 'rotate(180deg)' : undefined }}
        />
      </button>
      {open && (
        <p className="px-5 pb-4 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
          {a}
        </p>
      )}
    </div>
  )
}

export default function Landing() {
  const contractUrl = explorerAddress(PAYFLOW_ESCROW.address)

  return (
    <div className="space-y-14">
      {/* Hero */}
      <section
        className="relative overflow-hidden rounded-3xl px-6 py-12 text-center sm:px-12 sm:py-16"
        style={{
          background: 'linear-gradient(135deg, rgba(139,124,248,0.15) 0%, rgba(172,198,233,0.08) 100%)',
          border: '1px solid var(--border-strong)',
        }}
      >
        <div
          className="absolute right-0 top-0 h-full w-1/2 opacity-5"
          style={{ background: 'radial-gradient(ellipse at top right, var(--violet) 0%, transparent 70%)' }}
        />
        <div className="relative mx-auto max-w-2xl">
          <span
            className="inline-block rounded-full px-3 py-1 text-xs font-medium"
            style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)', color: 'var(--muted)' }}
          >
            {NETWORK.realMoney ? 'Live on Arc Mainnet, paid in USDC' : 'Arc Testnet: practice with test USDC'}
          </span>
          <h1
            className="display mt-5 text-balance text-4xl font-bold leading-tight sm:text-5xl"
            style={{ color: 'var(--ink)' }}
          >
            Pay and get paid with confidence
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-pretty text-base" style={{ color: 'var(--muted)' }}>
            PayFlow holds USDC in a smart contract until the work is done. The payer releases it, the
            recipient claims it, and if the deadline passes the payer can take it back.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <ConnectKitButton.Custom>
              {({ show }) => (
                <button
                  onClick={show}
                  className="flex items-center gap-2 rounded-2xl px-6 py-3 text-sm font-semibold transition-all hover:scale-[1.02] active:scale-[0.98]"
                  style={{ background: 'var(--accent)', color: '#0a1628' }}
                >
                  Connect wallet to start
                  <ArrowRight className="size-4" />
                </button>
              )}
            </ConnectKitButton.Custom>
            <a
              href={contractUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-semibold transition-colors hover:bg-white/10"
              style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)', color: 'var(--ink-2)' }}
            >
              View the contract
              <ExternalLink className="size-4" />
            </a>
            <a
              href="#/docs"
              className="flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-semibold transition-colors hover:bg-white/10"
              style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)', color: 'var(--ink-2)' }}
            >
              Read the docs
            </a>
          </div>
        </div>
      </section>

      {/* Live numbers */}
      <section>
        <h2 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
          Live from the contract
        </h2>
        <div className="mt-5">
          <ProtocolStats />
        </div>
      </section>

      {/* How it works */}
      <section>
        <h2 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
          How it works
        </h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
          Four steps, all enforced by the contract.
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <div
              key={title}
              className="rounded-2xl p-5"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <div className="mb-4 flex items-center gap-3">
                <div
                  className="flex size-9 items-center justify-center rounded-xl"
                  style={{ background: 'var(--violet-subtle)' }}
                >
                  <Icon className="size-4" style={{ color: 'var(--violet)' }} />
                </div>
                <span className="mono text-xs" style={{ color: 'var(--subtle)' }}>
                  Step {i + 1}
                </span>
              </div>
              <h3 className="display text-lg font-semibold" style={{ color: 'var(--ink)' }}>
                {title}
              </h3>
              <p className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                {text}
              </p>
            </div>
          ))}
        </div>
        <div
          className="mt-3 flex items-start gap-3 rounded-2xl p-4 text-sm"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--muted)' }}
        >
          <RefreshCw className="mt-0.5 size-4 shrink-0" style={{ color: 'var(--accent)' }} />
          <span>
            Safety nets: if the deadline passes without a release, the payer can refund. If funds were released
            but never claimed, the payer can reclaim them after 30 days.
          </span>
        </div>
      </section>

      {/* Trust */}
      <section>
        <h2 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
          Built to be checked
        </h2>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {FACTS.map(({ icon: Icon, title, text, warn }) => (
            <div
              key={title}
              className="flex gap-3 rounded-2xl p-5"
              style={{
                background: warn ? 'rgba(245,158,11,0.07)' : 'var(--surface)',
                border: `1px solid ${warn ? 'rgba(245,158,11,0.25)' : 'var(--border)'}`,
              }}
            >
              <Icon className="mt-0.5 size-5 shrink-0" style={{ color: warn ? '#f59e0b' : 'var(--accent)' }} />
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--ink)' }}>
                  {title}
                </h3>
                <p className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--muted)' }}>
                  {text}
                </p>
              </div>
            </div>
          ))}
        </div>
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        >
          <div className="min-w-0">
            <div className="text-xs" style={{ color: 'var(--subtle)' }}>
              Contract on {NETWORK.label}
            </div>
            <div className="mono mt-0.5 break-all text-xs" style={{ color: 'var(--ink-2)' }}>
              {PAYFLOW_ESCROW.address}
            </div>
          </div>
          <div className="flex items-center gap-1">
            <CopyButton value={PAYFLOW_ESCROW.address} label="contract address" />
            <a
              href={contractUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs hover:bg-white/10"
              style={{ color: 'var(--accent)' }}
            >
              Explorer <ExternalLink className="size-3" />
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs hover:bg-white/10"
              style={{ color: 'var(--accent)' }}
            >
              Source code <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
      </section>

      <GetStarted />

      {/* FAQ */}
      <section>
        <h2 className="display text-2xl font-bold" style={{ color: 'var(--ink)' }}>
          Questions
        </h2>
        <div
          className="mt-5 overflow-hidden rounded-2xl"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        >
          {FAQ.map((item) => (
            <FaqItem key={item.q} q={item.q} a={item.a} />
          ))}
        </div>
      </section>
    </div>
  )
}
