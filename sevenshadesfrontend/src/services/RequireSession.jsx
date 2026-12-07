import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { getData, clearCachedAccounts } from './FetchDjangoApiServices';
import DoordrapeLoader from '../userinterface/components/DoordrapeLoader';

const SESSION_REVALIDATE_MS = 30 * 60 * 1000;
let activeVerifiedSession = { role: null, timestamp: 0, data: null };

export const resetVerifiedSession = () => {
  activeVerifiedSession = { role: null, timestamp: 0, data: null };
};

export const markVerifiedSession = (role, data = null) => {
  activeVerifiedSession = { role, timestamp: Date.now(), data };
};

export default function RequireSession({ role, children }) {
  const hasSessionForRole = activeVerifiedSession.role === role;
  const isFresh = hasSessionForRole && (Date.now() - activeVerifiedSession.timestamp < SESSION_REVALIDATE_MS);
  const [status, setStatus] = useState(hasSessionForRole ? 'allowed' : 'loading');
  const location = useLocation();
  const dispatch = useDispatch();

  useEffect(() => {
    let active = true;
    const expire = () => {
      activeVerifiedSession = { role: null, timestamp: 0, data: null };
      if (active) setStatus('denied');
    };
    window.addEventListener('session-cleared', expire);

    // If verified within the last 30 mins in memory, stay allowed without re-polling on every route change.
    if (activeVerifiedSession.role === role && (Date.now() - activeVerifiedSession.timestamp < SESSION_REVALIDATE_MS)) {
      setStatus('allowed');
      return () => { active = false; window.removeEventListener('session-cleared', expire); };
    }

    if (activeVerifiedSession.role !== role) {
      setStatus('loading');
    }
    getData('auth_session').then(result => {
      if (!active) return;
      if (result.status && result.role === role) {
        activeVerifiedSession = { role, timestamp: Date.now(), data: result.data };
        clearCachedAccounts(true);
        if (role === 'customer') dispatch({ type: 'ADD_USER', payLoad: [result.data.mobileno, result.data] });
        if (role === 'rider') localStorage.setItem('delivery_boy_auth_v1', JSON.stringify({
          rider_id: result.data.rider_id, name: result.data.name,
          phone: result.data.phone, zone: result.data.zone,
        }));
        setStatus('allowed');
      } else if ((result.status && result.role !== role) || (result.status === false && (!result.httpStatus || result.httpStatus === 401 || result.httpStatus === 403 || result.role))) {
        activeVerifiedSession = { role: null, timestamp: 0, data: null };
        setStatus('denied');
      }
    }).catch(() => {
      if (!active) return;
      // Do not boot out if previously allowed; only deny if no verified session exists
      if (activeVerifiedSession.role !== role) {
        setStatus('denied');
      }
    });

    return () => { active = false; window.removeEventListener('session-cleared', expire); };
  }, [role, dispatch]);

  if (status === 'loading') return <DoordrapeLoader fullPage variant={role === 'admin' ? 'admin' : role === 'rider' ? 'delivery' : 'session'} text="Checking your session…" role="status" />;
  if (status === 'denied') {
    const to = role === 'admin' ? '/adminlogin' : role === 'rider' ? '/delivery/login' : '/signindisplay';
    return <Navigate to={to} replace state={{ redirectTo: location.pathname, checkoutState: location.state }} />;
  }
  return children;
}
