import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import Navbar from '../components/Navbar';
import BuildSettings, { inputCls } from '../components/BuildSettings';

const Card = ({ title, children }) => (
  <section className="bg-deck border border-gray-800 rounded-2xl p-6 space-y-4">
    <h2 className="text-white font-semibold">{title}</h2>
    {children}
  </section>
);

const parseDotenv = (text) =>
  text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => {
    const i = l.indexOf('=');
    if (i < 1) return null;
    return {
      key: l.slice(0, i).replace(/^export\s+/, '').trim(),
      value: l.slice(i + 1).trim().replace(/^(['"])(.*)\1$/, '$2')
    };
  }).filter(Boolean);

const emptyRow = { key: '', value: '' };

const NewProject = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const repoFullName = params.get('repo') || '';
  const repoName = repoFullName.split('/')[1] || '';
  const [detected, setDetected] = useState(false);
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useState(params.get('branch') || '');
  const [name, setName] = useState(repoName);
  const [rootDir, setRootDir] = useState('');
  const [dirs, setDirs] = useState([]);
  const [presets, setPresets] = useState({});
  const [cfg, setCfg] = useState({
    preset: 'node', installCommand: '', buildCommand: '', startCommand: '',
    outputDir: '', containerPort: 3000, nodeVersion: '20'
  });
  const [recognized, setRecognized] = useState(true);
  const [detecting, setDetecting] = useState(true);
  const [envRows, setEnvRows] = useState([{ ...emptyRow }]);
  const [error, setError] = useState('');
  const [deploying, setDeploying] = useState(false);

  useEffect(() => {
    if (!repoFullName) { navigate('/dashboard'); return; }
    api.get('/import/branches', { params: { repo: repoFullName } })
      .then(({ data }) => {
        setBranches(data.branches);
        setBranch(prev => prev || data.defaultBranch);
      })
      .catch(err => setError(err.response?.data?.error || err.message));
  }, [repoFullName]);

  // Re-detect whenever the branch or root directory changes
  useEffect(() => {
    if (!branch) return;
    let cancelled = false;
    setDetecting(true);
    setDetected(false);
    api.get('/import/inspect', { params: { repo: repoFullName, branch, path: rootDir } })
      .then(({ data }) => {
        if (cancelled) return;
        setDirs(data.dirs);
        setPresets(data.presets);
        setRecognized(data.recognized);
        setCfg(c => ({ ...c, preset: data.preset, ...data.settings }));
        setError('');
        setDetected(true);
      })
      .catch(err => { if (!cancelled) setError(err.response?.data?.error || err.message); setDetected(false); } )
      .finally(() => { if (!cancelled) setDetecting(false); });
    return () => { cancelled = true; };
  }, [repoFullName, branch, rootDir]);

  const setField = (k, v) => setCfg(c => ({ ...c, [k]: v }));
  const changePreset = (preset) => {
    const { label, ...defaults } = presets[preset] || {};
    setCfg(c => ({ ...c, preset, ...defaults }));
  };

  const updateRow = (i, field, value) =>
    setEnvRows(rows => rows.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)));
  const removeRow = (i) =>
    setEnvRows(rows => (rows.length > 1 ? rows.filter((_, idx) => idx !== i) : [{ ...emptyRow }]));
  const handleKeyPaste = (e, i) => {
    const text = e.clipboardData.getData('text');
    if (!text.includes('=')) return;
    const parsed = parseDotenv(text);
    if (!parsed.length) return;
    e.preventDefault();
    setEnvRows(rows => [
      ...rows.filter((r, idx) => idx !== i && (r.key || r.value)),
      ...parsed,
      { ...emptyRow }
    ]);
  };

  const handleDeploy = async () => {
    setError('');
    setDeploying(true);
    try {
      const { data: proj } = await api.post('/projects', {
        repoFullName, repoName, name, branch, rootDir,
        ...cfg,
        containerPort: Number(cfg.containerPort),
        envVars: envRows.filter(r => r.key.trim())
      });
      const { data: dep } = await api.post('/deploy', { projectId: proj.projectId });
      navigate(`/deployment/${dep.deploymentId}?projectId=${dep.projectId}`);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
      setDeploying(false);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar back="/dashboard" backLabel="Back to dashboard" />
      <main className="max-w-3xl mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Configure project</h1>
          <p className="text-gray-400 text-sm mt-1 font-mono">{repoFullName}</p>
        </div>

        <Card title="Project">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">Project name</label>
              <input className={inputCls} value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5">Branch</label>
              <select className={inputCls} value={branch} onChange={e => setBranch(e.target.value)}>
                {branches.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
          </div>
        </Card>

        <Card title="Root directory">
          <p className="text-sm text-gray-400">
            The folder that contains your app. For a monorepo, open the subfolder (for example <code className="text-gray-200">backend</code>).
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-sm bg-sea border border-gray-700 rounded-lg px-3 py-2 text-white">
              ./{rootDir}
            </span>
            {rootDir && (
              <button
                onClick={() => setRootDir(rootDir.split('/').slice(0, -1).join('/'))}
                className="text-sm text-gray-300 hover:text-white px-3 py-2 rounded-lg hover:bg-gray-800"
              >
                ↑ Up
              </button>
            )}
            {detecting && <span className="text-xs text-gray-500 animate-pulse">Detecting…</span>}
          </div>
          {dirs.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {dirs.map(d => (
                <button
                  key={d}
                  onClick={() => setRootDir(rootDir ? `${rootDir}/${d}` : d)}
                  className="text-sm bg-sea border border-gray-700 hover:border-cargo text-gray-200 px-3 py-1.5 rounded-lg"
                >
                  📁 {d}
                </button>
              ))}
            </div>
          )}
          {!detecting && (
            <p className={`text-sm ${recognized ? 'text-moss' : 'text-sun'}`}>
              {recognized
                ? `Detected: ${presets[cfg.preset]?.label || cfg.preset}`
                : 'No package.json, Dockerfile or index.html here. Open the folder that contains your app.'}
            </p>
          )}
        </Card>

        {Object.keys(presets).length > 0 && (
          <Card title="Build and run settings">
            <BuildSettings cfg={cfg} presets={presets} onChange={setField} onPreset={changePreset} />
          </Card>
        )}

        <Card title="Environment variables">
          <p className="text-sm text-gray-400">
            Encrypted at rest and injected when your container starts. Paste a whole <code className="text-gray-200">.env</code> file into a key field to add every variable at once.
          </p>
          {envRows.map((r, i) => (
            <div key={i} className="flex gap-2">
              <input
                className={`${inputCls} font-mono`}
                placeholder="KEY"
                value={r.key}
                onChange={e => updateRow(i, 'key', e.target.value)}
                onPaste={e => handleKeyPaste(e, i)}
              />
              <input
                type="password"
                className={`${inputCls} font-mono`}
                placeholder="value"
                value={r.value}
                onChange={e => updateRow(i, 'value', e.target.value)}
              />
              <button onClick={() => removeRow(i)} className="text-gray-500 hover:text-coral px-2" aria-label="Remove">✕</button>
            </div>
          ))}
          <button
            onClick={() => setEnvRows(r => [...r, { ...emptyRow }])}
            className="text-sm text-gray-300 hover:text-white"
          >
            + Add another
          </button>
        </Card>

        <div className="flex items-center justify-between gap-4 pb-10">
          <p className="text-sm text-coral">{error}</p>
          <button
            onClick={handleDeploy}
            disabled={deploying || detecting || !branch || !detected}
            className="bg-cargo text-sea font-bold px-8 py-3 rounded-xl hover:brightness-110
                       transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {deploying ? 'Starting…' : 'Deploy'}
          </button>
        </div>
      </main>
    </div>
  );
};

export default NewProject;