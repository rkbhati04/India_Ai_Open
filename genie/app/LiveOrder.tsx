import { useEffect, useState } from 'react';
import { Clock3 } from 'lucide-react';

const labels: Record<string, string> = {
  PLACED: 'Waiting for the restaurant to accept',
  ACCEPTED: 'The restaurant accepted your order',
  PREPARING: 'Your food is being prepared',
  OUT_FOR_DELIVERY: 'Your order is on its way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function LiveOrder({ id }: { id: string }) {
  const [message, setMessage] = useState('Checking your order...');
  useEffect(() => {
    const stream = new EventSource('/api/tracking?order=' + encodeURIComponent(id));
    stream.onmessage = e => {
      const { status } = JSON.parse(e.data);
      setMessage(labels[status] ?? 'Check My orders for updates');
      if (status === 'DELIVERED' || status === 'CANCELLED') stream.close();
    };
    stream.onerror = () => setMessage(stream.readyState === EventSource.CLOSED
      ? 'Open My orders for the latest status' : 'Reconnecting to order updates...');
    return () => stream.close();
  }, [id]);
  return <p className="speaker" role="status"><Clock3 size={17} />{message}</p>;
}
