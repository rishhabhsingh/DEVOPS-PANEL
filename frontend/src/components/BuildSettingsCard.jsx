import { useState, useEffect } from 'react';
import api from '../lib/api';
import BuildSettings, { inputCls } from './BuildSettings';

const KEYS = ['preset', 'installCommand', 'buildCommand', 'startCommand', 'outputDir', 'containerPort', 'nodeVersion'];

const BuildSettingsCard = ({ projectId }) => {
  const [cfg, setCfg] = useState(null);
  const [presets, setPresets] = useState({});
  const [rootDir, setRootDir] = useState('');
  const [branch, setBranch] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get(`/projects/${projectId}`)
      .then(({ data }) => {
        const p = data.project;
        setPresets(data.presets);
        setRootDir(p.rootDir || '');
        setBranch(p.branch || '');
        setCfg(Object.fromEntries(KEYS.map(k => [k, p[k]])));
      })
      .catch(() => setMsg('Could not load settings'));
  }, [projectId]);

  const changePreset = (preset) => {
    const { label, ...defaults } = presets[preset] || {};
    setCfg(c => ({ ...c, preset, ...defaults }));
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.patch(`/projects/${projectId}`, { ...cfg, containerPort: Number(cfg.containerPort), rootDir, branch });
      setMsg('Saved. Redeploy to apply these settings.');
    } catch (err) {
      setMsg(err.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  if (!cfg) return null;

  return (
    <section className="bg-deck border border-gray-800 rounded-2xl p-6 space-y-4">
      <h2 className="text-white font-semibold">Build and run settings</h2>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs text-gray-400 mb-1.5">Root directory</label>
          <input className={`${inputCls} font-mono`} value={rootDir} placeholder="(repo root)" onChange={e => setRootDir(e.target.value)} />
        </div>
        <div>
          <label className="block text-xs text-gray-400 mb-1.5">Branch</label>
          <input className={inputCls} value={branch} onChange={e => setBranch(e.target.value)} />
        </div>
      </div>
      <BuildSettings cfg={cfg} presets={presets} onChange={(k, v) => setCfg(c => ({ ...c, [k]: v }))} onPreset={changePreset} />
      <div className="flex items-center gap-4">
        <button
          onClick={save}
          disabled={saving}
          className="bg-cargo text-sea font-semibold px-5 py-2 rounded-lg hover:brightness-110 disabled:opacity-50 text-sm"
        >
          {saving ? 'Saving…' : 'Save settings'}
        </button>
        {msg && <span className="text-sm text-gray-300">{msg}</span>}
      </div>
    </section>
  );
};

export default BuildSettingsCard;