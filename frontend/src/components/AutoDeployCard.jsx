import { useState, useEffect } from 'react';
import api from '../lib/api';

const AutoDeployCard = ({ projectId }) => {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [canManual, setCanManual] = useState(false);

  const load = () =>
    api.get(`/projects/${projectId}/auto-deploy`)
      .then(({ data }) => setInfo(data))
      .catch(() => setError('Could not load auto-deploy settings'));

  useEffect(() => { load(); }, [projectId]);

  const set = async (enabled, manual = false) => {
    setBusy(true);
    setError('');
    try {
      await api.post(`/projects/${projectId}/auto-deploy`, { enabled, manual });
      setCanManual(false);
      await load();
    } catch (err) {
      setError(err.response?.data?.error || err.message);
      setCanManual(!!err.response?.data?.canAddManually);
    } finally {
      setBusy(false);
    }
  };

  if (!info) return null;
  const ready = info.webhookUrl && info.secretConfigured;

  return (
    <section className="bg-deck border border-gray-800 rounded-2xl p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-white font-semibold">Auto-deploy</h2>
          <p className="text-gray-400 text-sm mt-1">
            Deploy automatically when you push to <code className="text-gray-200">{info.branch}</code>.
          </p>
        </div>
        <button
          onClick={() => set(!info.enabled)}
          disabled={busy || (!info.enabled && !ready)}
          className={`px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50 ${
            info.enabled ? 'bg-moss/20 text-moss hover:bg-moss/30' : 'bg-cargo text-sea hover:brightness-110'
          }`}
        >
          {busy ? 'Working…' : info.enabled ? 'On (click to turn off)' : 'Turn on'}
        </button>
      </div>

      {!ready && (
        <p className="text-sm text-sun">
          Needs {!info.webhookUrl && <code>PUBLIC_BASE_URL</code>}
          {!info.webhookUrl && !info.secretConfigured && ' and '}
          {!info.secretConfigured && <code>GITHUB_WEBHOOK_SECRET</code>} in backend/.env, then a backend restart.
        </p>
      )}

      {error && <p className="text-sm text-coral">{error}</p>}

      {canManual && info.webhookUrl && (
        <div className="bg-sea border border-gray-800 rounded-xl p-4 text-sm text-gray-300 space-y-2">
          <p>In the repository: Settings, Webhooks, Add webhook.</p>
          <p>Payload URL: <code className="text-white break-all">{info.webhookUrl}</code></p>
          <p>Content type: <code className="text-white">application/json</code></p>
          <p>Secret: the value of <code className="text-white">GITHUB_WEBHOOK_SECRET</code> from backend/.env</p>
          <p>Events: just the push event.</p>
          <button onClick={() => set(true, true)} disabled={busy}
                  className="bg-gray-800 hover:bg-gray-700 text-gray-100 px-4 py-2 rounded-lg">
            I added it myself
          </button>
        </div>
      )}
    </section>
  );
};

export default AutoDeployCard;