import Link from 'next/link';
import { BRAND } from '@dineflow/shared';

const steps = [
  ['Scan', 'Each table has its own QR code. Guests open your branded menu without installing anything.'],
  ['Order', 'Orders land on the kitchen board instantly. Guests watch them move from preparing to ready.'],
  ['Serve', 'Waiters get a table-by-table alert the moment food is ready, plus calls for help and cash.'],
  ['Pay and return', 'Guests see the bill, pay by JazzCash, Easypaisa, Raast or cash, and get a coupon for next time.'],
];

export default function Home() {
  return (
    <main className="mx-auto max-w-6xl px-6 py-10">
      <header className="flex items-center justify-between">
        <span className="font-display text-2xl font-bold text-brand">{BRAND.name}</span>
        <Link href="/login" className="rounded-lg bg-brand px-4 py-2 font-semibold text-white">Sign in</Link>
      </header>

      <section className="grid items-center gap-10 py-16 lg:grid-cols-2">
        <div>
          <h1 className="text-5xl font-bold leading-[1.02] sm:text-6xl">Less waiting at every table.</h1>
          <p className="mt-6 max-w-lg text-lg text-muted">
            {BRAND.name} connects your guests, kitchen, waiters and accounts on one live system. Built for restaurants in Pakistan,
            priced in rupees.
          </p>
          <div className="mt-8 flex gap-3">
            <Link href="/login" className="rounded-lg bg-brand px-5 py-3 font-semibold text-white">Open your restaurant</Link>
          </div>
        </div>
        <div className="chit mx-auto w-full max-w-sm rotate-1 p-6 font-display" aria-hidden>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-bold">T4</span>
            <span className="text-sm text-muted">#128, 3 min</span>
          </div>
          <ul className="mt-4 space-y-2 text-lg">
            <li className="flex justify-between"><span>2 × Chicken Tikka</span><span className="text-muted">+ raita</span></li>
            <li>1 × Chicken Karahi, full</li>
            <li>3 × Mint Margarita</li>
          </ul>
          <p className="mt-4 rounded-md bg-accent/25 px-3 py-2 text-sm font-sans">Extra spicy, no onions</p>
        </div>
      </section>

      <section className="grid gap-6 border-t border-line pt-10 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map(([title, body], i) => (
          <div key={title}>
            <p className="font-display text-sm font-bold text-brand">Step {i + 1}</p>
            <h2 className="mt-1 text-xl font-bold">{title}</h2>
            <p className="mt-2 text-muted">{body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
