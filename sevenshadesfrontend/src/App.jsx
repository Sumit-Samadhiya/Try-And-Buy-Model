import RouteSeo from './services/RouteSeo';
import PageTracker from './services/PageTracker';
import DoordrapeLoader from './userinterface/components/DoordrapeLoader';
import RequireSession from './services/RequireSession';
import { getData, clearCachedAccounts } from './services/FetchDjangoApiServices';
import { Component, useEffect, useState, lazy, Suspense } from 'react';
import { useDispatch } from 'react-redux';
import {BrowserRouter,Routes,Route, Navigate} from 'react-router-dom'

const lazyRetry = (importer) =>
  lazy(() =>
    importer().catch(
      () => new Promise((resolve) => setTimeout(resolve, 350)).then(() => importer())
    )
  );

class OptionalWidgetBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

class RouteErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error) {
    const msg = String(error?.message || error || '');
    if (/dynamically imported module|Loading chunk|MIME type/i.test(msg)) {
      try {
        const key = 'dd_chunk_reload_at';
        const last = Number(sessionStorage.getItem(key) || 0);
        if (Date.now() - last > 15000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      } catch {}
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', fontFamily: 'system-ui' }}>
          <h2 style={{ marginBottom: 8, color: '#0f172a' }}>DoorDrape updated</h2>
          <p style={{ marginBottom: 16, color: '#475569' }}>A newer version was deployed. Refresh to load the latest page.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ padding: '10px 20px', borderRadius: 8, border: 'none', background: '#064e3b', color: '#ffffff', fontWeight: 700, cursor: 'pointer' }}>
            Reload Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const DrapeyGuide = lazyRetry(() => import('./userinterface/components/DrapeyGuide'));
const CustomerOrderNotifications = lazyRetry(() => import('./services/CustomerOrderNotifications'));
const CookieConsent = lazyRetry(() => import('./userinterface/components/CookieConsent'));
const AdminLogin = lazyRetry(() => import('./administrator/screens/AdminLogin'));
const ForgotPassword = lazyRetry(() => import('./userinterface/screens/ForgotPassword'));

const AdminDashboard = lazyRetry(() => import('./administrator/screens/AdminDashboard'));
const Home = lazyRetry(() => import('./userinterface/screens/Home'));
const ProductPage = lazyRetry(() => import('./userinterface/screens/ProductPage'));
const ProductDetailsPage = lazyRetry(() => import('./userinterface/screens/ProductDetailsPage'));
const MyBagDisplay = lazyRetry(() => import('./userinterface/screens/MyBagDisplay'));
const SignInDisplay = lazyRetry(() => import('./userinterface/screens/SignInDisplay'));
const SignUpDisplay = lazyRetry(() => import('./userinterface/screens/SignUpDisplay'));
const DisplayCheckOut = lazyRetry(() => import('./userinterface/screens/DisplayCheckOut'));
const OrderSuccess = lazyRetry(() => import('./userinterface/screens/OrderSuccess'));
const ProfilePage = lazyRetry(() => import('./userinterface/screens/ProfilePage'));

const MainCartDisplay = lazyRetry(() => import('./userinterface/screens/MainCartDisplay'));
const DeliveryLogin = lazyRetry(() => import('./diliveryinterface/screens/DeliveryLogin'));
const DeliveryHome = lazyRetry(() => import('./diliveryinterface/screens/DeliveryHome'));
const DeliveryOrderDetails = lazyRetry(() => import('./diliveryinterface/screens/DeliveryOrderDetails'));
const DeliveryHelpCenter = lazyRetry(() => import('./diliveryinterface/screens/DeliveryHelpCenter'));
const PrivacyPolicy = lazyRetry(() => import('./userinterface/screens/PrivacyPolicy'));
const TermsAndConditions = lazyRetry(() => import('./userinterface/screens/TermsAndConditions'));
const NotFound = lazyRetry(() => import('./userinterface/screens/NotFound'));

function App() {
  const dispatch = useDispatch();
  const [idleWidgetsReady, setIdleWidgetsReady] = useState(false);

  useEffect(() => {
    let active = true;
    const enableIdle = () => { if (active) setIdleWidgetsReady(true); };
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(enableIdle, { timeout: 1500 });
      return () => { active = false; window.cancelIdleCallback?.(id); };
    }
    const timer = setTimeout(enableIdle, 900);
    return () => { active = false; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    let active = true;
    clearCachedAccounts(true);
    const clear = () => dispatch({ type: 'CLEAR_USER' });
    window.addEventListener('session-cleared', clear);
    const loadSession = (attempt = 0) => {
      getData('auth_session').then(result => {
        if (!active) return;
        if (result.status && result.role === 'customer') {
          dispatch({ type: 'ADD_USER', payLoad: [result.data.mobileno, result.data] });
        } else if (result.httpStatus === 401) {
          clear();
        } else if ((!result.httpStatus || result.httpStatus >= 500) && attempt === 0) {
          setTimeout(() => { if (active) loadSession(1); }, 1500);
        }
      });
    };
    loadSession(0);
    return () => { active = false; window.removeEventListener('session-cleared', clear); };
  }, [dispatch]);

  return (
    <div>
      <BrowserRouter>
      <RouteSeo />
      <PageTracker />
      <RouteErrorBoundary>
      <Suspense fallback={<DoordrapeLoader fullPage text="Loading page..." role="status" />}><Routes>
        <Route path="/" element={<Home/>} />
        <Route element={<AdminLogin/>} path="/adminlogin"/>
        <Route element={<RequireSession role="admin"><AdminDashboard/></RequireSession>} path="/admindashboard/*"/>
        <Route element={<Home/>} path="/home"></Route>
        <Route element={<ProductPage/>} path="/productpage"></Route>
        <Route element={<ProductDetailsPage/>} path="/productdetailspage"></Route>
        <Route element={<MyBagDisplay/>} path={"/mybagdisplay"}></Route>

        <Route element={<SignInDisplay/>} path={"/signindisplay"}/>
        <Route element={<ForgotPassword/>} path="/forgotpassword"/>
        <Route element={<SignUpDisplay/>} path={"/signupdisplay"}/>
        <Route element={<RequireSession role="customer"><DisplayCheckOut/></RequireSession>} path={"/displaycheckout"}/>
        <Route element={<RequireSession role="customer"><OrderSuccess/></RequireSession>} path={"/ordersuccess"}/>
        <Route element={<Navigate to="/profile" replace/>} path={"/trial-selection"}/>
        <Route element={<RequireSession role="customer"><MainCartDisplay/></RequireSession>} path={"/maincart"}/>
        <Route element={<RequireSession role="customer"><ProfilePage/></RequireSession>} path={"/profile"}/>
        <Route element={<DeliveryLogin/>} path={"/delivery/login"}/>
        <Route element={<RequireSession role="rider"><DeliveryHome/></RequireSession>} path={"/delivery/dashboard"}/>
        <Route element={<RequireSession role="rider"><DeliveryOrderDetails/></RequireSession>} path={"/delivery/order/:taskId"}/>
        <Route element={<RequireSession role="rider"><DeliveryHelpCenter/></RequireSession>} path={"/delivery/help-center"}/>
        <Route element={<Navigate to="/delivery/login" replace />} path={"/deliverydashboard"}/>
        <Route element={<PrivacyPolicy />} path="/privacy-policy" />
        <Route element={<Navigate to="/privacy-policy" replace />} path="/privacypolicy" />
        <Route element={<TermsAndConditions />} path="/terms-and-conditions" />
        <Route element={<Navigate to="/terms-and-conditions" replace />} path="/terms" />
        <Route path="*" element={<NotFound />} />
      </Routes></Suspense>
      </RouteErrorBoundary>
      {idleWidgetsReady && (
        <OptionalWidgetBoundary>
          <Suspense fallback={null}>
            <CustomerOrderNotifications />
            <DrapeyGuide />
            <CookieConsent />
          </Suspense>
        </OptionalWidgetBoundary>
      )}
      </BrowserRouter>
    </div>
  );
}

export default App;

