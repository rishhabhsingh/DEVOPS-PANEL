import { Link } from 'react-router-dom';

export const Logo = () => (
  <span className="flex items-center gap-2.5 font-bold text-white text-lg">
    <span className="ridges inline-block w-7 h-5 rounded-[4px]" style={{ '--c': '#FF7A3D' }} />
    DevOps Panel
  </span>
);

const Navbar = ({ back, backLabel = 'Back', right }) => (
  <nav className="sticky top-0 z-10 backdrop-blur bg-sea/80 border-b border-gray-800
                  px-6 py-4 flex items-center justify-between">
    <div className="flex-1">
      {back && (
        <Link to={back} className="text-gray-400 hover:text-white transition-colors text-sm">
          ← {backLabel}
        </Link>
      )}
    </div>
    <Link to="/dashboard"><Logo /></Link>
    <div className="flex-1 flex items-center justify-end gap-4">{right}</div>
  </nav>
);

export default Navbar;