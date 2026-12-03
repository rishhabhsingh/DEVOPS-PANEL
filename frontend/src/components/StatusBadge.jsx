const STYLES = {
  queued: 'bg-tide/15 text-tide',
  building: 'bg-sun/15 text-sun',
  deploying: 'bg-sun/15 text-sun',
  running: 'bg-moss/15 text-moss',
  failed: 'bg-coral/15 text-coral',
  superseded: 'bg-gray-800 text-gray-400',
  rolled_back: 'bg-gray-800 text-gray-400',
  idle: 'bg-gray-800 text-gray-400',
  stopped: 'bg-gray-800 text-gray-400',
  crashing: 'bg-coral/15 text-coral'
};

const PULSING = ['queued', 'building', 'deploying', 'running'];

const StatusBadge = ({ status }) => (
  <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-0.5 rounded-full ${STYLES[status] || STYLES.idle}`}>
    {PULSING.includes(status) && (
      <span className={`w-1.5 h-1.5 rounded-full bg-current ${status !== 'running' ? 'animate-pulse' : ''}`} />
    )}
    {String(status).replace('_', ' ')}
  </span>
);

export default StatusBadge;