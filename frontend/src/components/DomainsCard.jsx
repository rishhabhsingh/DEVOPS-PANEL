import { useState, useEffect } from 'react';
import api from '../lib/api';
import { inputCls } from './BuildSettings';

const STATUS = {
  local: ['text-moss', 'Works on this machine'],
  ok: ['text-moss', 'DNS is set up'],
  found: ['text-tide', 'Has a DNS record'],
  pending: ['text-sun', 'Waiting for DNS'],
  mismatch: ['text-coral', 'Points somewhere else']
};

const domainUrl = (host) => (host.endsWith('.localhost') ? `http://${host}:8080` : `https://${host}`);

const DomainsCard = ({ projectId }) => {
  const [domains, setDomains] = useState([]);
  const [target, setTarget] = useState(null);
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () =>
    api.get(`/projects/${projectId}/domains`)
      .then(({ data }) => { setDomains(data.domains); setTarget(data.target); })
      .catch(() => setError('Could not load domains'));

  useEffect(() => { load(); }, [projectId]);

  const add = async () => {
    if (!host.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/projects/${projectId}/domains`, { host });
      setHost('');
      await load();
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (h) => {
    if (!confirm(`Remove ${h}?`)) return;
    try {
      await api.delete(`/projects/${projectId}/domains/${encodeURIComponent(h)}`);
      await load();
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    }
  };

  return (
    <section className="bg-deck border border-gray-800 rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="text-white font-semibold">Custom domains</h2>
        <p className="text-gray-400 text-sm mt-1">
          Point a domain's DNS at this platform{target ? <> (CNAME to <code className="text-gray-200">{target}</code>)</> : ''}, then add it here.
          For a local test, add something like <code className="text-gray-200">shop.localhost</code> and open it on port 8080.
        </p>
      </div>

      <div className="flex gap-2">
        <input
          className={`${inputCls} font-mono`}
          placeholder="app.example.com"
          value={host}
          onChange={e => setHost(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
        />
        <button onClick={add} disabled={busy}
                className="bg-cargo text-sea font-semibold px-5 py-2 rounded-lg hover:brightness-110 text-sm disabled:opacity-50">
          Add
        </button>
      </div>

      {error && <p className="text-sm text-coral">{error}</p>}

      {domains.length === 0 ? (
        <p className="text-gray-500 text-sm">No custom domains yet.</p>
      ) : (
        <div className="space-y-2">
          {domains.map(d => {
            const [color, label] = STATUS[d.status] || STATUS.found;
            return (
              <div key={d.host} className="bg-sea border border-gray-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <a href={domainUrl(d.host)} target="_blank" rel="noreferrer"
                     className="text-white font-mono text-sm hover:underline break-all">{d.host} ↗</a>
                  <p className={`text-xs mt-1 ${color}`}>{label}. <span className="text-gray-500">{d.detail}</span></p>
                </div>
                <div className="flex gap-1">
                  <button onClick={load} className="text-sm px-3 py-1.5 rounded-lg text-gray-300 hover:text-white hover:bg-gray-800">
                    Re-check
                  </button>
                  <button onClick={() => remove(d.host)} className="text-sm px-3 py-1.5 rounded-lg text-coral hover:bg-coral/15">
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default DomainsCard;