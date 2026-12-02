import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import api from '../lib/api';
import Navbar from '../components/Navbar';
import StatusBadge from '../components/StatusBadge';

const CONTAINER_COLORS = ['#FF7A3D', '#19C3B1', '#FFC93C', '#4C8DFF', '#FF4D6D', '#9B7BFF'];
const colorFor = (name) => {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CONTAINER_COLORS[h % CONTAINER_COLORS.length];
};

const timeAgo = (date) => {
  const s = Math.floor((Date.now() - new Date(date)) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
};

const SkeletonCard = () => (
  <div className="h-24 rounded-xl bg-deck border border-gray-800 animate-pulse" />
);

const Dashboard = () => {
  const [user, setUser] = useState(null);
  const [repos, setRepos] = useState([]);
  const [projects, setProjects] = useState([]);
  const [tab, setTab] = useState('projects');
  const [loading, setLoading] = useState(true);
  const [deploying, setDeploying] = useState({});
  const [search, setSearch] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    const init = async () => {
      try {
        const { data: userData } = await api.get('/auth/me');
        setUser(userData);
      } catch {
        navigate('/');
        return;
      }
      try {
        const [repoRes, projRes] = await Promise.all([
          api.get('/repos'),
          api.get('/projects')
        ]);
        setRepos(repoRes.data.repos);
        setProjects(projRes.data.projects);
        if (projRes.data.projects.length === 0) setTab('repos');
      } catch (err) {
        console.error('Dashboard load failed:', err.message);
      } finally {
        setLoading(false);
      }
    };
    init();
  }, []);

  const handleDeploy = async ({ key, fullName, name, branch }) => {
    setDeploying(prev => ({ ...prev, [key]: true }));
    try {
      const { data } = await api.post('/deploy', {
        repoFullName: fullName,
        repoName: name,
        branch
      });
      navigate(`/deployment/${data.deploymentId}?projectId=${data.projectId}`);
    } catch (err) {
      alert('Deploy failed: ' + (err.response?.data?.error || err.message));
      setDeploying(prev => ({ ...prev, [key]: false }));
    }
  };

  const handleLogout = async () => {
    await api.post('/auth/logout');
    navigate('/');
  };

  const deployedRepos = new Set(projects.map(p => p.repoFullName));
  const filteredRepos = repos.filter(r =>
    r.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-sea">
      <Navbar
        right={user && (
          <>
            <img src={user.avatarUrl} alt="" className="w-8 h-8 rounded-full" />
            <span className="text-gray-300 text-sm hidden sm:inline">{user.username}</span>
            <button
              onClick={handleLogout}
              className="text-gray-500 hover:text-gray-300 text-sm transition-colors"
            >
              Logout
            </button>
          </>
        )}
      />

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {/* Tabs */}
        <div className="flex gap-1 bg-deck border border-gray-800 rounded-xl p-1 w-fit">
          {[
            ['projects', `Projects (${projects.length})`],
            ['repos', `Repositories (${repos.length})`]
          ].map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                tab === id ? 'bg-cargo text-sea' : 'text-gray-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-3">
            <SkeletonCard /><SkeletonCard /><SkeletonCard />
          </div>
        ) : tab === 'projects' ? (
          /* ───────── PROJECTS TAB ───────── */
          projects.length === 0 ? (
            <div className="bg-deck border border-gray-800 rounded-2xl p-12 text-center space-y-4">
              <div className="text-4xl">📦</div>
              <p className="text-white font-medium">No projects yet</p>
              <p className="text-gray-500 text-sm">Pick a repository to deploy your first one.</p>
              <button
                onClick={() => setTab('repos')}
                className="bg-cargo text-sea font-semibold px-5 py-2 rounded-lg text-sm hover:brightness-110"
              >
                Browse repositories →
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {projects.map(p => (
                <div
  key={p.id}
  className="relative overflow-hidden bg-deck border border-gray-800 rounded-xl
             py-5 pr-5 pl-9 hover:border-gray-700 transition-colors
             flex flex-col sm:flex-row sm:items-center
             sm:justify-between gap-4"
>
  <div className="ridges absolute inset-y-0 left-0 w-4" style={{ '--c': colorFor(p.repoName) }} />
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-3">
                      <span className="text-white font-medium truncate">{p.repoName}</span>
                      <StatusBadge status={p.status} />
                    </div>
                    {p.liveUrl ? (
                      <a
                        href={p.liveUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm text-blue-400 hover:underline block truncate"
                      >
                        p.liveUrl.replace(/^https?:\/\//, '')↗
                      </a>
                    ) : (
                      <p className="text-sm text-gray-600">Not live</p>
                    )}
                    <p className="text-xs text-gray-600">
                      {p.repoFullName} · {p.branch} · {p.deployCount} deploy
                      {p.deployCount === 1 ? '' : 's'} · {timeAgo(p.updatedAt)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {p.latestDeploymentId && (
                      <Link
                        to={`/deployment/${p.latestDeploymentId}?projectId=${p.id}`}
                        className="text-sm text-gray-400 hover:text-white px-3 py-2
                                   rounded-lg hover:bg-gray-800 transition-all"
                      >
                        Logs
                      </Link>
                    )}
                    <Link
                      to={`/project/${p.id}/settings`}
                      className="text-sm text-gray-400 hover:text-white px-3 py-2
                                 rounded-lg hover:bg-gray-800 transition-all"
                    >
                      Env vars
                    </Link>
                    <button
                      onClick={() => handleDeploy({
                        key: p.id,
                        fullName: p.repoFullName,
                        name: p.repoName,
                        branch: p.branch
                      })}
                      disabled={deploying[p.id]}
                      className="bg-cargo text-sea font-semibold px-4 py-2 rounded-lg
                                 hover:brightness-110 transition-all text-sm
                                 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {deploying[p.id] ? 'Queuing...' : 'Redeploy'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          /* ───────── REPOSITORIES TAB ───────── */
          <div className="space-y-4">
            <input
              type="text"
              placeholder="Search repositories..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-deck border border-gray-800 rounded-xl px-4 py-3
                         text-white placeholder-gray-500 focus:outline-none
                         focus:border-gray-600 transition-colors"
            />

            {filteredRepos.length === 0 ? (
              <div className="text-center text-gray-500 text-sm py-10">
                No repositories match "{search}"
              </div>
            ) : (
              <div className="space-y-3">
                {filteredRepos.map(repo => (
                  <div
                    key={repo.id}
                    className="bg-deck border border-gray-800 rounded-xl p-5
                               flex flex-col sm:flex-row sm:items-center
                               sm:justify-between gap-4 hover:border-gray-700
                               transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-white font-medium">{repo.name}</span>
                        {repo.isPrivate && (
                          <span className="text-xs bg-gray-800 text-gray-400 px-2 py-0.5 rounded-full">
                            Private
                          </span>
                        )}
                        {repo.language && (
                          <span className="text-xs bg-blue-900/40 text-blue-400 px-2 py-0.5 rounded-full">
                            {repo.language}
                          </span>
                        )}
                        {deployedRepos.has(repo.fullName) && (
                          <span className="text-xs bg-green-900/40 text-green-400 px-2 py-0.5 rounded-full">
                            Deployed
                          </span>
                        )}
                      </div>
                      {repo.description && (
                        <p className="text-gray-500 text-sm truncate">{repo.description}</p>
                      )}
                      <p className="text-gray-600 text-xs">Branch: {repo.defaultBranch}</p>
                    </div>

                    <button
                      onClick={() => handleDeploy({
                        key: repo.id,
                        fullName: repo.fullName,
                        name: repo.name,
                        branch: repo.defaultBranch
                      })}
                      disabled={deploying[repo.id]}
                      className="bg-cargo text-sea font-semibold px-5 py-2 rounded-lg
                                 hover:brightness-110 transition-all text-sm whitespace-nowrap
                                 disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    >
                      {deploying[repo.id] ? 'Queuing...' : 'Deploy →'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

export default Dashboard;