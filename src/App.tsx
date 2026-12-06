import { useEffect, useState } from 'react'
import Layout from './components/Layout'
import Dashboard from './components/Dashboard'
import CreatePayment from './components/CreatePayment'
import PaymentDetail from './components/PaymentDetail'
import PaymentDetailV2 from './components/PaymentDetailV2'
import MyPayments from './components/MyPayments'
import RequestLink from './components/RequestLink'
import Landing from './components/Landing'
import Docs from './components/Docs'
import ProfilePage from './components/ProfilePage'
import { useAccount } from 'wagmi'
import { parsePaymentRequest, type PaymentRequest } from './paymentRequest'
import { hashFromView, viewFromHash, type View } from './router'
import { networkQuery } from './network'

export default function App() {
  // Visitors without a connected wallet see the explainer instead of an empty dashboard.
  // 'connecting' and 'reconnecting' are excluded so a returning user does not see a flash of it.
  const { status } = useAccount()

  // A shared request link (?to=&amount=&note=) opens the create form prefilled.
  const [request, setRequest] = useState<PaymentRequest | undefined>(() =>
    parsePaymentRequest(window.location.search),
  )
  // Pages have shareable hash addresses (#/docs, #/payment/2), so a link opens the right page.
  const [view, setView] = useState<View>(() =>
    request ? { page: 'create' } : viewFromHash(window.location.hash),
  )

  // Drop the query from the address bar once it has been read.
  useEffect(() => {
    if (request) window.history.replaceState(null, '', `${window.location.pathname}${networkQuery()}#/create`)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the browser's back/forward buttons and links such as <a href="#/docs">.
  useEffect(() => {
    const onHashChange = () => {
      const next = viewFromHash(window.location.hash)
      if (next.page !== 'create') setRequest(undefined)
      setView(next)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  function go(next: View) {
    // The prefill only applies to the first visit to the create form.
    if (next.page !== 'create') setRequest(undefined)
    setView(next)
    const hash = hashFromView(next)
    if (window.location.hash !== hash) window.history.pushState(null, '', hash)
  }

  function goToDetail(id: bigint, version: 1 | 2 = 1) {
    if (id > 0n) {
      go({ page: 'detail', paymentId: id, version })
    } else {
      go({ page: 'my-payments' })
    }
  }

  function getTitle(): string | undefined {
    switch (view.page) {
      case 'create': return 'New Payment'
      case 'request': return 'Request Payment'
      case 'detail': return `Payment #${Number(view.paymentId)}`
      case 'my-payments': return 'My Payments'
      case 'docs': return 'Docs'
      case 'profile': return 'Public profile'
      default: return undefined
    }
  }

  function getOnBack(): (() => void) | undefined {
    if (view.page === 'dashboard') return undefined
    return () => go({ page: 'dashboard' })
  }

  return (
    <Layout title={getTitle()} onBack={getOnBack()}>
      {view.page === 'dashboard' && status === 'disconnected' && <Landing />}

      {view.page === 'dashboard' && status !== 'disconnected' && (
        <Dashboard
          onCreatePayment={() => go({ page: 'create' })}
          onRequestPayment={() => go({ page: 'request' })}
          onViewPayment={(id, version) => go({ page: 'detail', paymentId: id, version })}
          onMyPayments={() => go({ page: 'my-payments' })}
        />
      )}

      {view.page === 'create' && (
        <CreatePayment prefill={request} onSuccess={(id, version) => goToDetail(id, version)} />
      )}

      {view.page === 'request' && <RequestLink />}

      {view.page === 'docs' && <Docs />}

      {view.page === 'profile' && (
        <ProfilePage address={view.address} onBack={() => go({ page: 'dashboard' })} />
      )}

      {view.page === 'detail' &&
        (view.version === 2 ? (
          <PaymentDetailV2 paymentId={view.paymentId} onBack={() => go({ page: 'dashboard' })} />
        ) : (
          <PaymentDetail paymentId={view.paymentId} onBack={() => go({ page: 'dashboard' })} />
        ))}

      {view.page === 'my-payments' && (
        <MyPayments
          onViewPayment={(id, version) => go({ page: 'detail', paymentId: id, version })}
        />
      )}
    </Layout>
  )
}
