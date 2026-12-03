export const inputCls =
  'w-full bg-sea border border-gray-700 rounded-lg px-3 py-2 text-white text-sm ' +
  'placeholder-gray-600 focus:outline-none focus:border-cargo';

// Which fields each preset actually uses
const FIELDS = {
  node: ['install', 'build', 'start', 'port', 'nodeVersion'],
  next: ['install', 'build', 'start', 'port', 'nodeVersion'],
  spa: ['install', 'build', 'output', 'port', 'nodeVersion'],
  static: ['port'],
  python: ['install', 'start', 'port'],
  dockerfile: ['port']
};

const Field = ({ label, children }) => (
  <div>
    <label className="block text-xs text-gray-400 mb-1.5">{label}</label>
    {children}
  </div>
);

const BuildSettings = ({ cfg, presets, onChange, onPreset }) => {
  const show = (f) => (FIELDS[cfg.preset] || []).includes(f);
  const d = presets[cfg.preset] || {};
  const text = (key, label, placeholder) => (
    <Field label={label}>
      <input
        className={`${inputCls} font-mono`}
        value={cfg[key] ?? ''}
        placeholder={placeholder}
        onChange={(e) => onChange(key, e.target.value)}
      />
    </Field>
  );

  return (
    <div className="space-y-4">
      <Field label="Framework preset">
        <select className={inputCls} value={cfg.preset} onChange={(e) => onPreset(e.target.value)}>
          {Object.entries(presets).map(([id, p]) => (
            <option key={id} value={id}>{p.label}</option>
          ))}
        </select>
      </Field>

      <div className="grid sm:grid-cols-2 gap-4">
        {show('install') && text('installCommand', 'Install command', d.installCommand)}
        {show('build') && text('buildCommand', 'Build command', d.buildCommand || 'none')}
        {show('start') && text('startCommand', 'Start command', d.startCommand)}
        {show('output') && text('outputDir', 'Output directory', d.outputDir)}
        {show('port') && (
          <Field label="Port your app listens on">
            <input
              type="number"
              className={inputCls}
              value={cfg.containerPort}
              onChange={(e) => onChange('containerPort', e.target.value)}
            />
          </Field>
        )}
        {show('nodeVersion') && (
          <Field label="Node.js version">
            <select className={inputCls} value={cfg.nodeVersion} onChange={(e) => onChange('nodeVersion', e.target.value)}>
              {['18', '20', '22'].map(v => <option key={v} value={v}>{v}.x</option>)}
            </select>
          </Field>
        )}
      </div>
    </div>
  );
};

export default BuildSettings;