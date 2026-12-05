import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../lib/api';
import Navbar from '../components/Navbar';
import BuildSettingsCard from '../components/BuildSettingsCard';
import { inputCls } from '../components/BuildSettings';
import AutoDeployCard from '../components/AutoDeployCard';
import DomainsCard from '../components/DomainsCard';
import { parseDotenv } from '../lib/dotenv';

const normKey = (k) => k.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
const smallBtn = 'text-sm px-3 py-1.5 rounded-lg transition-colors';

const ProjectSettings = () => {
  const { projectId } = useParams();
  const navigate = useNavigate();

  const [project, setProject] = useState(null);
  const [envVars, setEnvVars] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [editing, setEditing] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [msg, setMsg] = useState({ text: '', bad: false });
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);

  const flash = (text, bad = false) => {
    setMsg({ text, bad });
    setTimeout(() => setMsg({ text: '', bad: false }), 3500);
  };

  const refreshEnv = async () => {
    const { data } = await api.get(`/envvars/${projectId}`);
    setEnvVars(data.envVars);
  };

  useEffect(() => {
    Promise.all([api.get(`/projects/${projectId}`), api.get(`/envvars/${projectId}`)])
      .then(([p, e]) => {
        setProject(p.data.project);
        setEnvVars(e.data.envVars);
      })
      .catch(() => flash('Could not load this project', true))
      .finally(() => setLoading(false));
  }, [projectId]);

  const saveVar = (key, value) => api.post(`/envvars/${projectId}`, { key, value });

  const addVar = async () => {
    const key = normKey(newKey);
    if (!key || !newValue.trim()) return flash('Enter a key and a value', true);
    setBusy(true);
    try {
      await saveVar(key, newValue.trim());
      setNewKey('');
      setNewValue('');
      setChanged(true);
      await refreshEnv();
      flash(`${key} saved`);
    } catch (err) {
      flash(err.response?.data?.error || 'Failed to save', true);
    } finally {
      setBusy(false);
    }
  };

  // Paste a whole .env file into the key field to add everything at once
  const handlePaste = async (e) => {
    const text = e.clipboardData.getData('text');
    if (!text.includes('=')) return;
    const parsed = parseDotenv(text).map(v => ({ key: normKey(v.key), value: v.value })).filter(v => v.key && v.value);
    if (!parsed.length) return;
    e.preventDefault();
    setBusy(true);
    try {
      for (const v of parsed) await saveVar(v.key, v.value); // one at a time, so saves never overlap
      setChanged(true);
      await refreshEnv();
      flash(`Added ${parsed.length} variable${parsed.length === 1 ? '' : 's'}`);
    } catch (err) {
      flash(err.response?.data?.error || 'Import failed', true);
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editValue.trim()) return flash('Enter the new value', true);
    try {
      await saveVar(editing, editValue.trim());
      setEditing(null);
      setEditValue('');
      setChanged(true);
      flash('Value updated');
    } catch (err) {
      flash(err.response?.data?.error || 'Failed to update', true);
    }
  };

  const removeVar = async (key) => {
    if (!confirm(`Delete ${key}?`)) return;
    try {
      await api.delete(`/envvars/${projectId}/${encodeURIComponent(key)}`);
      setChanged(true);
      await refreshEnv();
      flash(`${key} deleted`);
    } catch (err) {
      flash(err.response?.data?.error || 'Failed to delete', true);
    }
  };

  const redeploy = async () => {
    try {
      const { data } = await api.post('/deploy', { projectId });
      navigate(`/deployment/${data.deploymentId}?projectId=${data.projectId}`);
    } catch (err) {
      flash(err.response?.data?.error || 'Redeploy failed', true);
    }
  };

  const deleteProject = async () => {
    const typed = window.prompt(
      `This permanently deletes the project, its container, every version and its images.\n\nType "${project.name}" to confirm.`
    );
    if (typed !== project.name) return;
    try {
      await api.delete(`/projects/${projectId}`);
      navigate('/dashboard');
    } catch (err) {
      flash(err.response?.data?.error || 'Delete failed', true);
    }
  };

  return (
    <div className="min-h-screen">
      <Navbar back="/dashboard" backLabel="Back to dashboard" />

      <div className="max-w-3xl mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">{project?.name || 'Project settings'}</h1>
          {project && <p className="text-gray-400 text-sm mt-1 font-mono">{project.repoFullName}</p>}
        </div>

        {changed && (
          <div className="bg-sun/10 border border-sun/40 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-sun">Environment changes take effect on the next deploy.</p>
            <button onClick={redeploy}
                    className="bg-cargo text-sea font-semibold px-4 py-2 rounded-lg text-sm hover:brightness-110">
              Redeploy now
            </button>
          </div>
        )}

        <BuildSettingsCard projectId={projectId} />
        <AutoDeployCard projectId={projectId} />
        <DomainsCard projectId={projectId} />

        <section className="bg-deck border border-gray-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-white font-semibold">Environment variables</h2>
            <p className="text-gray-400 text-sm mt-1">
              Encrypted at rest and injected when the container starts. Paste a whole <code className="text-gray-200">.env</code> file into the key field to add every variable at once.
            </p>
          </div>

          <div className="flex gap-2">
            <input
              className={`${inputCls} font-mono`}
              placeholder="KEY"
              value={newKey}
              onChange={e => setNewKey(e.target.value)}
              onPaste={handlePaste}
            />
            <input
              type="password"
              className={`${inputCls} font-mono`}
              placeholder="value"
              value={newValue}
              onChange={e => setNewValue(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && addVar()}
            />
            <button onClick={addVar} disabled={busy}
                    className="bg-cargo text-sea font-semibold px-5 py-2 rounded-lg hover:brightness-110
                               text-sm whitespace-nowrap disabled:opacity-50">
              {busy ? 'Saving…' : 'Add'}
            </button>
          </div>

          {msg.text && <p className={`text-sm ${msg.bad ? 'text-coral' : 'text-moss'}`}>{msg.text}</p>}

          {loading ? (
            <p className="text-gray-500 text-sm">Loading…</p>
          ) : envVars.length === 0 ? (
            <div className="text-center text-gray-500 text-sm py-6">No environment variables yet.</div>
          ) : (
            <div className="space-y-2">
              {envVars.map((ev) => (
                <div key={ev.key} className="bg-sea border border-gray-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-4 min-w-0">
                    <span className="text-white font-mono text-sm font-semibold">{ev.key}</span>
                    {editing === ev.key ? (
                      <input
                        autoFocus
                        type="password"
                        className={`${inputCls} font-mono`}
                        placeholder="new value"
                        value={editValue}
                        onChange={e => setEditValue(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') saveEdit();
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                    ) : (
                      <span className="text-gray-500 font-mono text-sm">{ev.value}</span>
                    )}
                  </div>
                  <div className="flex gap-1">
                    {editing === ev.key ? (
                      <>
                        <button onClick={saveEdit} className={`${smallBtn} bg-cargo text-sea font-semibold hover:brightness-110`}>Save</button>
                        <button onClick={() => setEditing(null)} className={`${smallBtn} text-gray-300 hover:bg-gray-800`}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => { setEditing(ev.key); setEditValue(''); }}
                                className={`${smallBtn} text-gray-300 hover:text-white hover:bg-gray-800`}>Edit</button>
                        <button onClick={() => removeVar(ev.key)}
                                className={`${smallBtn} text-coral hover:bg-coral/15`}>Delete</button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="border border-coral/40 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-white font-semibold">Delete project</h2>
            <p className="text-gray-400 text-sm mt-1">Removes the container, every version and all saved images.</p>
          </div>
          <button onClick={deleteProject}
                  className="bg-coral/20 hover:bg-coral/30 text-coral font-semibold px-4 py-2 rounded-lg text-sm">
            Delete project
          </button>
        </section>
      </div>
    </div>
  );
};

export default ProjectSettings;