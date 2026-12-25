'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';

type GroupItem = { dish_id: string; name: string; price: number; quantity: number; added_by: string };
type MenuDish = { dish_id: string; name: string; price: number; rating?: number };
type GroupState = {
  code: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  is_open: boolean;
  items: GroupItem[];
  total: number;
  closed: boolean;
  expires_at: string;
  menu: MenuDish[];
};

const money = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);

export default function GroupOrderPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const [group, setGroup] = useState<GroupState | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await fetch('/api/group/' + encodeURIComponent(code), { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || 'Group order not found.');
      return;
    }
    setGroup(data);
    setError('');
  }

  useEffect(() => {
    void refresh();
  }, [code]);

  async function addDish(dishId: string) {
    if (!name.trim()) {
      setError('Enter your name before adding a dish.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/group/' + encodeURIComponent(code), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dish_id: dishId, quantity: 1, added_by: name.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not add that dish.');
        return;
      }
      setGroup(data);
      setNotice('Added to group order!');
    } finally {
      setBusy(false);
    }
  }

  async function importToHostCart() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/group/' + encodeURIComponent(code), { method: 'PUT' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not import group order.');
        return;
      }
      setNotice('Imported into your cart! Return to Genie to review and place the order.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 720, margin: '2rem auto', padding: '0 1rem', fontFamily: 'system-ui, sans-serif' }}>
      <p><Link href="/">&larr; Back to Genie</Link></p>
      <h1>Group Order <small style={{ fontWeight: 400, opacity: 0.7 }}>#{code}</small></h1>
      {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}
      {notice && <p style={{ color: '#067647' }}>{notice}</p>}
      {!group ? (
        <p>{error ? '' : 'Loading group order...'}</p>
      ) : (
        <>
          <p>
            {group.restaurant_name ? <>Restaurant: <strong>{group.restaurant_name}</strong></> : 'Open for the first dish'}
            {' · '}{group.closed ? 'Closed' : 'Open'}
          </p>
          <section style={{ margin: '1rem 0', padding: '1rem', border: '1px solid #ddd', borderRadius: 12 }}>
            <h2>Current items ({money(group.total)})</h2>
            {group.items.length === 0 ? (
              <p>No items added yet.</p>
            ) : (
              <ul>
                {group.items.map((item) => (
                  <li key={item.dish_id + ':' + item.added_by}>
                    <strong>{item.name}</strong> &times; {item.quantity} — {money(item.price * item.quantity)}{' '}
                    <small>(added by {item.added_by})</small>
                  </li>
                ))}
              </ul>
            )}
            {!group.closed && group.items.length > 0 && (
              <button disabled={busy} onClick={importToHostCart}>
                Host: Import into my cart
              </button>
            )}
          </section>
          {!group.closed && group.menu.length > 0 && (
            <section style={{ margin: '1rem 0' }}>
              <label style={{ display: 'block', marginBottom: '0.75rem' }}>
                Your name:{' '}
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Asha"
                  maxLength={40}
                />
              </label>
              <h2>Safe dishes</h2>
              <ul style={{ listStyle: 'none', padding: 0 }}>
                {group.menu.map((d) => (
                  <li
                    key={d.dish_id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.5rem 0',
                      borderBottom: '1px solid #eee',
                    }}
                  >
                    <span>
                      <strong>{d.name}</strong> · {money(d.price)}
                      {d.rating !== undefined ? ` · ★ ${d.rating.toFixed(1)}` : ''}
                    </span>
                    <button disabled={busy} onClick={() => addDish(d.dish_id)}>
                      + Add
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}
