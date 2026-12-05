import { useState, useEffect } from 'react';
import api from '../lib/api';

const size = (bytes) => {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
};

const DiskCard = () => {
  const [usage, setUsage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = () => api.get('/system/usage').then(({ data }) => setUsage(data)).catch(() => setUsage(null));
  useEffect(() => { load(); }, []);

  const clean = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/system/cleanup');
      setMsg(`Removed ${data.removed} unused image${data.removed === 1 ? '' : 's'}, freed about ${size(data.freedBytes)}.`);
      await load();
    } catch (err) {
      setMsg(err.response?.data?.error || 'Cleanup failed');
    } finally {
      setBusy(false);
    }
  };

  if (!usage || usage.images === 0) return null;

  return (
    <div className="bg-deck border border-gray-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-gray-300">
        {usage.images} saved image{usage.images === 1 ? '' : 's'} on disk (about {size(usage.totalBytes)}).
        {usage.unused > 0 && (
          <span className="text-sun"> {usage.unused} no longer belong to any version.</span>
        )}
        {msg && <span className="text-moss"> {msg}</span>}
      </p>
      {usage.unused > 0 && (
        <button onClick={clean} disabled={busy}
                className="text-sm bg-gray-800 hover:bg-gray-700 text-gray-100 px-4 py-2 rounded-lg disabled:opacity-50">
          {busy ? 'Cleaning…' : 'Clean up unused images'}
        </button>
      )}
    </div>
  );
};

export default DiskCard;