import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../lib/api';
import { Logo } from '../components/Navbar';

const API_URL = 'http://localhost:4000';

const DEMO_LINES = [
  { text: '$ deploy your-org/my-app', color: 'text-gray-400' },
  { text: 'Cloning repository...', color: 'text-tide' },
  { text: 'Detected a Node.js project', color: 'text-tide' },
  { text: 'Writing Dockerfile...', color: 'text-tide' },
  { text: 'Step 4/7 : RUN npm install --omit=dev', color: 'text-gray-300' },
  { text: '✓ Image built', color: 'text-moss' },
  { text: '✓ Container running on port 4003', color: 'text-moss' },
  { text: '✓ Live at my-app.localhost:8080', color: 'text-moss' }
];

const FEATURES = [
  { color: '#FF7A3D', icon: '🐳', title: 'We write the Dockerfile', text: 'Node, Python, or a static site: we detect it and build the container for you.' },
  { color: '#19C3B1', icon: '📡', title: 'Watch builds live', text: 'Every log line streams to your browser the moment it happens.' },
  { color: '#FFC93C', icon: '↩', title: 'Roll back in one click', text: 'Each deploy is saved as an image, so the previous version is always one click away.' },
  { color: '#4C8DFF', icon: '🔐', title: 'Secrets stay encrypted', text: 'Environment variables are encrypted at rest and only unlocked when your container starts.' },
  { color: '#FF4D6D', icon: '🤖', title: 'Failures get explained', text: 'When a build breaks, AI tells you what went wrong and how to fix it.' },
  { color: '#9B7BFF', icon: '🌐', title: 'Every app gets an address', text: 'Each project is served on its own subdomain through a built-in reverse proxy.' }
];

const STACK = [
  ['React', '#4C8DFF'], ['Node.js', '#5BE37D'], ['Express', '#BCC9E8'], ['MongoDB', '#19C3B1'],
  ['BullMQ', '#FF4D6D'], ['Redis', '#FF7A3D'], ['Docker', '#4C8DFF'], ['Socket.io', '#FFC93C']
];

const DemoTerminal = () => {
  const reduceMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [count, setCount] = useState(reduceMotion ? DEMO_LINES.length : 0);

  useEffect(() => {
    if (reduceMotion) return;
    const id = setInterval(() => {
      // Reveal one line at a time, pause briefly at the end, then loop
      setCount(c => (c >= DEMO_LINES.length + 3 ? 0 : c + 1));
    }, 750);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="bg-abyss border border-gray-700 rounded-xl overflow-hidden text-left
                    shadow-[10px_10px_0_0_#FF7A3D]">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-800 bg-sea">
        <div className="w-3 h-3 rounded-full bg-coral" />
        <div className="w-3 h-3 rounded-full bg-sun" />
        <div className="w-3 h-3 rounded-full bg-moss" />
        <span className="text-gray-400 text-xs ml-2 font-mono">build output</span>
      </div>
      <div className="p-5 h-64 font-mono text-sm space-y-1.5">
        {DEMO_LINES.slice(0, count).map((line, i) => (
          <div key={i} className={line.color}>{line.text}</div>
        ))}
        {count <= DEMO_LINES.length && <span className="text-gray-400 animate-pulse">█</span>}
      </div>
    </div>
  );
};

const GithubIcon = () => (
  <svg className="w-5 h-5 shrink-0" fill="currentColor" viewBox="0 0 24 24">
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
);

const Login = () => {
  const navigate = useNavigate();

  // Already logged in? Skip straight to the dashboard
  useEffect(() => {
    api.get('/auth/me').then(() => navigate('/dashboard')).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen text-white">
      <header className="max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
        <Logo />
        <a
          href="https://github.com/rishhabhsingh/DEVOPS-PANEL/tree/master"
          target="_blank"
          rel="noreferrer"
          className="text-sm text-gray-300 hover:text-white transition-colors"
        >
          View source ↗
        </a>
      </header>

      <section className="max-w-6xl mx-auto px-6 pt-12 pb-24 grid lg:grid-cols-2 gap-16 items-center">
        <div className="space-y-7">
          <h1 className="text-5xl sm:text-6xl font-extrabold tracking-tight leading-[1.05]">
            Turn any GitHub repo into a running container.
          </h1>
          <p className="text-gray-300 text-lg max-w-md leading-relaxed">
            Connect a repository and we build it, run it, give it an address,
            and stream the logs while it happens.
          </p>
          <div className="flex flex-wrap items-center gap-4">
            <a
              href={`${API_URL}/auth/github`}
              className="flex items-center gap-3 bg-cargo text-sea font-bold py-3.5 px-7
                         rounded-xl hover:brightness-110 transition-all"
            >
              <GithubIcon />
              Continue with GitHub
            </a>
            <span className="text-gray-400 text-sm">Read access to your repositories only</span>
          </div>
        </div>

        <DemoTerminal />
      </section>

      <section className="max-w-6xl mx-auto px-6 pb-24">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {FEATURES.map(f => (
            <div key={f.title} className="relative bg-deck border border-gray-800 rounded-xl overflow-hidden
                                          pt-9 px-6 pb-6 space-y-3">
              <div className="ridges absolute top-0 left-0 right-0 h-3" style={{ '--c': f.color }} />
              <div className="w-11 h-11 rounded-lg grid place-items-center text-xl"
                   style={{ background: f.color }}>
                {f.icon}
              </div>
              <h3 className="font-bold text-lg">{f.title}</h3>
              <p className="text-gray-300 text-sm leading-relaxed">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="border-t border-gray-800">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap gap-2">
            {STACK.map(([name, color]) => (
              <span key={name} className="flex items-center gap-2 text-xs text-gray-300 bg-deck
                                          border border-gray-800 px-3 py-1.5 rounded-full">
                <span className="w-2 h-2 rounded-full" style={{ background: color }} />
                {name}
              </span>
            ))}
          </div>
          <p className="text-gray-400 text-xs">Built as a portfolio project</p>
        </div>
      </footer>
    </div>
  );
};

export default Login;