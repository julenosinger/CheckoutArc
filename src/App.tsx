import AdminPage from '@/pages/AdminPage'
import CheckoutPage from '@/pages/CheckoutPage'

/** Path routing without a router dependency: the checkout lives at / and /checkout, plus /admin. */
export default function App() {
  const path = window.location.pathname.replace(/\/+$/, '')
  if (path === '/admin') return <AdminPage />
  return <CheckoutPage />
}
