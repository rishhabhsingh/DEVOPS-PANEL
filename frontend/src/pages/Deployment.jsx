import { useState, useEffect, useRef } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import { io } from 'socket.io-client';
import ReactMarkdown from 'react-markdown';
import api from '../lib/api';
import Navbar from '../components/Navbar';
import StatusBadge from '../components/StatusBadge';

const API_URL = 'http://localhost:4000';

const getLogColor = (message) => {
  if (!message) return 'text-gray-300';
  const m = message.toLowerCase();
  if (m.includes('error') || m.includes('failed') || m.includes('err ')) return 'text-coral';
  if (m.includes('warning') || m.includes('warn')) return 'text-sun';
  if (m.includes('success') || m.includes('complete') || m.includes('done') || m.includes('✓')) return 'text-moss';
  if (m.includes('step') || m.includes('building') || m.includes('cloning')) return 'text-tide';
  return 'text-gray-300';
};

const FROM_DB = {
  queued: 'connected', building: 'connected', running: 'success', failed: 'error',
  stopped: 'stopped', superseded: 'superseded', rolled_back: 'superseded'
};
const STATUS_COLORS = {
  connecting: 'text-sun', connected: 'text-tide', success: 'text-moss', error: 'text-coral',
  disconnected: 'text-gray-400', stopped: 'text-gray-400', superseded: 'text-gray-400'
};
const STATUS_LABELS = {
  connecting: '⏳ Connecting...', connected: '🔄 Building...', success: '✅ Deployed', error: '❌ Failed',
  disconnected: '🔌 Disconnected', stopped: '⏸ Stopped', superseded: '⏹ Older version'
};

const smallBtn = 'text-sm px-3 py-1.5 rounded-lg transition-colors';

const Deployment = () => {
  const { deploymentId } = useParams();
  const [searchParams] = useSearchParams();
  const projectId = searchParams.get('projectId');
  const navigate = useNavigate(); // hooks only work inside the component

  const [logs, setLogs] = useState([]);
  const [status, setStatus] = useState('connecting');
  const [history, setHistory] = useState([]);
  const [aiAnalysis, setAiAnalysis] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [liveUrl, setLiveUrl] = useState('');
  const [notice, setNotice] = useState('');
  const logEndRef = useRef(null);

  const fetchHistory = async () => {
    try {
      const { data } = await api.get(`/deploy/${projectId}/history`);
      setHistory(data.deployments);
    } catch (err) {
      console.error('History fetch failed:', err.message);
    }
  };

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  // Runs again whenever you open a different version, so nothing from the last one leaks over
  useEffect(() => {
    let cancelled = false;
    setLogs([]);
    setStatus('connecting');
    setAiAnalysis('');
    setLiveUrl('');

    const socket = io(API_URL, { withCredentials: true, transports: ['websocket', 'polling'] });
    socket.on('connect', () => socket.emit('watch:deployment', deploymentId));
    socket.on('log', (data) => {
      setLogs(prev => [...prev, data]);
      if (data.type === 'log') {
        setStatus(s => (s === 'superseded' || s === 'stopped' ? 'connected' : s));
      }
      if (data.type === 'done') { setStatus('success'); fetchHistory(); }
      if (data.type === 'error') { setStatus('error'); fetchHistory(); }
    });
    socket.on('disconnect', () =>
      setStatus(s => (['success', 'error', 'stopped', 'superseded'].includes(s) ? s : 'disconnected'))
    );

    // Saved logs and status, so a refresh (or an old version) still shows everything
    api.get(`/deploy/detail/${deploymentId}`)
      .then(({ data }) => {
        if (cancelled) return;
        const lines = (data.logs || []).map(message => ({ message, type: 'log', timestamp: data.createdAt }));
        setLogs(prev => {
          const seen = new Set(lines.map(l => l.message));
          return [...lines, ...prev.filter(l => !seen.has(l.message))];
        });
        setStatus(s => (s === 'connecting' ? FROM_DB[data.status] || 'connected' : s));
        setLiveUrl(data.liveUrl || '');
      })
      .catch(err => console.error('Snapshot load failed:', err.message));

    fetchHistory();
    return () => {
      cancelled = true;
      socket.disconnect();
    };
  }, [deploymentId]);

  const flash = (text) => {
    setNotice(text);
    setTimeout(() => setNotice(''), 5000);
  };

  const handleAnalyze = async () => {
    setAnalyzing(true);
    try {
      const { data } = await api.post(`/ai/analyze/${deploymentId}`, { logs });
      setAiAnalysis(data.explanation);
    } catch (err) {
      setAiAnalysis('Analysis failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setAnalyzing(false);
    }
  };

  const handleRollback = async (dep) => {
    if (!confirm(`Roll back to version ${dep.version}? The current version keeps serving until this one is healthy.`)) return;
    try {
      await api.post('/deploy/rollback', { deploymentId: dep._id });
      navigate(`/deployment/${dep._id}?projectId=${projectId}`);
    } catch (err) {
      alert('Rollback failed: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleDelete = async (dep) => {
    if (!confirm(`Delete version ${dep.version}? Its Docker image is removed and you can no longer roll back to it.`)) return;
    try {
      await api.delete(`/deploy/${dep._id}`);
      flash(`Version ${dep.version} deleted.`);
      fetchHistory();
    } catch (err) {
      alert(err.response?.data?.error || err.message);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar
        back="/dashboard"
        backLabel="Back to dashboard"
        right={<span className={`text-sm font-medium ${STATUS_COLORS[status]}`}>{STATUS_LABELS[status]}</span>}
      />

      <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-white">Deployment logs</h1>
            <p className="text-gray-500 text-sm font-mono">{deploymentId}</p>
          </div>
          <div className="flex gap-2">
            <Link
              to={`/project/${projectId}/settings`}
              className={`${smallBtn} bg-gray-800 hover:bg-gray-700 text-gray-200`}
            >
              Settings
            </Link>
            {status === 'success' && liveUrl && (
              <a
                href={liveUrl}
                target="_blank"
                rel="noreferrer"
                className={`${smallBtn} bg-moss/15 hover:bg-moss/25 text-moss`}
              >
                ↗ Open live app
              </a>
            )}
          </div>
        </div>

        {notice && <p className="text-sm text-moss">{notice}</p>}

        <div className="bg-abyss border border-gray-800 rounded-xl overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-800 bg-sea">
            <div className="w-3 h-3 rounded-full bg-coral" />
            <div className="w-3 h-3 rounded-full bg-sun" />
            <div className="w-3 h-3 rounded-full bg-moss" />
            <span className="text-gray-400 text-xs ml-2 font-mono">build output</span>
          </div>
          <div className="p-4 h-96 overflow-y-auto font-mono text-sm space-y-1">
            {logs.map((log, i) => (
              <div key={i} className="flex gap-3 leading-relaxed">
                <span className="text-gray-500 text-xs w-20 shrink-0 pt-0.5">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span className={getLogColor(log.message)}>{log.message}</span>
              </div>
            ))}
            {status === 'connected' && (
              <div className="flex gap-3">
                <span className="w-20" />
                <span className="text-gray-400 animate-pulse">█</span>
              </div>
            )}
            <div ref={logEndRef} />
          </div>
        </div>

        {status === 'error' && (
          <div className="bg-deck border border-coral/40 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-white font-semibold">🤖 AI build failure analysis</h2>
                <p className="text-gray-500 text-xs">Powered by Groq. Explains what went wrong in plain English.</p>
              </div>
              {!aiAnalysis && (
                <button
                  onClick={handleAnalyze}
                  disabled={analyzing}
                  className="bg-coral/20 hover:bg-coral/30 text-coral font-semibold px-4 py-2
                             rounded-lg transition-all text-sm disabled:opacity-50"
                >
                  {analyzing ? 'Analyzing...' : '✦ Analyze failure'}
                </button>
              )}
            </div>
            {aiAnalysis && (
              <div className="bg-sea rounded-xl p-4 space-y-3">
                <div className="text-gray-300 text-sm leading-relaxed">
                  <ReactMarkdown
                    components={{
                      p: ({ children }) => <p className="mb-3">{children}</p>,
                      strong: ({ children }) => <strong className="text-white font-semibold">{children}</strong>,
                      ol: ({ children }) => <ol className="list-decimal ml-5 mb-3 space-y-1">{children}</ol>,
                      ul: ({ children }) => <ul className="list-disc ml-5 mb-3 space-y-1">{children}</ul>,
                      code: ({ children }) => (
                        <code className="bg-black/50 text-moss px-1.5 py-0.5 rounded font-mono text-xs">{children}</code>
                      ),
                      pre: ({ children }) => (
                        <pre className="bg-black/50 p-3 rounded-lg mb-3 overflow-x-auto font-mono text-xs">{children}</pre>
                      )
                    }}
                  >
                    {aiAnalysis}
                  </ReactMarkdown>
                </div>
                <button onClick={() => setAiAnalysis('')} className="text-gray-500 hover:text-gray-300 text-xs">
                  Clear
                </button>
              </div>
            )}
          </div>
        )}

        {history.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-white font-semibold">Versions</h2>
            <div className="space-y-2">
              {history.map((dep) => {
                const live = dep.status === 'running';
                const inProgress = ['queued', 'building'].includes(dep.status);
                return (
                  <div
                    key={dep._id}
                    className={`bg-deck border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 ${
                      dep._id === deploymentId ? 'border-cargo/60' : 'border-gray-800'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-3">
                        <span className="text-white font-medium text-sm">Version {dep.version}</span>
                        <StatusBadge status={dep.status} />
                        {dep.imageRemoved && <span className="text-xs text-gray-500">image removed</span>}
                      </div>
                      <p className="text-gray-500 text-xs">
                        {new Date(dep.createdAt).toLocaleString()}
                        {dep.trigger === 'webhook' && ' · auto-deployed from a push'}
                        {dep.commitHash && ` · ${dep.commitHash.slice(0, 7)}`}
                        {dep.commitMessage && ` · ${dep.commitMessage}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      {dep._id !== deploymentId && (
                        <Link
                          to={`/deployment/${dep._id}?projectId=${projectId}`}
                          className={`${smallBtn} text-gray-300 hover:text-white hover:bg-gray-800`}
                        >
                          View logs
                        </Link>
                      )}
                      {dep.imageTag && !live && !inProgress && (
                        <button
                          onClick={() => handleRollback(dep)}
                          className={`${smallBtn} bg-gray-800 hover:bg-gray-700 text-gray-200`}
                        >
                          ↩ Rollback
                        </button>
                      )}
                      {!live && !inProgress && (
                        <button
                          onClick={() => handleDelete(dep)}
                          className={`${smallBtn} text-coral hover:bg-coral/15`}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Deployment;