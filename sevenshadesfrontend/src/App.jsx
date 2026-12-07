import RouteSeo from './services/RouteSeo';
import PageTracker from './services/PageTracker';
import DoordrapeLoader from './userinterface/components/DoordrapeLoader';
import RequireSession from './services/RequireSession';
import { getData, clearCachedAccounts } from './services/FetchDjangoApiServices';
import { useEffect, useState, lazy, Suspense } from 'react';
import { useDispatch } from 'react-redux';
import {BrowserRouter,Routes,Route, Navigate} from 'react-router-dom'
const DrapeyGuide = lazy(() => import('./userinterface/components/DrapeyGuide'));
const CustomerOrderNotifications = lazy(() => import('./services/CustomerOrderNotifications'));
const CookieConsent = lazy(() => import('./userinterface/components/CookieConsent'));
const AdminLogin = lazy(() => import('./administrator/screens/AdminLogin'));
const ForgotPassword = lazy(() => import('./userinterface/screens/ForgotPassword'));

const AdminDashboard = lazy(() => import('./administrator/screens/AdminDashboard'));
const Home = lazy(() => import('./userinterface/screens/Home'));
const ProductPage = lazy(() => import('./userinterface/screens/ProductPage'));
const ProductDetailsPage = lazy(() => import('./userinterface/screens/ProductDetailsPage'));
const MyBagDisplay = lazy(() => import('./userinterface/screens/MyBagDisplay'));
const SignInDisplay = lazy(() => import('./userinterface/screens/SignInDisplay'));
const SignUpDisplay = lazy(() => import('./userinterface/screens/SignUpDisplay'));
const DisplayCheckOut = lazy(() => import('./userinterface/screens/DisplayCheckOut'));
const OrderSuccess = lazy(() => import('./userinterface/screens/OrderSuccess'));
const ProfilePage = lazy(() => import('./userinterface/screens/ProfilePage'));

const MainCartDisplay = lazy(() => import('./userinterface/screens/MainCartDisplay'));
const DeliveryLogin = lazy(() => import('./diliveryinterface/screens/DeliveryLogin'));
const DeliveryHome = lazy(() => import('./diliveryinterface/screens/DeliveryHome'));
const DeliveryOrderDetails = lazy(() => import('./diliveryinterface/screens/DeliveryOrderDetails'));
const DeliveryHelpCenter = lazy(() => import('./diliveryinterface/screens/DeliveryHelpCenter'));
const PrivacyPolicy = lazy(() => import('./userinterface/screens/PrivacyPolicy'));
const TermsAndConditions = lazy(() => import('./userinterface/screens/TermsAndConditions'));
const NotFound = lazy(() => import('./userinterface/screens/NotFound'));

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
      {idleWidgetsReady && (
        <Suspense fallback={null}>
          <CustomerOrderNotifications />
          <DrapeyGuide />
          <CookieConsent />
        </Suspense>
      )}
      </BrowserRouter>
    </div>
  );
}

export default App;

